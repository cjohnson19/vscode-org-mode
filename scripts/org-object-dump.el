;;; org-object-dump.el --- Dump the objects in Org files as JSON lines  -*- lexical-binding: t; -*-

;; Usage: emacs --batch -Q -l scripts/org-object-dump.el FILE.org...
;;
;; For each FILE, prints a header line and then one JSON object per inline
;; object (bold, link, timestamp…) that org-element finds in paragraphs,
;; verse blocks, table rows, heading titles and item tags.  Each record
;; carries the fields `parseObjects' in src/core/objects.ts gives the same
;; object.  Run through scripts/org-object-oracle.js.  Files must be ASCII
;; or BMP-only with LF line endings: offsets are not converted.

(require 'org)
(require 'org-element)
(require 'cl-lib)

(advice-add 'org-element--get-category :override #'ignore)

(defun oracle--offset (pos) (and pos (1- pos)))

(defun oracle--bool (value) (if value t :false))

(defun oracle--fields (object)
  "Return the type-specific fields of OBJECT as an alist."
  (cl-flet ((p (prop) (org-element-property prop object)))
    (pcase (org-element-type object)
      ((or 'code 'verbatim 'latex-fragment 'statistics-cookie 'target 'radio-target)
       `((value . ,(p :value))))
      ('entity `((name . ,(p :name)) (useBrackets . ,(oracle--bool (p :use-brackets-p)))))
      ('export-snippet `((backEnd . ,(p :back-end)) (value . ,(p :value))))
      ('footnote-reference
       `((label . ,(p :label)) (referenceType . ,(symbol-name (p :type)))))
      ('inline-babel-call
       `((call . ,(p :call))
         (insideHeader . ,(p :inside-header))
         (arguments . ,(p :arguments))
         (endHeader . ,(p :end-header))
         (value . ,(p :value))))
      ('inline-src-block
       `((language . ,(p :language)) (parameters . ,(p :parameters)) (value . ,(p :value))))
      ('link
       `((linkType . ,(p :type))
         (path . ,(p :path))
         (format . ,(symbol-name (p :format)))
         (rawLink . ,(p :raw-link))
         (application . ,(p :application))
         (searchOption . ,(p :search-option))))
      ('macro `((key . ,(p :key)) (value . ,(p :value)) (args . ,(vconcat (p :args)))))
      ((or 'subscript 'superscript) `((useBrackets . ,(oracle--bool (p :use-brackets-p)))))
      ('timestamp
       `((timestampType . ,(symbol-name (p :type)))
         (rangeType . ,(and (p :range-type) (symbol-name (p :range-type))))
         (rawValue . ,(p :raw-value)))))))

(defun oracle--record (object)
  `((type . ,(symbol-name (org-element-type object)))
    (begin . ,(oracle--offset (org-element-property :begin object)))
    (end . ,(oracle--offset (org-element-property :end object)))
    (postBlank . ,(or (org-element-property :post-blank object) 0))
    (contentsBegin . ,(oracle--offset (org-element-property :contents-begin object)))
    (contentsEnd . ,(oracle--offset (org-element-property :contents-end object)))
    ,@(oracle--fields object)))

(defun oracle--print (object)
  (princ (replace-regexp-in-string
          "[^[:ascii:]]"
          (lambda (char) (format "\\u%04x" (string-to-char char)))
          (decode-coding-string
           (json-serialize object :null-object nil :false-object :false)
           'utf-8)
          t t))
  (terpri))

(defun oracle--dump (file)
  (with-temp-buffer
    (let ((coding-system-for-read 'utf-8)
          (org-inhibit-startup t)
          (org-todo-keywords '((sequence "TODO" "DONE"))))
      (insert-file-contents file)
      (org-mode)
      (let ((records (org-element-map (org-element-parse-buffer)
                         (cl-set-difference org-element-all-objects
                                            '(citation citation-reference))
                       #'oracle--record)))
        (oracle--print `((oracle . "org-objects")
                         (org . ,(org-version))
                         (emacs . ,emacs-version)))
        (mapc #'oracle--print records)))))

(let ((files command-line-args-left))
  (setq command-line-args-left nil)
  (dolist (file files)
    (condition-case err
        (oracle--dump file)
      (error (oracle--print `((oracle . "org-objects")
                              (error . ,(error-message-string err))))))))

;;; org-object-dump.el ends here
