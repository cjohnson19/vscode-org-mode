;;; org-element-dump.el --- Dump Org files' element trees as JSON lines  -*- lexical-binding: t; -*-

;; Usage: emacs --batch -Q -l scripts/org-element-dump.el FILE.org...
;;
;; For each FILE, prints a header line and then one JSON object per
;; element in document order.  Each object carries the same fields as the
;; node `parseOrg' in src/core/parse.ts builds for that element, so the
;; two can be compared directly.  Run through scripts/org-element-oracle.js.

(require 'org)
(require 'org-element)
(require 'cl-lib)

;; The category of a file is not dumped, and computing it signals
;; `invalid-function' in the Org bundled with Emacs 30 whenever the file
;; has a #+CATEGORY line, so skip it.
(advice-add 'org-element--get-category :override #'ignore)

(defvar oracle--astral nil
  "Buffer positions of characters outside the Basic Multilingual Plane.")

(defvar oracle--crlf nil
  "Non-nil when the file being dumped ends its lines with CRLF.")

(defun oracle--offset (pos)
  "Convert buffer position POS to a 0-based UTF-16 offset into the file.
That is the unit JavaScript strings and VS Code documents count in.
Emacs counts code points, so each astral character before POS adds one,
and it drops the carriage returns of a CRLF file, so each line does too."
  (and pos
       (+ (1- pos)
          (cl-count-if (lambda (p) (< p pos)) oracle--astral)
          (if oracle--crlf (1- (line-number-at-pos pos t)) 0))))

(defun oracle--bool (value) (if value t :false))

(defun oracle--name (symbol) (and symbol (symbol-name symbol)))

(defun oracle--raw-timestamp (timestamp)
  (and timestamp (org-element-property :raw-value timestamp)))

(defun oracle--fields (el)
  "Return the type-specific fields of element EL as an alist."
  (cl-flet ((p (prop) (org-element-property prop el)))
    (pcase (org-element-type el)
      ('headline
       `((level . ,(p :level))
         (rawValue . ,(p :raw-value))
         (todoKeyword . ,(p :todo-keyword))
         (todoType . ,(oracle--name (p :todo-type)))
         (priority . ,(and (p :priority) (char-to-string (p :priority))))
         (tags . ,(vconcat (p :tags)))
         (commented . ,(oracle--bool (p :commentedp)))
         (archived . ,(oracle--bool (p :archivedp)))))
      ('plain-list `((listType . ,(oracle--name (p :type)))))
      ('item
       `((bullet . ,(p :bullet))
         (checkbox . ,(oracle--name (p :checkbox)))
         (counter . ,(p :counter))
         (tag . ,(p :tag))))
      ('drawer `((name . ,(p :drawer-name))))
      ((or 'node-property 'keyword) `((key . ,(p :key)) (value . ,(p :value))))
      ('planning
       `((scheduled . ,(oracle--raw-timestamp (p :scheduled)))
         (deadline . ,(oracle--raw-timestamp (p :deadline)))
         (closed . ,(oracle--raw-timestamp (p :closed)))))
      ('clock
       `((value . ,(oracle--raw-timestamp (p :value)))
         (duration . ,(p :duration))
         (status . ,(oracle--name (p :status)))))
      ('table
       ;; Emacs collects formulas last line first; the port keeps document order.
       `((tableType . ,(oracle--name (p :type)))
         (tblfm . ,(vconcat (reverse (p :tblfm))))))
      ('table-row `((rowType . ,(oracle--name (p :type)))))
      ((or 'comment 'fixed-width 'babel-call 'diary-sexp) `((value . ,(p :value))))
      ('src-block `((language . ,(p :language)) (parameters . ,(p :parameters))))
      ('export-block `((backend . ,(p :type))))
      ('special-block `((blockType . ,(p :type)) (parameters . ,(p :parameters))))
      ('dynamic-block `((blockName . ,(p :block-name)) (arguments . ,(p :arguments))))
      ('footnote-definition `((label . ,(p :label)))))))

(defun oracle--record (el)
  (let ((begin (org-element-property :begin el)))
    `((type . ,(symbol-name (org-element-type el)))
      (begin . ,(oracle--offset begin))
      (end . ,(oracle--offset (org-element-property :end el)))
      (postAffiliated . ,(oracle--offset (or (org-element-property :post-affiliated el) begin)))
      (contentsBegin . ,(oracle--offset (org-element-property :contents-begin el)))
      (contentsEnd . ,(oracle--offset (org-element-property :contents-end el)))
      (postBlank . ,(or (org-element-property :post-blank el) 0))
      ,@(oracle--fields el))))

(defun oracle--escape (char)
  "Return the JSON \\u escape for the one-character string CHAR."
  (let ((code (string-to-char char)))
    (if (< code #x10000)
        (format "\\u%04x" code)
      (format "\\u%04x\\u%04x"
              (+ #xD800 (ash (- code #x10000) -10))
              (+ #xDC00 (logand (- code #x10000) #x3FF))))))

(defun oracle--print (object)
  "Print OBJECT as one line of ASCII JSON.
Escaping everything else keeps the output independent of the locale
Emacs happens to run in."
  (princ (replace-regexp-in-string
          "[^[:ascii:]]" #'oracle--escape
          (decode-coding-string
           (json-serialize object :null-object nil :false-object :false)
           'utf-8)
          t t))
  (terpri))

(defun oracle--dump (file)
  "Print the header and element records of FILE."
  (with-temp-buffer
    (let ((coding-system-for-read 'utf-8)
          (org-inhibit-startup t)
          (org-todo-keywords '((sequence "TODO" "DONE")))
          (oracle--astral nil)
          (oracle--crlf nil))
      (insert-file-contents file)
      (setq oracle--crlf (eq (coding-system-eol-type last-coding-system-used) 1))
      (org-mode)
      (goto-char (point-min))
      (while (re-search-forward "[\U00010000-\U0010FFFF]" nil t)
        (push (match-beginning 0) oracle--astral))
      (let ((records (org-element-map (org-element-parse-buffer 'element)
                         (cons 'org-data org-element-all-elements)
                       #'oracle--record)))
        (oracle--print `((oracle . "org-element")
                         (org . ,(org-version))
                         (emacs . ,emacs-version)))
        (mapc #'oracle--print records)))))

(let ((files command-line-args-left))
  (setq command-line-args-left nil)
  (dolist (file files)
    (condition-case err
        (oracle--dump file)
      (error (oracle--print `((oracle . "org-element")
                              (error . ,(error-message-string err))))))))

;;; org-element-dump.el ends here
