import json, sys

def lisp_string(text):
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"').replace('\n', '\\n').replace('\t', '\\t') + '"'

def lisp_target(target):
    kind = target["type"]
    if kind == "file":
        return "(file ,file)"
    if kind == "file+headline":
        return "(file+headline ,file %s)" % lisp_string(target["headline"])
    if kind == "file+olp":
        return "(file+olp ,file %s)" % " ".join(lisp_string(h) for h in target["olp"])
    if kind == "file+regexp":
        return "(file+regexp ,file %s)" % lisp_string(target["regexp"])
    if kind == "id":
        return "(id %s)" % lisp_string(target["id"])
    raise ValueError(kind)

PROPS = {"prepend": ":prepend t", "emptyLines": ":empty-lines %d", "emptyLinesBefore": ":empty-lines-before %d",
         "emptyLinesAfter": ":empty-lines-after %d"}

def form(type, target, template, existing, options):
    props = " ".join(PROPS[k] if v is True else PROPS[k] % v for k, v in options.items())
    return ('(progn (require (quote org-capture)) (require (quote org-id)) '
            '(let* ((file (make-temp-file "oracle-capture" nil ".org" %s)) '
            '(org-id-locations-file (concat file ".ids")) (org-id-track-globally nil) '
            '(org-capture-templates (list (backquote ("x" "X" %s %s %s :immediate-finish t %s))))) '
            '(unwind-protect (progn %s(org-capture nil "x") (message "captured") '
            '(with-current-buffer (find-buffer-visiting file) '
            '(prog1 (buffer-substring-no-properties (point-min) (point-max)) (set-buffer-modified-p nil) (kill-buffer)))) '
            '(delete-file file))))'
            % (lisp_string(existing), type, lisp_target(target), lisp_string(template), props,
               '(org-id-add-location %s file) ' % lisp_string(target["id"]) if target["type"] == "id" else ""))

cases = []
def case(name, type, target, template, existing, **options):
    differs = options.pop("differs", False)
    cases.append({**({"differs": True} if differs else {}), "name": name, "command": "capture", "input": "‸", "time": "2027-01-05 09:05",
                  "vars": {"org-bookmark-names-plist": "nil", "org-element-use-cache": "t"},
                  "type": type, "target": target, "template": template, "existing": existing, "options": options,
                  "form": form(type, target, template, existing, options)})

FILE = {"type": "file"}
def headline(name): return {"type": "file+headline", "headline": name}
def olp(*path): return {"type": "file+olp", "olp": list(path)}
def regexp(re): return {"type": "file+regexp", "regexp": re}

