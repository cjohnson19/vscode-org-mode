import json, sys
cases = []
def case(name, input, all=False, **extra):
    c = {"name": name, "command": "updateStatistics",
         "form": "(org-update-statistics-cookies t)" if all else "(org-update-statistics-cookies nil)",
         "input": input}
    if all:
        c["args"] = [True]
    c.update(extra)
    cases.append(c)

case("heading: counts checkboxes", "* Tasks [/]‸\n- [X] a\n- [ ] b\n")
case("heading: counts TODO children", "* Project [/]‸ [%]\n** DONE a\n** TODO b\n** c\n")
case("heading: checkboxes win over children", "* Project [/]‸\n- [X] a\n** TODO b\n")
case("heading: todo cookie data picks children", "* Project [/]‸\n:PROPERTIES:\n:COOKIE_DATA: todo\n:END:\n- [X] a\n** DONE b\n")
case("heading: nothing to count", "* Project [3/4]‸ [50%]\ntext\n")
case("heading: with tags", "* Project [/]‸                                                         :tag:\n** DONE a\n")
case("body: counts checkboxes of the entry", "* Tasks [/]\ntext‸\n- [X] a\n- [ ] b\n")
case("item: counts its sub-items", "- [-] parent [/]‸\n  - [X] a\n  - [ ] b\n")
case("item: unboxed parent still counts", "- parent [%]‸\n  - [X] a\n  - [ ] b\n  - [ ] c\n")
case("no heading: counts the list", "Progress [/]‸\n- [X] a\n- [X] b\n")
case("all: every entry", "Top [/]\n- [X] x\n* A [/]‸\n- [X] a\n- [ ] b\n* B [%]\n** DONE b1\n** TODO b2\n* C [/]\n", all=True)
case("all: nested todo counts", "* A [/]‸\n** TODO a1 [/]\n*** DONE x\n*** DONE y\n** DONE a2\n", all=True)
json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
