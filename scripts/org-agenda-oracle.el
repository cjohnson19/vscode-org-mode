;;; org-agenda-oracle.el --- Record the agenda views Org builds  -*- lexical-binding: t; -*-

;; Usage: emacs --batch -Q -l org-agenda-oracle.el CASES.json EXPECTED.json
;;
;; CASES.json is an array of objects:
;;   name   unique within the file
;;   files  names of the agenda files, relative to CASES.json
;;   time   "YYYY-MM-DD HH:MM" to use as the current time
;;   form   Lisp that builds an agenda, such as (org-agenda-list nil nil 'day)
;;   vars   optional object of variable name -> Lisp source for its value
;;
;; EXPECTED.json maps each name to an object with `error' when the form
;; signaled one, and otherwise with `text' (the agenda buffer) and `lines',
;; one object per buffer line saying where the line comes from:
;; `file' (relative name), `pos' and `headline' (0-based offsets of the
;; line's marker and of its heading), `day' (days since 1970-01-01) and
;; `type'.  Lines that are not items have none of these.

(require 'cl-lib)
(require 'org)
(require 'org-agenda)

(setq org-agenda-window-setup 'current-window)
;; The default, `auto', follows the window width, which batch mode fixes at 79.
(setq org-agenda-tags-column -80)

(defconst oracle-epoch (calendar-absolute-from-gregorian '(1 1 1970)))

(defun oracle--call-at-time (time thunk)
  "Call THUNK while every clock function reports TIME as the current time."
  (let* ((at (org-time-string-to-time time))
         (now (lambda (_fun &rest _) at))
         (first-arg (lambda (fun &optional value &rest rest)
                      (apply fun (or value at) rest)))
         (second-arg (lambda (fun first &optional value &rest rest)
                       (apply fun first (or value at) rest)))
         (both-args (lambda (fun a b) (funcall fun (or a at) (or b at))))
         (advice `((current-time . ,now)
                   (current-time-string . ,first-arg)
                   (decode-time . ,first-arg)
                   (float-time . ,first-arg)
                   (format-time-string . ,second-arg)
                   (time-add . ,both-args)
                   (time-subtract . ,both-args)
                   (time-less-p . ,both-args)
                   (time-equal-p . ,both-args))))
    (unwind-protect
        (progn
          (pcase-dolist (`(,symbol . ,function) advice)
            (advice-add symbol :around function))
          (funcall thunk))
      (pcase-dolist (`(,symbol . ,function) advice)
        (advice-remove symbol function)))))

;; Org 9.7.11 signals "Invalid function: org-element-with-disabled-cache"
;; when it reads a file's category before its element cache holds the
;; `#+CATEGORY:' line.  Parsing those lines first keeps it off that path.
(defun oracle--cache-category-keywords (file)
  (with-current-buffer (find-file-noselect file)
    (org-with-wide-buffer
     (goto-char (point-max))
     (while (re-search-backward "^[ \t]*#\\+CATEGORY:" nil t)
       (org-element-at-point)))))

(defun oracle--line (directory)
  "Describe the agenda line at point, for files under DIRECTORY."
  (let ((marker (org-get-at-bol 'org-marker))
        (headline (org-get-at-bol 'org-hd-marker))
        (day (org-get-at-bol 'day))
        (type (org-get-at-bol 'type)))
    (append
     (and marker (marker-buffer marker)
          (list (cons 'file (file-relative-name
                             (buffer-file-name (marker-buffer marker)) directory))
                (cons 'pos (1- (marker-position marker)))))
     (and headline (marker-buffer headline)
          (list (cons 'headline (1- (marker-position headline)))))
     (and day (list (cons 'day (- day oracle-epoch))))
     (and type (list (cons 'type type))))))

(defun oracle--run (case directory)
  "Build the agenda CASE asks for and return its text and line origins."
  (let* ((vars (alist-get 'vars case))
         (symbols (mapcar #'car vars))
         (values (mapcar (lambda (pair) (eval (car (read-from-string (cdr pair))) t))
                         vars))
         (org-agenda-files (mapcar (lambda (name) (expand-file-name name directory))
                                   (alist-get 'files case)))
         text lines failure)
    (mapc #'oracle--cache-category-keywords org-agenda-files)
    (cl-progv symbols values
      (oracle--call-at-time
       (alist-get 'time case)
       (lambda ()
         (condition-case err
             (progn
               (eval (car (read-from-string (alist-get 'form case))) t)
               (with-current-buffer org-agenda-buffer-name
                 (setq text (buffer-substring-no-properties (point-min) (point-max)))
                 (goto-char (point-min))
                 (while (not (eobp))
                   (push (or (oracle--line directory) (make-hash-table)) lines)
                   (forward-line 1))
                 (kill-buffer)))
           (error (setq failure (error-message-string err)))))))
    (if failure
        (list (cons 'error failure))
      (list (cons 'text text) (cons 'lines (vconcat (nreverse lines)))))))

(defun oracle--read-json (file)
  (with-temp-buffer
    (let ((coding-system-for-read 'utf-8))
      (insert-file-contents file))
    (json-parse-buffer :object-type 'alist :array-type 'list)))

(pcase-let ((`(,cases-file ,expected-file) command-line-args-left))
  (setq command-line-args-left nil)
  (let* ((directory (file-name-directory (expand-file-name cases-file)))
         (results (mapcar (lambda (case)
                            (cons (intern (alist-get 'name case))
                                  (oracle--run case directory)))
                          (oracle--read-json cases-file)))
         (coding-system-for-write 'utf-8))
    (with-temp-file expected-file
      (json-insert results))))

;;; org-agenda-oracle.el ends here
