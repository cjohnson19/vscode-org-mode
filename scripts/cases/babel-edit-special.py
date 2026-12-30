import json, sys
def lisp(s): return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
cases = []
def contents(name, input, **extra):
    cases.append(dict(name="contents: " + name, command="contents", input=input,
        form="(progn (org-edit-special) (prog1 (buffer-string) (org-edit-src-abort)))", **extra))
# The edit buffer as text, with the cursor and the mark of an active region marked in it.
MARKED = ("(let ((mark (and (region-active-p) (copy-marker (mark)))))"
          " (insert \"‸\") (when mark (save-excursion (goto-char mark) (insert \"⁁\")))"
          " (buffer-string))")
def cursor(name, input, **extra):
    cases.append(dict(name="cursor: " + name, command="cursor", input=input,
        form="(progn (org-edit-special) (prog1 %s (org-edit-src-abort)))" % MARKED, **extra))
# NEW is what the edit buffer is left holding, with ‸ its cursor: at the end where there is none.
def write(name, input, new, **extra):
    before, _, after = new.partition("‸")
    cases.append(dict(name="write back: " + name, command="writeBack", args=[before + "‸" + after], input=input,
        form="(progn (org-edit-special) (erase-buffer) (insert %s) (save-excursion (insert %s)) (org-edit-src-exit))"
            % (lisp(before), lisp(after)), **extra))
def abort(name, input, **extra):
    cases.append(dict(name="abort: " + name, command="abort", input=input,
        form="(progn (org-edit-special) (org-edit-src-abort))", **extra))

SRC = "#+begin_src python\n‸x = 1\nif x:\n    print(x)\n#+end_src\n"
contents("plain block", SRC)
contents("indented body", "#+begin_src python\n  ‸x = 1\n  if x:\n      print(x)\n#+end_src\n")
contents("indented block in a list", "- item\n  #+begin_src python\n    ‸x = 1\n\n    y = 2\n  #+end_src\n")
contents("escaped lines", "#+begin_src org\n‸,* heading\n,#+key: value\n,,* twice\n#+end_src\n")
contents("empty block", "#+begin_src python\n‸#+end_src\n")
contents("one blank line", "#+begin_src python\n‸\n#+end_src\n")
contents("preserved with -i", "#+begin_src python -i\n‸    x = 1\n  y = 2\n#+end_src\n")
contents("example block", "#+begin_example\n‸  some\n    text\n#+end_example\n")
contents("export block", "#+begin_export html\n‸  <b>bold</b>\n#+end_export\n")
contents("cursor on the begin line", "#+begin_src sh‸\necho hi\n#+end_src\n")
contents("uneven indentation", "#+begin_src python\n‸    a\n  b\n      c\n#+end_src\n")
contents("tabs", "#+begin_src python\n‸\tx = 1\n\t\ty = 2\n#+end_src\n")

write("plain block", SRC, "y = 2\nif y:\n    print(y)\n")
write("without a final newline", SRC, "y = 2")
write("empty", SRC, "")
write("blank lines stay empty", SRC, "a\n\n    \nb\n")
write("needs escaping", "#+begin_src org\n‸text\n#+end_src\n", "* heading\n#+key: v\n,* comma\n  * indented star\n")
write("indented block", "- item\n  #+begin_src python\n    ‸x = 1\n  #+end_src\n- next\n", "def f():\n    return 1\n")
write("preserved with -i", "#+begin_src python -i\n‸x = 1\n#+end_src\n", "def f():\n    return 1\n")
write("example block", "#+begin_example\n‸old\n#+end_example\n", "new\n  text\n")
write("export block", "  #+begin_export html\n  ‸<b>old</b>\n  #+end_export\n", "<i>new</i>\n  <p>x</p>\n")
write("block followed by text", SRC + "\nafter\n", "z = 3\n")
write("tabs in the code", SRC, "if x:\n\treturn 1\n")
write("content indentation zero", SRC, "y = 2\n", vars={"org-edit-src-content-indentation": "0"}, config={"src.contentIndentation": 0})
write("preserve indentation setting", "  #+begin_src python\n  ‸x = 1\n  #+end_src\n", "y = 2\n  z = 3\n", vars={"org-src-preserve-indentation": "t"}, config={"src.preserveIndentation": True})

