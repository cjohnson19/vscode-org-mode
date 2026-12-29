import json, sys

def lisp_string(text):
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"').replace('\n', '\\n').replace('\t', '\\t') + '"'

def lisp_list(items):
    return "(list " + " ".join(lisp_string(i) for i in items) + ")"

ANNOTATION = "[[file:/tmp/oracle/notes.org::*Heading][Heading]]"

def form(template, initial, annotation, answers, tags, date, props):
    plist = "nil" if props is None else "(list " + " ".join(":%s %s" % (k, lisp_string(v)) for k, v in props.items()) + ")"
    return ('(progn (require (quote org-capture)) (defvar org-time-was-given nil) (let ((org-capture-plist (list :buffer (current-buffer) :original-file "/tmp/oracle/notes.org" '
            ':original-file-nondirectory "notes.org")) (org-store-link-plist %s) (kill-ring (list "killed")) '
            '(user-full-name "Test User") (answers %s) (tags %s)) '
            '(cl-letf (((symbol-function (quote org-get-x-clipboard)) (lambda (_) "clip")) '
            '((symbol-function (quote org-completing-read)) (lambda (&rest _) (pop answers))) '
            '((symbol-function (quote read-string)) (lambda (&rest _) (pop answers))) '
            '((symbol-function (quote completing-read-multiple)) (lambda (&rest _) tags)) '
            '((symbol-function (quote org-read-date)) (lambda (&rest _) (org-time-string-to-time %s)))) '
            '(org-capture-fill-template %s %s %s))))'
            % (plist, lisp_list(answers), lisp_list(tags), lisp_string(date),
               lisp_string(template), lisp_string(initial) if initial is not None else "nil",
               lisp_string(annotation) if annotation is not None else "nil"))

cases = []
def case(name, template, initial=None, annotation=ANNOTATION, answers=(), tags=(), date="2027-02-03 10:30", props=None, **extra):
    entry = {"name": name, "command": "fill", "input": "‸", "time": "2027-01-05 09:05",
             "template": template, "initial": initial, "annotation": annotation,
             "answers": list(answers), "tags": list(tags), "date": date, "props": props,
             "form": form(template, initial, annotation, answers, tags, date, props)}
    entry.update(extra)
    cases.append(entry)

case("the default task template", "* TODO %?\n  %u\n  %a")
case("timestamps", "%t %T %u %U")
case("initial text repeats what leads up to it", "* Quote\n  > %i\nend", initial="one\ntwo\nthree")
case("initial text on its own", "%i", initial="one\ntwo")
case("no initial text", "a %i b")
case("annotation forms", "%a | %l | %L | %A", answers=["described"])
case("no annotation", "* %?\n%a", annotation=None)
case("empty annotation link", "* %?\n%a", annotation="[[]]")
case("file names and user", "%f | %F | %n")
case("clipboard and kill ring", "%x | %c")
case("clock escapes are empty without a clock", "[%k] [%K]")
case("custom time formats", "%<%Y-%m-%d %H:%M> %<%A %B %e %j> %<%y %b %a %I %p>")
case("an escaped percent stays", "\\%t and \\\\%t and \\\\\\%t")
case("unknown escapes stay", "%z %q 100% %")
case("prompt", "* %^{Title}\n%?", answers=["My title"])
case("prompt with a default and choices", "%^{Kind|note|note|task} %^{Other|x}", answers=["task", "x"])
case("prompt without a name", "%^{} %^", answers=["a", "b"])
case("answers can be repeated", "%^{One} %^{Two} then %\\2 %\\1", answers=["1st", "2nd"])
case("tags on a heading", "* Note %^g\nbody", tags=["a", "b"])
case("tags after text in the body", "text %^g", tags=["a"])
case("tags next to colons", "* H :x:%^g", tags=["a"])
case("no tags given", "* Note %^g", tags=[])
case("global tags prompt", "* Note %^G", tags=["z"])
case("date prompts", "%^t | %^T | %^u | %^U | %^{When}t")
case("link properties", "%:link | %:description | %:nope", props={"link": "http://example.com", "description": "Example"})
case("initial text from the link properties", "%i", initial="argument", props={"initial": "from plist"})
case("clipboard prompts", "%^C | %^L", answers=["chosen", "chosen2"])
case("blank lines around the template go", "\n\n  * Indented start\ntext  \n\n  \n")
case("tabs become spaces", "a\tb\n\tc")
case("only whitespace", "  \n\n")
case("empty", "")
case("a sexp is left alone", "%(upcase \"x\") %t", differs=True)
json.dump(cases, sys.stdout, ensure_ascii=False, indent=2)
