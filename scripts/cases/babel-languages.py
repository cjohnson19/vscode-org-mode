import json, sys

def lisp(v):
    if v is None: return "nil"
    if isinstance(v, (int, float)): return repr(v)
    if isinstance(v, str): return '"' + v.replace("\\", "\\\\").replace('"', '\\"') + '"'
    if isinstance(v, dict): return "hline"
    return "(" + " ".join(lisp(x) for x in v) + ")"
def q(v): return ("'" + lisp(v)) if isinstance(v, (list, dict)) or v is None else lisp(v)
def shown(s): return s.replace("\n", "\\n").replace("\t", "\\t")

HL = {"hline": True}
REQ = "(require 'ob-python) (require 'ob-shell) (require 'ob-js) (require 'ob-ruby) (require 'ob-perl)"
IMPORT = "(let ((f (make-temp-file \"ob-\"))) (with-temp-file f (insert %s)) (format \"%%S\" (org-babel-import-elisp-from-file f %s)))"

def case(name, command, args, form, **extra):
    return dict(name=name, command=command, args=args, input="‸", form=form, **extra)
def printed(name, command, args, body, **extra):
    return case(name, command, args, "(progn %s (format \"%%S\" %s))" % (REQ, body), **extra)
def text(name, command, args, body):
    return case(name, command, args, "(progn %s %s)" % (REQ, body))

# Emacs reads this one as [1 (\, 2)]; the port keeps it as a string.
MISREAD = "[1, 2] and more"
ESCAPES = ["[1, 2, 3]", "[[1, 2], [3, 4]]", "['a', 'b c']", "(1, 'x', 2.5)", "[1, None, 'None']", "{'a': 1}", "hello",
           "hello world\n", "'quoted'", "\"dq\"", "5", "2.50", "[1, [2, 3], 'it\\'s']", "['say \"hi\"', \"x'y\"]", "[]",
           "[True, False]", "['a,b', '[c]']", MISREAD, "[nil, 1, nil]", "[\"a\\\\b\", 'c\\\\d']", "[1,\n 2]", "1e3",
           "abc[1]", "-", "[[1, 'a'], None, [2, 'b']]"]
READS = ["[1, 2, 3]", "[[1, 2], [3, 4]]", "['a', 'b']", "[ 'a b', \"c\" ]", "{ a: 1 }", "hello", "'hello'",
         "'hello world'", "5", "undefined", "[\n  1,\n  2\n]", "[ true, null ]", "[ { a: 1 } ]", "\"dq str\"", "3.5", "[]"]
RULED = [["a", 1, "x"], HL, ["b", 2, "y"]]
VALUES = [1, 2.5, "str", "it's", "two\nlines", 'q"uote', "", None, [1, 2, 3], ["a", "b c"], [[1, 2], [3, 4]],
          [["k", "v"], ["k2", "v2 w"]], RULED, [["only"]], "back\\slash"]
SHIFTS = ["x = 1\nreturn x", "def f():\n    return 1\n\nreturn f()", "s = \"\"\"a\n  b\nc\"\"\"\nreturn s",
          "\tx = 1\n  \nif x:\n\t\treturn 2", "s = '''a\nb''' + 'c'\n# it's a comment\nreturn s",
          "x = 'a # not comment'\ny = \"\\\"\"\nreturn x", "a = 1 \\\n  + 2\nreturn a"]
EXPANSIONS = [("", "nil"), (":prologue pro :epilogue epi", "'((:prologue . \"pro\") (:epilogue . \"epi\"))")]
IMPORTS = ["hello\n", "hello world\n", "a b\nc d\n", "1 2 3\n", "a\tb\n1\t2\n", "a,b\n1,2\n", "a,b c\n", "x\ny\n", "5\n",
           "  padded  \n", "\"quoted text\"\n", "a, \"b, c\", d\n1,2,3\n", "| a | b |\n", "one\n\ntwo\n",
           "a  b   c\n d e f\n", "", "\n", "3.0\n", "a\tb c\n", "x,y\nplain\n", "tab\there\nno tab\n", "1 2\n3\n", "- item\n"]
TABBED = ["a\tb\n1\t2\n", "one two\n", "x\n", "a b\tc d\ne\tf\n"]

def reads(i, s):
    return [
        printed("python read %d: %s" % (i, shown(s)), "pythonRead", [s], "(org-babel-python-table-or-string %s)" % lisp(s)),
        printed("js read %d: %s" % (i, shown(s)), "jsRead", [s], "(org-babel-js-read %s)" % lisp(s)),
        printed("ruby read %d: %s" % (i, shown(s)), "rubyRead", [s], "(org-babel-ruby-table-or-string %s)" % lisp(s)),
    ]

# Emacs signals an error when a bash variable holds a table with a rule.
def shells(v):
    return [sh for sh in ["sh", "bash", "fish"] if not (sh == "bash" and v is RULED)]

def variables(i, v):
    return [
        text("python var %d" % i, "pythonValue", [v], "(org-babel-python-var-to-python %s)" % q(v)),
        text("js var %d" % i, "jsValue", [v], "(org-babel-js-var-to-js %s)" % q(v)),
        text("ruby var %d" % i, "rubyValue", [v], "(org-babel-ruby-var-to-ruby %s)" % q(v)),
        text("perl var %d" % i, "perlAssignment", [v], "(org-babel-perl--var-to-perl %s 'x)" % q(v)),
        *[text("%s var %d" % (sh, i), "shellAssignment", [v, sh],
               "(let ((shell-file-name %s)) (car (org-babel-variable-assignments:shell '((:var . (x . %s))))))" % (lisp(sh), lisp(v)))
          for sh in shells(v)],
    ]

cases = [
    *[printed("script escape %d: %s" % (i, shown(s)), "scriptEscape", [s], "(org-babel-script-escape %s)" % lisp(s),
              **({"differs": True} if s == MISREAD else {}))
      for i, s in enumerate(ESCAPES)],
    *[entry for i, s in enumerate(READS) for entry in reads(i, s)],
    *[entry for i, v in enumerate(VALUES) for entry in variables(i, v)],
    text("shell var with separator and hlines", "shellAssignmentWith", [[["a", 1], HL, ["b", 2]], "sh", ":separator , :hlines yes"],
         "(let ((shell-file-name \"sh\")) (car (org-babel-variable-assignments:shell"
         " '((:separator . \",\") (:hlines . \"yes\") (:var . (x . ((\"a\" 1) hline (\"b\" 2))))))))"),
    *[text("python shift right %d" % i, "pythonShiftRight", [s], "(org-babel-python--shift-right %s)" % lisp(s))
      for i, s in enumerate(SHIFTS)],
    *[text("expand body %d" % i, "expandBody", ["b", params, ["v1", "v2"]],
           "(org-babel-expand-body:generic \"b\" %s '(\"v1\" \"v2\"))" % alist)
      for i, (params, alist) in enumerate(EXPANSIONS)],
    *[case("import %d: %s" % (i, shown(s)), "importResults", [s], IMPORT % (lisp(s), "nil")) for i, s in enumerate(IMPORTS)],
    *[case("import tab-separated %d" % i, "importResults", [s, "tab"], IMPORT % (lisp(s), "'(16)")) for i, s in enumerate(TABBED)],
]
json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
