import json, sys

def lisp_string(text):
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"') + '"'

SOURCE = "/tmp/oracle/notes.org"

def other_file(existing, heading):
    """Archive to another file, which holds `existing` (None: not there yet)."""
    write = "" if existing is None else '(with-temp-file archive (insert %s)) ' % lisp_string(existing)
    return ('(let* ((dir (make-temp-file "oracle-archive" t)) (archive (expand-file-name "notes.org_archive" dir))) '
            '%s(setq buffer-file-name "%s") '
            '(unwind-protect (let ((org-archive-location (concat archive "::" %s))) '
            '(org-archive-subtree) (message "archived") '
            '(replace-regexp-in-string (regexp-quote dir) "DIR" '
            '(with-current-buffer (find-buffer-visiting archive) '
            '(prog1 (buffer-substring-no-properties (point-min) (point-max)) (set-buffer-modified-p nil) (kill-buffer))))) '
            '(set-buffer-modified-p nil) (setq buffer-file-name nil) (delete-directory dir t)))'
            % (write, SOURCE, lisp_string(heading)))

def same_file():
    return ('(progn (make-directory "/tmp/oracle" t) (write-region "" nil "%s") (setq buffer-file-name "%s") '
            '(unwind-protect (progn (org-archive-subtree) (message "archived")) '
            '(set-buffer-modified-p nil) (setq buffer-file-name nil) (delete-directory "/tmp/oracle" t)))' % (SOURCE, SOURCE))

cases = []
def case(name, input, existing=None, heading="", infile=None, **extra):
    entry = {"name": name, "command": "archive", "input": input, "time": "2027-01-05 09:05",
             "vars": {"org-bookmark-names-plist": "nil", "org-element-use-cache": "t"}}
    if infile is None:
        entry["form"] = other_file(existing, heading)
        entry["archive"] = existing
        entry["heading"] = heading
    else:
        entry["form"] = same_file()
        if infile:
            entry["vars"]["org-archive-location"] = lisp_string(infile)
            entry["location"] = infile
    entry.update(extra)
    cases.append(entry)

case("new archive file", "* Project :work:\n** TODO ‸Task :urgent:\nbody\n** Other\n")
case("new archive file: top-level entry", "* ‸Task\nbody\n\n* Other\n")
case("existing archive file", "* ‸Task\nbody\n* Other\n", existing="\nArchived entries from file /tmp/oracle/notes.org\n\n\n* Old\n")
case("existing archive file without a final newline", "* ‸Task\n", existing="* Old")
case("empty archive file", "* ‸Task\n", existing="")
case("deep entry comes up to level 1", "* A\n** B\n*** ‸Task :x:\n**** Sub                                                                 :y:\ntext\n", existing="* Old\n")
case("entry with planning and properties", "* DONE ‸Task\nCLOSED: [2027-01-04 Mon 10:00]\n:PROPERTIES:\n:CUSTOM_ID: t1\n:END:\nbody\n", existing="* Old\n")
case("cursor in the body, blank lines after", "* Task\nbo‸dy\n\n\n* Other\n", existing="* Old\n")
case("last entry without a final newline", "* Other\n* ‸Task\nbody", existing="* Old\n")
case("file tags and category", "#+FILETAGS: :ft:\n#+CATEGORY: Cat\n* P :p:\n** ‸Task\n", existing="* Old\n")
case("category property is inherited", "* P\n:PROPERTIES:\n:CATEGORY: Prop\n:END:\n** ‸Task\n", existing="* Old\n")
case("under a heading that is not there", "* ‸Task\nbody\n", existing="* Old\ntext\n", heading="* Archived")
case("under a heading that is there", "* ‸Task\nbody\n", existing="* Archived\n** Earlier\ntext\n\n\n* Later\n", heading="* Archived")
case("under a heading with tags", "* ‸Task\n", existing="* Archived :ARCHIVE:\n", heading="* Archived")
case("under a level 2 heading in a new file", "* ‸Task\n** Sub\n", heading="** Deep")
case("same file under a heading", "* P :p:\n** ‸Task\nbody\n* Other\n", infile="::* Archived Tasks")
case("same file, heading exists", "* Archived Tasks\n** Earlier\n* P :p:\n** TODO ‸Task :own:\nbody\n* Other\n", infile="::* Archived Tasks")
case("same file, entry is last", "* P\n** ‸Task\nbody", infile="::* Archived Tasks")
case("#+ARCHIVE keyword names a heading in the file", "#+ARCHIVE: ::* Done\n* ‸Task\n* Other\n", infile="")
case("ARCHIVE property is inherited", "* P\n:PROPERTIES:\n:ARCHIVE: ::* Shelf\n:END:\n** ‸Task\n* Other\n", infile="")
case("before the first heading", "‸intro\n* Task\n", existing="* Old\n")
json.dump(cases, sys.stdout, ensure_ascii=False, indent=2)