INDENTED = "- item\n  #+begin_src python\n    x = 1\n    if x:\n        print(x)\n  #+end_src\n"
cursor("in a word", "#+begin_src python\nx = 1\nif x:\n    pr‸int(x)\n#+end_src\n")
cursor("at the start of the body", SRC)
cursor("at the end of a line", "#+begin_src python\nx = 1‸\nif x:\n    print(x)\n#+end_src\n")
cursor("at the end of the body", "#+begin_src python\nx = 1\nif x:\n    print(x)‸\n#+end_src\n")
cursor("on the begin line", "#+begin_src py‸thon\nx = 1\nif x:\n    print(x)\n#+end_src\n")
cursor("on the end line", "#+begin_src python\nx = 1\nif x:\n    print(x)\n#+end‸_src\n")
cursor("before the end line", "#+begin_src python\nx = 1\nif x:\n    print(x)\n‸#+end_src\n")
cursor("on a name line", "#+name: block\n‸#+begin_src python\nx = 1\n#+end_src\n")
cursor("in an indented block", INDENTED.replace("print", "p‸rint"))
cursor("in the indentation that is removed", "- item\n  #+begin_src python\n ‸   x = 1\n    if x:\n        print(x)\n  #+end_src\n")
cursor("in the indentation that is kept", "- item\n  #+begin_src python\n    x = 1\n    if x:\n      ‸  print(x)\n  #+end_src\n")
cursor("on a blank line", "#+begin_src python\nx = 1\n‸\ny = 2\n#+end_src\n")
cursor("after a protecting comma", "#+begin_src org\n,* hea‸ding\n,#+key: value\n#+end_src\n")
cursor("before a protecting comma", "#+begin_src org\n,* heading\n‸,#+key: value\n#+end_src\n")
cursor("in an empty block", "#+begin_src python‸\n#+end_src\n")
cursor("in a block of one blank line", "#+begin_src python\n‸\n#+end_src\n")
cursor("with indentation preserved", "#+begin_src python -i\n    x = 1\n  y ‸= 2\n#+end_src\n")
cursor("in an example block", "#+begin_example\n  some\n    te‸xt\n#+end_example\n")
cursor("in an export block", "#+begin_export html\n  <b>bo‸ld</b>\n#+end_export\n")
cursor("a selection in the body", "#+begin_src python\nx ⁁= 1\nif x:\n    pr‸int(x)\n#+end_src\n")
cursor("a selection made backward", "#+begin_src python\nx ‸= 1\nif x:\n    pr⁁int(x)\n#+end_src\n")
cursor("a selection from the begin line", "#+begin⁁_src python\nx = 1\nif ‸x:\n#+end_src\n")
cursor("a selection from the end of the body", "#+begin_src python\nx = 1\nif ‸x:\n⁁#+end_src\n")
cursor("a selection from past the block", "#+begin_src python\nx = 1\nif ‸x:\n#+end_src\nafter⁁\n")

write("cursor in a word", SRC, "y = 2\nif y:\n    pr‸int(y)\n")
write("cursor at the start", SRC, "‸y = 2\nif y:\n")
write("cursor at the end of a line", SRC, "y = 2‸\nif y:\n")
write("cursor at the start of a line", SRC, "y = 2\n‸if y:\n")
write("cursor before the final newline", SRC, "y = 2\nif y:‸\n")
write("cursor on a blank line", SRC, "a\n‸\nb\n")
write("cursor on a line of spaces", SRC, "a\n  ‸  \nb\n")
write("cursor on a last line without a newline", SRC, "y = 2\nif ‸y:")
write("cursor on a line that gets a comma", "#+begin_src org\n‸text\n#+end_src\n", "* hea‸ding\n#+key: v\n")
write("cursor before what gets a comma", "#+begin_src org\n‸text\n#+end_src\n", "text\n‸* heading\n")
write("cursor in an indented block", "- item\n  #+begin_src python\n    ‸x = 1\n  #+end_src\n- next\n", "def f():\n    ret‸urn 1\n")
write("cursor with indentation preserved", "#+begin_src python -i\n‸x = 1\n#+end_src\n", "def f():\n  ‸  return 1\n")
write("cursor in an export block", "  #+begin_export html\n  ‸<b>old</b>\n  #+end_export\n", "<i>n‸ew</i>\n")
write("cursor with content indentation zero", SRC, "y ‸= 2\n", vars={"org-edit-src-content-indentation": "0"}, config={"src.contentIndentation": 0})
write("cursor in a block that was empty", "#+begin_src python‸\n#+end_src\n", "x‸ = 1\n")

abort("from the body", "#+begin_src python\nx = 1\nif x:\n    pr‸int(x)\n#+end_src\n")
abort("from the begin line", "#+begin_src py‸thon\nx = 1\n#+end_src\n")
abort("from the end line", "#+begin_src python\nx = 1\n#+end‸_src\n")
abort("in an indented block", INDENTED.replace("print", "p‸rint"))
abort("in an empty block", "#+begin_src python‸\n#+end_src\n")
json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
