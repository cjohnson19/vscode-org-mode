;;; org-command-oracle.el --- Record what Org commands do to small buffers  -*- lexical-binding: t; -*-

;; Usage: emacs --batch -Q -l org-command-oracle.el CASES.json EXPECTED.json
;;
;; CASES.json is an array of objects:
;;   name   unique within the file
;;   input  buffer text; ‸ marks point and ⁁, when present, the mark
;;   form   Lisp to evaluate in the buffer
;;   vars   optional object of variable name -> Lisp source for its value,
;;          bound while the buffer is set up and the form runs
;;   time   optional "YYYY-MM-DD HH:MM" to use as the current time
;;
;; EXPECTED.json maps each name to an object with `output' (the buffer text
;; afterwards, point marked the same way) and, when there was one, the
;; `error' the form signaled, the last `message' it showed and the `value'
;; it returned when that is a string.

(require 'cl-lib)
(require 'org)
(require 'org-clock)
(require 'org-table)
(require 'org-list)

(defconst oracle-point "‸")
(defconst oracle-mark "⁁")

;; The port writes spaces, so the reference must not indent with tabs.
(setq-default indent-tabs-mode nil)
(setq org-element-use-cache nil)

(defun oracle--take-marker (marker)
  "Delete MARKER from the buffer and return where it was, or nil."
  (goto-char (point-min))
  (when (search-forward marker nil t)
    (delete-region (match-beginning 0) (match-end 0))
    (point)))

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

(defun oracle--run (case)
  "Run CASE, an alist read from JSON, and return its result alist."
  (let* ((vars (alist-get 'vars case))
         (symbols (mapcar #'car vars))
         (values (mapcar (lambda (pair) (eval (car (read-from-string (cdr pair))) t))
                         vars))
         (last-message nil)
         (record-message (lambda (format-string &rest args)
                           (when format-string
                             (setq last-message
                                   (apply #'format-message format-string args)))
                           nil))
         error-text value output)
    (cl-progv symbols values
      (with-temp-buffer
        (insert (alist-get 'input case))
        (let ((mark (oracle--take-marker oracle-mark))
              (point (oracle--take-marker oracle-point)))
          (org-mode)
          (transient-mark-mode 1)
          (when mark
            (set-mark (if (and point (< point mark)) (1- mark) mark))
            (activate-mark))
          (goto-char (or point (point-min)))
          (let ((thunk (lambda ()
                         (condition-case err
                             (setq value (eval (car (read-from-string
                                                     (alist-get 'form case)))
                                               t))
                           (error (setq error-text (error-message-string err)))))))
            (advice-add 'message :override record-message)
            (unwind-protect
                (if (alist-get 'time case)
                    (oracle--call-at-time (alist-get 'time case) thunk)
                  (funcall thunk))
              (advice-remove 'message record-message)))
          (insert oracle-point)
          (setq output (buffer-substring-no-properties (point-min) (point-max))))))
    (append (list (cons 'output output))
            (and error-text (list (cons 'error error-text)))
            (and last-message (list (cons 'message last-message)))
            (and (stringp value)
                 (list (cons 'value (substring-no-properties value)))))))

(defun oracle--read-json (file)
  (with-temp-buffer
    (let ((coding-system-for-read 'utf-8))
      (insert-file-contents file))
    (json-parse-buffer :object-type 'alist :array-type 'list)))

(pcase-let ((`(,cases-file ,expected-file) command-line-args-left))
  (setq command-line-args-left nil)
  (let ((results (mapcar (lambda (case)
                           (cons (intern (alist-get 'name case)) (oracle--run case)))
                         (oracle--read-json cases-file)))
        (coding-system-for-write 'utf-8))
    (with-temp-file expected-file
      (json-insert results))))

;;; org-command-oracle.el ends here
