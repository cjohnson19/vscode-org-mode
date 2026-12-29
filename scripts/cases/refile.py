import json, sys

NO_BOOKMARKS = {"org-bookmark-names-plist": "nil"}

def lisp_string(text):
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"') + '"'

def same_buffer(target, extra=""):
    pos = "nil" if target is None else (
        '(save-excursion (goto-char (point-min)) (re-search-forward %s) (line-beginning-position))'
        % lisp_string("^\\*+ " + target))
    return ('(progn (setq buffer-file-name "/tmp/oracle-refile.org") '
            '(unwind-protect (org-refile nil nil (list "T" buffer-file-name nil %s)) '
            '(set-buffer-modified-p nil) (setq buffer-file-name nil)))' % pos)

def other_file(target, content):
    pos = "nil" if target is None else (
        '(with-current-buffer other (goto-char (point-min)) (re-search-forward %s) (line-beginning-position))'
        % lisp_string("^\\*+ " + target))
    return ('(let* ((file (make-temp-file "oracle-refile" nil ".org" %s)) (other (find-file-noselect file))) '
            '(setq buffer-file-name "/tmp/oracle-refile.org") '
            '(unwind-protect (progn (org-refile nil nil (list "T" file nil %s)) (message "refiled") '
            '(with-current-buffer other (buffer-substring-no-properties (point-min) (point-max)))) '
            '(set-buffer-modified-p nil) (setq buffer-file-name nil) '
            '(with-current-buffer other (set-buffer-modified-p nil)) (kill-buffer other) (delete-file file)))'
            % (lisp_string(content), pos))

cases = []
def case(name, input, target, reversed=False, other=None):
    vars = dict(NO_BOOKMARKS)
    options = {}
    if reversed:
        vars["org-reverse-note-order"] = "t"
        options["reversed"] = True
    entry = {"name": name, "command": "refile", "args": [target, options], "input": input, "vars": vars}
    if other is None:
        entry["form"] = same_buffer(target)
    else:
        entry["form"] = other_file(target, other)
        entry["target"] = other
    cases.append(entry)

case("under a heading with a child", "* Target\n** Child\nbody\n* ‸Move me\ntext\n* Rest\n", "Target")
case("under a heading without children", "* Target\n* ‸Move me\ntext\n* Rest\n", "Target")
case("whole subtree goes down two levels", "* A\n** Target\n*** Child\n* ‸Move me\n** Sub\ntext\n*** Subsub\n* Rest\n", "Target")
case("subtree comes up a level", "* A\n** B\n*** ‸Move me\n**** Sub\n* Target\n", "Target")
case("cursor in the body", "* Target\n* Move me\nte‸xt\n** Sub\n* Rest\n", "Target")
case("tags are realigned when the level changes", "* Target\n* ‸Move me                                                              :a:b:\n** Sub :c:\n", "Target")
case("first heading's tags are realigned at the same level", "* Target\n** Old\n* Other\n** ‸Move me :a:\n*** Sub :c:\n", "Target")
case("source ends the buffer without a newline", "* Target\n** Child\n* ‸Move me\ntext", "Target")
case("target ends the buffer without a newline", "* ‸Move me\ntext\n* Target", "Target")
case("blank lines travel with the subtree", "* Target\nbody\n\n\n* ‸Move me\ntext\n\n* Rest\n", "Target")
case("target is the heading just before", "* Target\n* ‸Move me\n", "Target")
case("target is already the parent", "* Target\n** ‸Move me\n** Sibling\n", "Target")
case("to the top level of the file", "* A\n** ‸Move me\n*** Sub\n* B\n", None)
case("to the top level, last line unterminated", "* A\n** ‸Move me\n* B", None)
case("reversed: first child", "* Target\nbody\n** Child\n* ‸Move me\n", "Target", reversed=True)
case("reversed: before the first heading", "intro\n* A\n** ‸Move me\n* B\n", None, reversed=True)
case("target inside the subtree", "* ‸Move me\n** Target\n* Rest\n", "Target")
case("before the first heading", "‸intro\n* Target\n", "Target")
case("region of two subtrees", "* Target\n⁁* One\ntext\n* Two\n** Sub\n‸* Rest\n", "Target")
case("region that is not a run of subtrees", "* Target\n⁁** One\ntext\n* Two\n‸* Rest\n", "Target")
cases[-1]["differs"] = True
case("another file: under a heading", "* ‸Move me\ntext\n* Rest\n", "Target", other="#+TITLE: Other\n* Target\n** Child\n* Later\n")
case("another file: top level, no final newline", "* A\n** ‸Move me :tag:\ntext\n", None, other="* Existing")
case("another file: empty", "* A\n** ‸Move me\n", None, other="")
json.dump(cases, sys.stdout, ensure_ascii=False, indent=2)
