import json, sys
cases = []

T = "2027-01-05 10:15"
OPTIONS = {
    "log": ("org-log-into-drawer", "logIntoDrawer"),
    "reversed": ("org-log-states-order-reversed", "logStatesOrderReversed"),
}

def lisp(value):
    return "t" if value is True else "nil" if value is False else json.dumps(value)

def case(name, input, create=True, **options):
    extra = {key: options.pop(key) for key in ["cursor", "differs"] if key in options}
    c = {
        "name": name,
        "command": "logBeginning",
        "form": "(goto-char (org-log-beginning t))" if create else "(goto-char (org-log-beginning))",
        "input": input,
        "time": T,
        "args": [create],
    }
    if options:
        c["vars"] = {OPTIONS[key][0]: lisp(value) for key, value in options.items()}
        c["config"] = {OPTIONS[key][1]: value for key, value in options.items()}
    c.update(extra)
    cases.append(c)

NOTE = "- Note taken on [2027-01-04 Mon 10:00] \\\\\n  hello\n"
STATE_1 = "- State \"DONE\"       from \"TODO\"       [2027-01-04 Mon 10:00]\n"
STATE_2 = "- State \"TODO\"       from              [2027-01-03 Sun 10:00]\n"
CLOCK = "CLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00\n"

TEXTS = [
    ("bare heading", "* Task‸\n"),
    ("heading on the last line", "* Task‸"),
    ("body", "* Task\nbo‸dy\n"),
    ("body on the last line", "* Task\nbo‸dy"),
    ("blank line then body", "* Task‸\n\nbody\n"),
    ("planning and properties", "* Task‸\nSCHEDULED: <2027-01-05 Tue>\n:PROPERTIES:\n:K: v\n:END:\nbody\n"),
    ("indented planning", "* Task‸\n  SCHEDULED: <2027-01-05 Tue>\n  body\n"),
    ("indented properties before a heading", "* Task‸\n  :PROPERTIES:\n  :K: v\n  :END:\n* Next\n"),
    ("next heading", "* Task‸\n* Next\n"),
    ("child heading", "* Task‸\n** Child\n"),
    ("planning then heading", "* Task‸\nSCHEDULED: <2027-01-05 Tue>\n* Next\n"),
    ("planning on the last line", "* Task‸\nSCHEDULED: <2027-01-05 Tue>"),
    ("drawer with a note", "* Task‸\n:LOGBOOK:\n" + NOTE + ":END:\nbody\n"),
    ("empty drawer", "* Task‸\n:LOGBOOK:\n:END:\nbody\n"),
    ("drawer after the body", "* Task‸\nbody\n:LOGBOOK:\n- note\n:END:\n"),
    ("indented drawer", "* Task‸\n  :LOGBOOK:\n  - note\n  :END:\n"),
    ("lower case drawer", "* Task‸\n:logbook:\n- note\n:END:\nbody\n"),
    ("clock line", "* Task‸\n" + CLOCK + "body\n"),
    ("state notes", "* Task‸\n" + STATE_1 + STATE_2 + "body\n"),
    ("state notes then a blank line", "* Task‸\n" + STATE_1 + "\nbody\n"),
    ("state note then another item", "* Task‸\n" + STATE_1 + "- other\nbody\n"),
    ("blank line then state notes", "* Task‸\n\n" + STATE_1 + "body\n"),
    ("list that is not notes", "* Task‸\n- item\n- item two\n"),
    ("nested entry", "* Parent\n** Task\ntext‸\n** Next\n"),
]
for label, text in TEXTS:
    case(f"drawer, create: {label}", text, log=True)
    case(f"drawer, find: {label}", text, create=False, log=True)
    case(f"drawer, oldest first: {label}", text, log=True, reversed=False)
    case(f"no drawer: {label}", text)
    case(f"no drawer, oldest first: {label}", text, reversed=False)

case("named drawer", "* Task‸\nbody\n", log="NOTES")
case("property names the drawer", "* Task‸\n:PROPERTIES:\n:LOG_INTO_DRAWER: MINE\n:END:\nbody\n")
case("property inherited", "* P\n:PROPERTIES:\n:LOG_INTO_DRAWER: t\n:END:\n** Task‸\nbody\n")
case("property turns the drawer off", "* Task‸\n:PROPERTIES:\n:LOG_INTO_DRAWER: nil\n:END:\nbody\n", log=True)
case("startup word", "#+STARTUP: logdrawer\n* Task‸\nbody\n")
case("startup word turns the drawer off", "#+STARTUP: nologdrawer\n* Task‸\nbody\n", log=True)
case("before the first heading", "intro‸\n* Task\n", log=True)
# Org goes on from the line that looked like the drawer and makes the new one
# inside the block; the port makes it under the heading.
case("drawer name inside a block", "* Task‸\n#+begin_example\n:LOGBOOK:\n:END:\n#+end_example\n", log=True, differs=True)

json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