case("entry: end of file", "entry", FILE, "* TODO %?\n  note", "#+TITLE: Inbox\n* Old\nbody\n")
case("entry: end of file without a final newline", "entry", FILE, "* New", "* Old")
case("entry: blank lines at the end of the file go", "entry", FILE, "* New", "* Old\n\n\n")
case("entry: empty file", "entry", FILE, "* New\nbody", "")
case("entry: prepend goes before the first heading", "entry", FILE, "* New", "intro\n\n* Old\n", prepend=True)
case("entry: prepend in a file without headings", "entry", FILE, "* New", "intro\n", prepend=True)
case("entry: last child of a headline", "entry", headline("Tasks"), "* TODO New\nbody", "* Tasks\n** One\ntext\n\n* Other\n")
case("entry: headline without children", "entry", headline("Tasks"), "* New", "* Tasks\n* Other\n")
case("entry: headline is created when missing", "entry", headline("Tasks"), "* New", "* Other\ntext")
case("entry: headline is found whatever its keyword and tags", "entry", headline("Tasks"), "* New", "* TODO [#A] Tasks :tag:\n* Tasks elsewhere\n")
case("entry: the parent's statistics cookie is updated", "entry", headline("Tasks"), "* TODO New", "* Tasks [1/1]\n** DONE One\n", differs=True)
case("entry: headline match ignores case", "entry", headline("tasks"), "* New", "* Other\n** Tasks\n")
case("entry: prepend is the first child", "entry", headline("Tasks"), "* New", "* Tasks\nbody\n** One\n* Other\n", prepend=True)
case("entry: prepend under a headline with no child", "entry", headline("Tasks"), "* New", "* Tasks\nbody\n\n* Other\n", prepend=True)
case("entry: outline path", "entry", olp("Projects", "Home"), "* New", "* Home\n* Projects\n** Work\n** Home\n*** Old\n** Garden\n")
case("entry: subtree levels follow the target", "entry", olp("A", "B"), "* New :tag:\n** Sub\ntext\n*** Subsub", "* A\n** B\n")
case("entry: one empty line around", "entry", headline("Tasks"), "* New", "* Tasks\n** One\n* Other\n", emptyLines=1)
case("entry: empty lines before only", "entry", FILE, "* New", "* Old\n", emptyLinesBefore=2)
case("entry: empty lines after only", "entry", headline("Tasks"), "* New", "* Tasks\n* Other\n", emptyLinesAfter=1)
case("entry: regexp on a heading", "entry", regexp("^\\*+ Inbox"), "* New", "* Top\n** Inbox\n*** Old\n* Other\n")
case("entry: regexp in body text", "entry", regexp("MARK"), "* New", "* Top\nsome MARK here\n* Other\n")
case("entry: template is not a subtree", "entry", FILE, "just text", "* Old\n")
case("entry: two entries in one template", "entry", headline("Tasks"), "* One\n* Two\n** Sub", "* Tasks\n")
case("item: appended to the list under the headline", "item", headline("Tasks"), "- new", "* Tasks\n- a\n- b\n\n* Other\n")
case("item: prepended to the list", "item", headline("Tasks"), "- new", "* Tasks\ntext\n- a\n- b\n* Other\n", prepend=True)
case("item: no list under the headline", "item", headline("Tasks"), "- new", "* Tasks\ntext\n\n* Other\n")
case("item: no list, prepend goes after the planning line and drawer", "item", headline("Tasks"), "- new", "* Tasks\nSCHEDULED: <2027-01-05 Tue>\n:PROPERTIES:\n:A: 1\n:END:\ntext\n* Other\n", prepend=True)
case("item: bullet is added to plain text", "item", headline("Tasks"), "new\nmore", "* Tasks\n- a\n")
case("item: indented list", "item", headline("Tasks"), "- new\n  more", "* Tasks\n  - a\n    - nested\n  - b\n")
case("item: numbered list continues", "item", headline("Tasks"), "- new", "* Tasks\n1. a\n2. b\n")
case("item: prepend to a numbered list", "item", headline("Tasks"), "- new", "* Tasks\n1. a\n2. b\n", prepend=True)
case("item: list bullet wins", "item", headline("Tasks"), "- new", "* Tasks\n+ a\n+ b\n")
case("item: file target finds the first list", "item", FILE, "- new", "intro\n\n- a\n- b\n\ntext\n* H\n- c\n")
case("item: file target without a list", "item", FILE, "- new", "intro\n* H\n")
case("item: file target without a list, prepend", "item", FILE, "- new", "intro\n* H\n", prepend=True)
case("item: empty line between items", "item", headline("Tasks"), "- new", "* Tasks\n- a\n- b\n", emptyLines=1)
case("checkitem", "checkitem", headline("Tasks"), "- [ ] new", "* Tasks\n- [X] a\n- [ ] b\n")
case("table-line: appended to the table", "table-line", headline("Log"), "| new | 1 |", "* Log\n| a | b |\n|---+---|\n| x | 10 |\n\n* Other\n")
case("table-line: prepend goes after the first rule", "table-line", headline("Log"), "| new | 1 |", "* Log\n| a | b |\n|---+---|\n| x | 10 |\n", prepend=True)
case("table-line: prepend without a rule", "table-line", headline("Log"), "| new | 1 |", "* Log\n| x | 10 |\n", prepend=True)
case("table-line: no table yet", "table-line", headline("Log"), "| new | 1 |", "* Log\ntext\n* Other\n")
case("table-line: file target", "table-line", FILE, "| longer cell | 1 |", "intro\n| a | b |\n")
case("table-line: template is not a table line", "table-line", headline("Log"), "oops", "* Log\n| a |\n")
case("plain: end of file", "plain", FILE, "some text\nmore", "* Old\nbody\n\n")
case("plain: start of file", "plain", FILE, "some text", "intro\n* Old\n", prepend=True)
case("plain: end of the entry", "plain", headline("Notes"), "some text", "* Notes\nbody\n\n** Child\n* Other\n")
case("plain: prepend goes after the meta data", "plain", headline("Notes"), "some text", "* Notes\nSCHEDULED: <2027-01-05 Tue>\n:PROPERTIES:\n:A: 1\n:END:\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:00]\n:END:\n\nbody\n", prepend=True)
case("plain: one empty line around", "plain", headline("Notes"), "some text", "* Notes\nbody\n* Other\n", emptyLines=1)
case("plain: regexp position", "plain", regexp("MARK"), " inserted", "* Top\nsome MARK here\n* Other\n")
json.dump(cases, sys.stdout, ensure_ascii=False, indent=2)
