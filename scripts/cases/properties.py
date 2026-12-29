import json, sys
cases = []
def prop(name, command, args, form, input, **extra):
    c = {"name": name, "command": command, "args": args, "form": form, "input": input}
    c.update(extra)
    cases.append(c)

SET = '(org-set-property "%s" "%s")'
prop("set: new drawer", "setEntryProperty", ["KEY", "value"], SET % ("KEY", "value"), "* A\n‸body\n")
prop("set: from deep in the body", "setEntryProperty", ["KEY", "value"], SET % ("KEY", "value"), "* A\nSCHEDULED: <2027-01-06 Wed>\n\ntext\nmore‸\n")
prop("set: add to a drawer", "setEntryProperty", ["B", "2"], SET % ("B", "2"), "* A\n:PROPERTIES:\n:A:        1\n:END:\n‸")
prop("set: replace a value", "setEntryProperty", ["a", "2"], SET % ("a", "2"), "* A‸\n:PROPERTIES:\n:A:        1\n:END:\n")
prop("set: same value", "setEntryProperty", ["A", "1"], SET % ("A", "1"), "* A‸\n:PROPERTIES:\n:A: 1\n:END:\n")
prop("set: nested entry", "setEntryProperty", ["K", "v"], SET % ("K", "v"), "* A\n** B\ntext‸\n** C\n")
prop("set: before the first heading", "setEntryProperty", ["K", "v"], SET % ("K", "v"), "# comment\nintro‸\n* A\n")
prop("set: empty file", "setEntryProperty", ["K", "v"], SET % ("K", "v"), "‸", cursor=False)
prop("set: value is trimmed", "setEntryProperty", ["K", "  v  "], SET % ("K", "  v  "), "* A‸\n")
prop("set: invalid name", "setEntryProperty", ["bad key", "v"], SET % ("bad key", "v"), "* A‸\n")
prop("set: long key", "setEntryProperty", ["A_RATHER_LONG_KEY", "v"], SET % ("A_RATHER_LONG_KEY", "v"), "* A‸\n")
prop("delete: one of two", "deleteEntryProperty", ["A"], '(org-delete-property "A")', "* A‸\n:PROPERTIES:\n:A: 1\n:B: 2\n:END:\n")
prop("delete: the last one", "deleteEntryProperty", ["A"], '(org-delete-property "A")', "* A\n:PROPERTIES:\n:A: 1\n:END:\nbody‸\n")
prop("delete: ignores case", "deleteEntryProperty", ["a"], '(org-delete-property "a")', "* A‸\n:PROPERTIES:\n:A: 1\n:B: 2\n:END:\n")
prop("delete: missing", "deleteEntryProperty", ["Z"], '(org-delete-property "Z")', "* A‸\n:PROPERTIES:\n:A: 1\n:END:\n")
prop("delete: no drawer", "deleteEntryProperty", ["Z"], '(org-delete-property "Z")', "* A‸\n")
prop("delete globally", "deletePropertyGlobally", ["A"], '(org-delete-property-globally "A")',
     ":PROPERTIES:\n:A: 0\n:END:\n* One‸\n:PROPERTIES:\n:A: 1\n:B: 2\n:END:\n** Two\n:PROPERTIES:\n:A: 3\n:END:\n* Three\n:PROPERTIES:\n:B: 4\n:END:\n", cursor=False)
json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
