"""Cases for Org's own dispatcher commands
(org-meta-return, org-metaleft, org-shiftup, org-ctrl-c-ctrl-c, ...) on inputs
that exercise each context they tell apart."""
import json
import sys

NIL = {"vars": {"org-support-shift-select": "nil"}, "config": {"supportShiftSelect": False}}
T = {"vars": {"org-support-shift-select": "t"}, "config": {"supportShiftSelect": True}}
ALWAYS = {"vars": {"org-support-shift-select": "'always"}, "config": {"supportShiftSelect": "always"}}

GROUPS = [
    ("M-RET", "metaReturn", "(org-meta-return)", [
        ("item", "- a\n- b‸\n"),
        ("item body line", "- a\n  more‸\n- b\n"),
        ("numbered item", "1. a‸\n2. b\n"),
        ("heading", "* A\n** B‸\n"),
        ("heading with body", "* A‸\nbody\n* B\n"),
        ("body text", "* A\nbody‸\n"),
    ]),
    ("M-S-RET", "shiftMetaReturn", "(org-insert-todo-heading nil)", [
        ("checkbox item", "- [X] a‸\n"),
        ("plain item", "- a‸\n"),
        ("heading", "* TODO a‸\n"),
        ("heading without keyword", "* A\n** b‸\n"),
        ("done heading", "* DONE a‸\n"),
        ("heading under a counting parent", "* P [0/1]\n** TODO a‸\n"),
        ("heading under a percent parent", "* P [50%]\n** DONE a\n** TODO b‸\n"),
        ("item under a counting heading", "* P [1/1]\n- [X] a‸\n"),
        ("item under a counting item", "- [ ] p [0/1]\n  - [ ] a‸\n"),
    ]),
    ("M-LEFT", "metaLeft", "(org-metaleft)", [
        ("table", "| a | b‸ | c |\n| 1 | 2 | 3 |\n"),
        ("heading", "* A\n** B‸\n*** C\n"),
        ("top heading", "* A‸\n"),
        ("item", "- a\n  - b‸\n"),
        ("item out of a counting item", "- [ ] a [0/2]\n  - [ ] b\n  - [ ] c‸\n"),
        ("table inside an item", "- a\n  - b\n    | x | y‸ |\n"),
    ]),
    ("M-RIGHT", "metaRight", "(org-metaright)", [
        ("table", "| a‸ | b | c |\n| 1 | 2 | 3 |\n"),
        ("heading", "* A\n** B‸\n*** C\n"),
        ("item", "- a\n- b‸\n"),
        ("item into a counting item", "- [ ] a [0/1]\n  - [ ] b\n- [X] c‸\n"),
        ("item under a counting heading", "* P [1/2]\n- [ ] a\n- [X] b‸\n"),
        ("first item", "- a‸\n- b\n"),
    ]),
    ("M-UP", "metaUp", "(org-metaup)", [
        ("table", "| a | b |\n| 1‸ | 2 |\n"),
        ("heading", "* A\nbody a\n* B‸\nbody b\n"),
        ("first heading", "* A‸\n* B\n"),
        ("item", "- a\n- b‸\n  more\n"),
        ("numbered item", "1. a\n2. b‸\n"),
    ]),
    ("M-DOWN", "metaDown", "(org-metadown)", [
        ("table", "| a‸ | b |\n| 1 | 2 |\n"),
        ("heading", "* A‸\n** A1\n* B\n"),
        ("item", "- a‸\n- b\n"),
        ("last item", "- a\n- b‸\n"),
    ]),
    ("M-S-LEFT", "shiftMetaLeft", "(org-shiftmetaleft)", [
        ("table", "| a | b‸ | c |\n| 1 | 2 | 3 |\n"),
        ("heading", "* A\n** B‸\n*** C\n"),
        ("item", "- a\n  - b‸\n    - c\n"),
    ]),
    ("M-S-RIGHT", "shiftMetaRight", "(org-shiftmetaright)", [
        ("table", "| a | b‸ |\n| 1 | 2 |\n"),
        ("heading", "* A\n** B‸\n*** C\n"),
        ("item", "- a\n- b‸\n  - c\n"),
    ]),
    ("M-S-UP", "shiftMetaUp", "(org-shiftmetaup)", [
        ("table", "| a | b |\n| 1‸ | 2 |\n| 3 | 4 |\n"),
    ]),
    ("M-S-DOWN", "shiftMetaDown", "(org-shiftmetadown)", [
        ("table", "| a | b |\n| 1‸ | 2 |\n"),
    ]),
    ("S-UP", "shiftUp", "(org-shiftup)", [
        ("timestamp day", "<2026-12-2‸8 Mon>\n"),
        ("timestamp month", "<2026-1‸2-28 Mon>\n"),
        ("timestamp time", "<2026-12-28 Mon 10:0‸0>\n"),
        ("inactive timestamp", "[2026-12-2‸8 Mon]\n"),
        ("timestamp in a heading", "* TODO [#B] call <2026-12-2‸8 Mon>\n"),
        ("planning line", "* A\nSCHEDULED: <2026-12-2‸8 Mon>\n"),
        ("heading with a priority", "* TODO [#B] A‸\n"),
        ("heading without a priority", "* A‸\n"),
        ("heading at the highest priority", "* [#A] A‸\n"),
        ("item, shift select off", "- a\n- b‸\n", NIL),
        ("first item, shift select off", "- a‸\n- b\n", NIL),
        ("timestamp, shift select always", "<2026-12-2‸8 Mon>\n", ALWAYS),
        ("heading, shift select on", "* [#B] A‸\n", T),
    ]),
    ("S-DOWN", "shiftDown", "(org-shiftdown)", [
        ("timestamp day", "<2026-12-2‸8 Mon>\n"),
        ("timestamp year", "<202‸6-12-28 Mon>\n"),
        ("heading with a priority", "* [#B] A‸\n"),
        ("heading without a priority", "* TODO A‸\n"),
        ("heading at the lowest priority", "* [#C] A‸\n"),
        ("item, shift select off", "- a‸\n- b\n", NIL),
    ]),
    ("S-LEFT", "shiftLeft", "(org-shiftleft)", [
        ("timestamp", "<2026-12-2‸8 Mon>\n"),
        ("timestamp in a heading", "* TODO call <2026-12-2‸8 Mon>\n"),
        ("todo heading", "* TODO A‸\n"),
        ("done heading", "* DONE A‸\n"),
        ("plain heading", "* A‸\n"),
        ("timestamp, shift select always", "[2026-01-0‸1 Thu]\n", ALWAYS),
        ("item bullet", "‸- a\n- b\n", T),
        ("indented item bullet", "text\n  ‸+ a\n", T),
        ("item, shift select off", "- a\n- b‸\n", NIL),
        ("item body, shift select off", "- <2026-12-28 Mon> a‸\n", NIL),
    ]),
    ("S-RIGHT", "shiftRight", "(org-shiftright)", [
        ("timestamp", "<2026-12-3‸1 Thu>\n"),
        ("timestamp in a heading", "* TODO call <2026-12-2‸8 Mon>\n"),
        ("todo heading", "* TODO A‸\n"),
        ("done heading", "* DONE A‸\n"),
        ("plain heading", "* A‸\n"),
        ("heading with tags", "* A‸                                                                     :x:\n"),
        ("heading under a counting parent", "* P [0/1]\n** TODO A‸\n"),
        ("heading, shift select on", "* TODO A‸\n", T),
        ("item bullet", "1‸. a\n2. b\n", T),
        ("item, shift select off", "- a\n- b‸\n", NIL),
    ]),
    ("C-c -", "ctrlCMinus", "(org-ctrl-c-minus)", [
        ("table", "| a‸ | b |\n"),
        ("table in an item", "- a\n  | x‸ | y |\n"),
        ("item", "- a‸\n- b\n"),
        ("numbered item", "1. a\n2. b‸\n"),
    ]),
    ("C-c C-c", "ctrlCCtrlC", "(org-ctrl-c-ctrl-c)", [
        ("unchecked box", "- [ ] a‸\n"),
        ("checked box", "- [X] a‸\n"),
        ("box under a counting heading", "* P [0/2]\n- [ ] a‸\n- [ ] b\n"),
        ("box under a counting item", "- [ ] p [0/1]\n  - [ ] a‸\n"),
        ("item without a box repairs numbering", "1. a\n1. b‸\n"),
        ("item without a box repairs bullets", "- a\n+ b‸\n"),
        ("item without a box refreshes the count", "* P [0/0]\n- [ ] a\n- b‸\n"),
        ("second line of an item", "- [ ] a\n  more‸\n"),
        ("cookie on a heading", "* P [0/0‸]\n** TODO a\n** DONE b\n"),
        ("cookie on an item", "- [ ] p [0/0‸]\n  - [X] a\n"),
        ("cookie that is right on a heading", "* P [1/‸2]\n** TODO a\n** DONE b\n"),
        ("cookie that is right on an item", "- [X] p [1/‸1]\n  - [X] a\n"),
        ("cookie counting boxes on a heading", "* P [0/‸0] more\n- [ ] a\n- [X] b\n"),
        ("cookie counting boxes that is right", "* P [1/‸2] more\n- [ ] a\n- [X] b\n"),
        ("start of a cookie", "* P ‸[0/0]\n** TODO a\n"),
        ("start of a box cookie", "* P ‸[0/0]\n- [ ] a\n"),
        ("percent cookie", "* P [‸%] more\n** DONE a\n"),
        ("second of two cookies", "* P [0/0] [5‸%]\n** DONE a\n** TODO b\n"),
        ("table", "| a | b |\n| ccc‸ | d |\n"),
        ("table in an item", "- a\n  | x | y |\n  | long‸ | z |\n"),
        ("timestamp with the wrong day", "<2026-12-28 Tue‸>\n"),
        ("timestamp in a table", "| <2026-12-28 Tue‸> | b |\n| c | d |\n"),
        ("timestamp in a box item", "- [ ] a <2026-12-28 Tue‸>\n"),
        ("timestamp in a heading", "* TODO a <2026-12-28 Tue‸>\n"),
        ("paragraph", "just text‸\n"),
    ]),
    ("TAB", "tabInTable", "(org-cycle)", [
        ("table", "| a‸ | b |\n| ccc | d |\n"),
        ("last field", "| a | b‸ |\n"),
    ]),
    ("S-TAB", "shiftTabInTable", "(org-shifttab)", [
        ("table", "| a | b‸ |\n| ccc | d |\n"),
    ]),
    ("RET", "returnKey", "(org-return)", [
        ("table", "| a‸ | b |\n| ccc | d |\n"),
        ("last row", "| a | b‸ |\n"),
    ]),
]

cases = [
    {"name": f"{key}: {label}", "command": command, "form": form, "input": text, **(extra[0] if extra else {})}
    for key, command, form, entries in GROUPS
    for label, text, *extra in entries
]
sys.stdout.write(json.dumps(cases, indent=2, ensure_ascii=False) + "\n")
