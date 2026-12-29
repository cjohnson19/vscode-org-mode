import json, sys
def lisp(s): return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
cases = []
def contents(name, input, **extra):
    cases.append(dict(name="contents: " + name, command="contents", input=input,
        form="(progn (org-edit-special) (prog1 (buffer-string) (org-edit-src-abort)))", **extra))
def write(name, input, new, **extra):
    cases.append(dict(name="write back: " + name, command="writeBack", args=[new], input=input, cursor=False,
        form="(progn (org-edit-special) (erase-buffer) (insert %s) (org-edit-src-exit))" % lisp(new), **extra))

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
json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
