import json, sys
cases = []

# Each option is an Emacs variable and the `org.*` setting that stands for it.
OPTIONS = {
    "into": ("org-clock-into-drawer", "clockIntoDrawer"),
    "log": ("org-log-into-drawer", "logIntoDrawer"),
    "reversed": ("org-log-states-order-reversed", "logStatesOrderReversed"),
    "zero": ("org-clock-out-remove-zero-time-clocks", "clockOutRemoveZeroTimeClocks"),
    "in_state": ("org-clock-in-switch-to-state", "clockInSwitchToState"),
    "out_state": ("org-clock-out-switch-to-state", "clockOutSwitchToState"),
    "when_done": ("org-clock-out-when-done", "clockOutWhenDone"),
    "total": ("org-clock-mode-line-total", "clockModeLineTotal"),
    "log_done": ("org-log-done", "logDone"),
}
SYMBOLS = ["total", "log_done"]

def lisp(key, value):
    if value is True:
        return "t"
    if value is False:
        return "nil"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, list):
        return "'(" + " ".join(json.dumps(item) for item in value) + ")"
    return "'" + value if key in SYMBOLS else json.dumps(value)

def case(name, command, form, input, time, args=None, **options):
    extra = {key: options.pop(key) for key in ["cursor", "differs"] if key in options}
    c = {"name": name, "command": command, "form": form, "input": input, "time": time}
    if args is not None:
        c["args"] = args
    if options:
        c["vars"] = {OPTIONS[key][0]: lisp(key, value) for key, value in options.items()}
        c["config"] = {OPTIONS[key][1]: value for key, value in options.items()}
    c.update(extra)
    cases.append(c)

IN_TIME = "2027-01-05 09:05"
OUT_TIME = "2027-01-05 10:15"

# The clock of the first open CLOCK line in the text is made the running one,
# the way Org picks a clock up again when it is asked to resume.
RESUME = ("(save-excursion (goto-char (point-min))"
          " (re-search-forward \"^[ \\t]*CLOCK: \\\\[[^]]*\\\\][ \\t]*$\")"
          " (let ((org-clock-in-resume t) (org-clock-in-switch-to-state nil)) (org-clock-in)))")
# The same for a line Org would not resume: the markers are set by hand.
MARK = ("(save-excursion (goto-char (point-min))"
        " (re-search-forward \"^[ \\t]*clock: *\\\\[[^]]*\\\\]\")"
        " (move-marker org-clock-marker (point))"
        " (org-back-to-heading t)"
        " (move-marker org-clock-hd-marker (point))"
        " (setq org-clock-heading (org-clock--mode-line-heading)"
        " org-clock-current-task (org-get-heading t t t t)))")

def clock_in(name, input, **options):
    case("in: " + name, "clockIn", "(org-clock-in)", input, IN_TIME, **options)

def interrupt(name, input, **options):
    case("interrupt: " + name, "clockInRunning", f"(progn {RESUME} (org-clock-in))", input, OUT_TIME, **options)

def clock_out(name, input, prelude=RESUME, **options):
    case("out: " + name, "clockOut", f"(progn {prelude} (org-clock-out))", input, OUT_TIME, **options)

def cancel(name, input, prelude=RESUME, **options):
    case("cancel: " + name, "clockCancel", f"(progn {prelude} (org-clock-cancel))", input, OUT_TIME, **options)

def todo(name, input, arg="'done", args=["done"], **options):
    case("todo: " + name, "todo", f"(progn {RESUME} (org-todo {arg}))".replace(" )", ")"), input, OUT_TIME, args=args, **options)

def update(name, input):
    case("update: " + name, "updateClockTotal", "(org-clock-update-time-maybe)", input, OUT_TIME)

C1 = "CLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00\n"
C2 = "CLOCK: [2027-01-03 Sun 10:00]--[2027-01-03 Sun 11:00] =>  1:00\n"
C3 = "CLOCK: [2027-01-02 Sat 10:00]--[2027-01-02 Sat 11:00] =>  1:00\n"
PROPS = ":PROPERTIES:\n:K: v\n:END:\n"
INDENTED_PROPS = "  :PROPERTIES:\n  :K: v\n  :END:\n"

clock_in("bare heading", "* Task‸\n")
clock_in("from the body", "* Task\nbody‸\n")
clock_in("heading on the last line", "* Task‸")
clock_in("body on the last line", "* Task\nbody‸")
clock_in("after planning", "* Task\nSCHEDULED: <2027-01-05 Tue>\n‸body\n")
clock_in("after properties", "* Task\n" + PROPS + "body‸\n")
clock_in("after planning and properties", "* TODO Task :tag:\nDEADLINE: <2027-01-05 Tue>\n" + PROPS + "\nbody‸\n")
clock_in("planning on the last line", "* Task‸\nSCHEDULED: <2027-01-05 Tue>")
clock_in("properties on the last line", "* Task‸\n" + PROPS.rstrip("\n"))
clock_in("before blank lines", "* Task‸\n\n\nbody\n")
clock_in("before a child", "* Task‸\n** Child\n")
clock_in("nested entry", "* Parent\n** Child\ntext‸\n** Sibling\n")
clock_in("before a list", "* Task‸\n- item one\n- item two\n")
clock_in("before the first heading", "intro‸\n* Task\n")
clock_in("cursor where the drawer goes", "* Task\n‸body\n")
clock_in("cursor at the end of the text", "* Task\nbody\n‸")
clock_in("cursor at the end after the heading", "* Task\n‸")
clock_in("cursor on the next heading", "* Task\nbody\n‸* Next\n")
clock_in("cursor at the end of the last line", "* Task\nbody‸")
clock_in("with a selection", "* Ta⁁sk\nbo‸dy\n")
clock_in("commented heading", "* COMMENT Task‸\n")
clock_in("keyword, priority and tags", "* TODO [#A] Task [1/2] [[https://x.org][link]] :a:b:‸\n")

clock_in("drawer: first in it", "* Task‸\n:LOGBOOK:\n" + C1 + ":END:\nbody\n")
clock_in("drawer: empty", "* Task‸\n:LOGBOOK:\n:END:\nbody\n")
clock_in("drawer: after the body", "* Task‸\nbody\n:LOGBOOK:\n" + C1 + ":END:\nmore\n")
clock_in("drawer: lower case", "* Task‸\n:logbook:\n" + C1 + ":end:\n")
clock_in("drawer: holds an open clock", "* Task‸\n:LOGBOOK:\nCLOCK: [2027-01-04 Mon 10:00]\n:END:\n")
clock_in("drawer: indented", "* Task‸\n  :LOGBOOK:\n  " + C1 + "  :END:\n")
clock_in("drawer: indented with a tab", "* Task‸\n\t:LOGBOOK:\n\t" + C1 + "\t:END:\n")
clock_in("drawer: cursor on its first line", "* Task\n:LOGBOOK:\n‸" + C1 + ":END:\n")
clock_in("drawer: cursor on its last line", "* Task\n:LOGBOOK:\n" + C1 + "‸:END:\n")
clock_in("drawer: cursor after its name", "* Task\n:LOGBOOK:‸\n" + C1 + ":END:\n")
clock_in("drawer: not one inside a block", "* Task‸\n#+begin_example\n:LOGBOOK:\n:END:\n#+end_example\n")
clock_in("drawer: of the entry only", "* Task‸\n** Child\n:LOGBOOK:\n" + C1 + ":END:\n")

clock_in("indent: like the properties", "* Task\n  SCHEDULED: <2027-01-05 Tue>\n" + INDENTED_PROPS + "  body‸\n")
clock_in("indent: before a sibling", "* Task‸\n" + INDENTED_PROPS + "* Next\n")
clock_in("indent: at the end", "* Task‸\n" + INDENTED_PROPS)
clock_in("indent: on the last line", "* Task‸\n" + INDENTED_PROPS.rstrip("\n"))
clock_in("indent: before a child", "* Task‸\n" + INDENTED_PROPS + "** Child\n")
clock_in("indent: before blank lines", "* Task‸\n" + INDENTED_PROPS + "\n* Next\n")
clock_in("indent: properties more than planning", "* Task‸\nSCHEDULED: <2027-01-05 Tue>\n" + INDENTED_PROPS + "** Child\n")
clock_in("indent: properties less than planning", "* Task‸\n  SCHEDULED: <2027-01-05 Tue>\n" + PROPS + "** Child\n")
clock_in("indent: like the planning line", "* Task‸\n  SCHEDULED: <2027-01-05 Tue>\n  body\n")
clock_in("indent: not like text before the heading", "  intro\n* Task‸\n")
clock_in("indent: no drawer, like the properties", "* Task‸\n" + INDENTED_PROPS + "  body\n", into=False)
clock_in("indent: no drawer, before a sibling", "* Task‸\n" + INDENTED_PROPS + "* Next\n", into=False)
clock_in("indent: no drawer, before an indented clock", "* Task‸\n  " + C1 + "  body\n", into=False)
clock_in("indent: no drawer, after indented text", "* Task‸\n  text\n  " + C1 + "  body\n", into=False)

clock_in("wrap: two clocks", "* Task‸\n" + C1 + C2 + "body\n")
clock_in("wrap: three clocks", "* Task‸\n" + C1 + C2 + C3 + "body\n")
clock_in("wrap: one clock", "* Task‸\n" + C1 + "body\n")
clock_in("wrap: clocks apart", "* Task‸\n" + C1 + "body\n\n" + C2 + "\nmore\n")
clock_in("wrap: after text", "* Task‸\nsome text\n" + C1 + "\n" + C2 + "body\n")
clock_in("wrap: indented clocks", "* Task‸\n  SCHEDULED: <2027-01-05 Tue>\n" + INDENTED_PROPS + "  " + C1 + "  " + C2 + "  body\n")
clock_in("wrap: one indented clock", "* Task‸\n  SCHEDULED: <2027-01-05 Tue>\n  " + C1 + "  body\n")
clock_in("wrap: an open clock", "* Task‸\nCLOCK: [2027-01-04 Mon 10:00]\nbody\n")
clock_in("wrap: clock on the last line", "* Task‸\n" + C1.rstrip("\n"))
clock_in("wrap: blank line before the clock", "* Task‸\n\n" + C1 + "body\n")
clock_in("wrap: blank lines around the clock", "* Task‸\nSCHEDULED: <2027-01-05 Tue>\n\n\n" + C1 + "\nbody\n")
clock_in("wrap: not the clocks of a child", "* Task‸\n" + C1 + "** Child\n" + C2)
clock_in("wrap: clock in another drawer", "* Task‸\n:OLD:\n" + C1 + ":END:\nbody\n")
clock_in("wrap: not a clock inside a block", "* Task‸\n#+begin_example\n" + C1 + "#+end_example\n")
clock_in("wrap: cursor where the drawer goes", "* Task\n‸" + C1 + C2 + "body\n")
clock_in("wrap: cursor in the first clock", "* Task\n" + C1.replace("Mon 10", "Mon‸ 10") + C2 + "body\n")
clock_in("wrap: cursor in the second clock", "* Task\n" + C1 + C2.replace("Sun 10", "Sun‸ 10") + "body\n")
clock_in("wrap: cursor after the clocks", "* Task\n" + C1 + C2 + "‸body\n")
clock_in("wrap: cursor in the body", "* Task\n" + C1 + C2 + "bo‸dy\n")
clock_in("wrap: one clock, cursor on it", "* Task\n‸" + C1 + "body\n")
clock_in("wrap: one clock, cursor in it", "* Task\n" + C1.replace("Mon 10", "Mon‸ 10") + "body\n")

clock_in("no drawer: bare heading", "* Task‸\n", into=False)
clock_in("no drawer: from the body", "* Task\nbody‸\n", into=False)
clock_in("no drawer: after planning", "* Task\nSCHEDULED: <2027-01-05 Tue>\nbody‸\n", into=False)
clock_in("no drawer: heading on the last line", "* Task‸", into=False)
clock_in("no drawer: cursor at the end after the heading", "* Task\n‸", into=False)
clock_in("no drawer: before the first clock", "* Task‸\n" + C1 + C2 + "body\n", into=False)
clock_in("no drawer: clock after text", "* Task‸\nsome text\n" + C1 + "body\n", into=False)
clock_in("no drawer: clocks in a drawer", "* Task‸\n:LOGBOOK:\n" + C1 + ":END:\nbody\n", into=False)
clock_in("no drawer: before a list", "* Task‸\n- item one\n- item two\n", into=False)
clock_in("no drawer: clock after a list", "* Task‸\n- item one\n- item two\n\n\n" + C1, into=False)
clock_in("no drawer: cursor on the first clock", "* Task\n‸" + C1 + "body\n", into=False)

for count in [1, 2, 3]:
    clock_in(f"from {count} clocks: none yet", "* Task‸\nbody\n", into=count)
    clock_in(f"from {count} clocks: one", "* Task‸\n" + C1 + "body\n", into=count)
    clock_in(f"from {count} clocks: two", "* Task‸\n" + C1 + C2 + "body\n", into=count)
    clock_in(f"from {count} clocks: drawer there", "* Task‸\n:LOGBOOK:\n" + C1 + ":END:\nbody\n", into=count)

clock_in("named drawer: new", "* Task‸\nbody\n", into="CLOCKING")
clock_in("named drawer: beside the log drawer", "* Task‸\n:LOGBOOK:\n- note\n:END:\nbody\n", into="CLOCKING")
clock_in("named drawer: there", "* Task‸\n:CLOCKING:\n" + C1 + ":END:\nbody\n", into="CLOCKING")
clock_in("log drawer: default name", "* Task‸\nbody\n", log=True)
clock_in("log drawer: named", "* Task‸\nbody\n", log="NOTES")
clock_in("log drawer: above the notes", "* Task‸\n:NOTES:\n- State \"DONE\"       from \"TODO\"       [2027-01-04 Mon 10:00]\n:END:\nbody\n", log="NOTES")
clock_in("log drawer: named, from 2 clocks", "* Task‸\n" + C1 + "body\n", log="NOTES", into=2)
clock_in("log drawer: startup word, from 2 clocks", "#+STARTUP: logdrawer\n* Task‸\nbody\n", into=2)

for value in ["nil", "t", "3", "MYCLOCKS", "0", "1"]:
    clock_in(f"property: CLOCK_INTO_DRAWER {value}, one clock", f"* Task‸\n:PROPERTIES:\n:CLOCK_INTO_DRAWER: {value}\n:END:\n" + C1 + "body\n")
    clock_in(f"property: CLOCK_INTO_DRAWER {value}, no clock", f"* Task‸\n:PROPERTIES:\n:CLOCK_INTO_DRAWER: {value}\n:END:\nbody\n")
clock_in("property: inherited", "* Parent\n:PROPERTIES:\n:CLOCK_INTO_DRAWER: nil\n:END:\n** Task‸\nbody\n")
clock_in("property: inherited, overridden", "* Parent\n:PROPERTIES:\n:CLOCK_INTO_DRAWER: nil\n:END:\n** Task‸\n:PROPERTIES:\n:CLOCK_INTO_DRAWER: t\n:END:\nbody\n")
clock_in("property: file keyword", "#+PROPERTY: CLOCK_INTO_DRAWER nil\n* Task‸\nbody\n")
clock_in("property: file drawer", ":PROPERTIES:\n:CLOCK_INTO_DRAWER: FILEDRAWER\n:END:\n* Task‸\nbody\n")
for value in ["nil", "t", "NOTES"]:
    clock_in(f"property: LOG_INTO_DRAWER {value}", f"* Task‸\n:PROPERTIES:\n:LOG_INTO_DRAWER: {value}\n:END:\nbody\n")
    clock_in(f"property: LOG_INTO_DRAWER {value}, no clock drawer", f"* Task‸\n:PROPERTIES:\n:LOG_INTO_DRAWER: {value}\n:END:\nbody\n", into=False)
clock_in("property: both", "* Task‸\n:PROPERTIES:\n:CLOCK_INTO_DRAWER: t\n:LOG_INTO_DRAWER: NOTES\n:END:\nbody\n")
clock_in("property: number, log drawer named", "* Task‸\n:PROPERTIES:\n:CLOCK_INTO_DRAWER: 1\n:LOG_INTO_DRAWER: NOTES\n:END:\nbody\n")

clock_in("oldest first: last in the drawer", "* Task‸\n:LOGBOOK:\n" + C1 + C2 + ":END:\nbody\n", reversed=False)
clock_in("oldest first: empty drawer", "* Task‸\n:LOGBOOK:\n:END:\nbody\n", reversed=False)
clock_in("oldest first: new drawer", "* Task‸\nbody\n", reversed=False)
clock_in("oldest first: wrap two", "* Task‸\n" + C1 + C2 + "body\n", reversed=False)
clock_in("oldest first: wrap three", "* Task‸\n" + C1 + C2 + C3 + "body\n", reversed=False)
clock_in("oldest first: wrap one", "* Task‸\n" + C1 + "body\n", reversed=False)
clock_in("oldest first: wrap one, cursor on it", "* Task\n‸" + C1 + "body\n", reversed=False)
clock_in("oldest first: no drawer", "* Task‸\n" + C1 + C2 + "body\n", reversed=False, into=False)
clock_in("oldest first: startup word", "#+STARTUP: nologstatesreversed\n* Task‸\n:LOGBOOK:\n" + C1 + ":END:\nbody\n")
clock_in("oldest first: startup word against the setting", "#+STARTUP: logstatesreversed\n* Task‸\n:LOGBOOK:\n" + C1 + ":END:\nbody\n", reversed=False)
clock_in("oldest first: cursor on the drawer end", "* Task\n:LOGBOOK:\n" + C1 + "‸:END:\n", reversed=False)
clock_in("oldest first: after a note", "* Task‸\n  :LOGBOOK:\n  - note\n    more\n  :END:\n", reversed=False)
clock_in("oldest first: like the last clock", "* Task‸\n:LOGBOOK:\n    " + C1 + ":END:\n", reversed=False)
clock_in("oldest first: blank line in the drawer", "* Task‸\n:LOGBOOK:\n" + C1 + "\n:END:\n", reversed=False)

KEYWORDS = "#+TODO: TODO STARTED | DONE\n"
clock_in("state: switched", KEYWORDS + "* TODO Task‸\nbody\n", in_state="STARTED")
clock_in("state: already there", KEYWORDS + "* STARTED Task‸\nbody\n", in_state="STARTED")
clock_in("state: from none", KEYWORDS + "* Task‸\nbody\n", in_state="STARTED")
clock_in("state: from the body", KEYWORDS + "* TODO Task\nbo‸dy\n", in_state="STARTED")
clock_in("state: reopened", KEYWORDS + "* DONE Task‸\nCLOSED: [2027-01-04 Mon 10:00]\nbody\n", in_state="STARTED", log_done="time")
clock_in("state: not in the file", "* TODO Task‸\nbody\n", in_state="STARTED")
clock_in("state: tags realigned", KEYWORDS + "* TODO Task :a:‸\n", in_state="STARTED")

clock_in("total: today", "* Task‸\n:PROPERTIES:\n:CLOCK_MODELINE_TOTAL: today\n:END:\n")
clock_in("total: current", "* Task‸\n:PROPERTIES:\n:CLOCK_MODELINE_TOTAL: current\n:END:\n")
clock_in("total: repeat", "* Task‸\n:PROPERTIES:\n:CLOCK_MODELINE_TOTAL: repeat\n:END:\n")
clock_in("total: all", "* Task‸\n:PROPERTIES:\n:CLOCK_MODELINE_TOTAL: all\n:LAST_REPEAT: [2027-01-03 Sun 10:00]\n:END:\n")
clock_in("total: since the last repeat", "* Task‸\n:PROPERTIES:\n:LAST_REPEAT: [2027-01-03 Sun 10:00]\n:END:\n")
clock_in("total: setting", "* Task‸\n", total="today")
clock_in("total: property is not inherited", "* P\n:PROPERTIES:\n:CLOCK_MODELINE_TOTAL: today\n:END:\n** Task‸\n")
clock_in("total: property over the setting", "* Task‸\n:PROPERTIES:\n:CLOCK_MODELINE_TOTAL: current\n:END:\n", total="today")

RUNNING = "* Task\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:05]\n:END:\nbody\n"
ZERO = "* Task\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 10:15]\n:END:\nbody\n"

clock_out("from the body", RUNNING.replace("body", "bo‸dy"))
clock_out("cursor at the end of the clock line", RUNNING.replace("09:05]", "09:05]‸"))
clock_out("cursor in the stamp", RUNNING.replace("09:05]", "09:‸05]"))
clock_out("cursor at the start of the clock line", RUNNING.replace("CLOCK:", "‸CLOCK:"))
clock_out("from an entry before", "* Other‸\n" + RUNNING)
clock_out("from an entry after", RUNNING + "* Later\ntext‸\n")
clock_out("clock under the heading", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]\nbody\n")
clock_out("indented", "* Task‸\n  :LOGBOOK:\n  CLOCK: [2027-01-05 Tue 09:05]\n  :END:\n")
clock_out("spaces after the stamp", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]   \nbody\n")
clock_out("cursor in the spaces after the stamp", "* Task\nCLOCK: [2027-01-05 Tue 09:05]  ‸ \nbody\n")
clock_out("over midnight", "* Task‸\nCLOCK: [2027-01-04 Mon 23:50]\n")
clock_out("over days", "* Task‸\nCLOCK: [2027-01-01 Fri 08:00]\n")
clock_out("over a hundred hours", "* Task‸\nCLOCK: [2026-12-25 Fri 08:00]\n")
clock_out("start after now", "* Task‸\nCLOCK: [2027-01-05 Tue 10:20]\n")
clock_out("start a day after now", "* Task‸\nCLOCK: [2027-01-06 Wed 12:20]\n")
clock_out("no time spent", "* Task‸\nCLOCK: [2027-01-05 Tue 10:15]\n")
clock_out("clock on the last line", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]")
clock_out("zero: line and drawer removed", ZERO.replace("* Task", "* Task‸"), zero=True)
clock_out("zero: drawer kept for other clocks", "* Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 10:15]\n" + C1 + ":END:\nbody\n", zero=True)
clock_out("zero: under the heading", "* Task‸\nCLOCK: [2027-01-05 Tue 10:15]\nbody\n", zero=True)
clock_out("zero: cursor on the line", ZERO.replace("10:15", "10:‸15"), zero=True)
clock_out("zero: cursor on the drawer end", ZERO.replace(":END:", ":EN‸D:"), zero=True)
clock_out("zero: last line of the text", "* Task‸\nCLOCK: [2027-01-05 Tue 10:15]", zero=True)
clock_out("zero: before the next heading", "* Task\nCLOCK: [2027-01-05 Tue 10:15]\n‸* Next\n", zero=True)
clock_out("zero: time was spent", "* Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 10:14]\n:END:\nbody\n", zero=True)
clock_out("empty drawers: of the entry and below it", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]\n** Child\n:LOGBOOK:\n:END:\ntext\n* Sibling\n:LOGBOOK:\n:END:\n")
clock_out("empty drawers: before the clock", "* Task‸\n:LOGBOOK:\n:END:\nCLOCK: [2027-01-05 Tue 09:05]\n\n\nbody\n")
clock_out("empty drawers: blank lines kept", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]\n:LOGBOOK:\n:END:\n\n\nbody\n")
clock_out("empty drawers: not other drawers", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]\n:NOTES:\n:END:\nbody\n")
clock_out("empty drawers: named by the setting", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]\n:NOTES:\n:END:\n:LOGBOOK:\n:END:\nbody\n", into="NOTES")
clock_out("empty drawers: none without a clock drawer", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]\n:LOGBOOK:\n:END:\nbody\n", into=False)
clock_out("state: switched", RUNNING.replace("* Task", "* TODO Task‸"), out_state="DONE")
clock_out("state: already there", RUNNING.replace("* Task", "* DONE Task‸"), out_state="DONE")
clock_out("state: closed stamp added", RUNNING.replace("* Task", "* TODO Task‸"), out_state="DONE", log_done="time")
clock_out("state: not in the file", RUNNING.replace("* Task", "* TODO Task‸"), out_state="WAIT")
clock_out("state: from another entry", "* Other‸\n" + RUNNING.replace("* Task", "* TODO Task"), out_state="DONE")
clock_out("state: cursor in the title", RUNNING.replace("* Task", "* TODO Ta‸sk"), out_state="DONE")
clock_out("odd line: lower case is gone", "* Task‸\nclock: [2027-01-05 Tue 09:05]\n", prelude=MARK)
clock_out("odd line: stamp without a day name", "* Task‸\nCLOCK: [2027-01-05 09:05]\n", prelude=MARK)
clock_out("odd line: text after the stamp", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05] and more\n", prelude=MARK)
clock_out("odd line: already closed", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]--[2027-01-05 Tue 09:30] =>  0:25\n", prelude=MARK)

cancel("from the body", RUNNING.replace("body", "bo‸dy"))
cancel("cursor on the clock line", RUNNING.replace("09:05]", "09:‸05]"))
cancel("drawer kept for other clocks", "* Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:05]\n" + C1 + ":END:\nbody\n")
cancel("last of the drawer", "* Task‸\n:LOGBOOK:\n" + C1 + "CLOCK: [2027-01-05 Tue 09:05]\n:END:\nbody\n")
cancel("clock under the heading", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]\nbody\n")
cancel("clock on the last line", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]")
cancel("indented drawer", "* Task‸\n  :LOGBOOK:\n  CLOCK: [2027-01-05 Tue 09:05]\n  :END:\n\nbody\n")
cancel("cursor at the start of the clock line", RUNNING.replace("CLOCK:", "‸CLOCK:"))
cancel("cursor at the start of the drawer end", RUNNING.replace(":END:", "‸:END:"))
cancel("cursor after the drawer", RUNNING.replace("body", "‸body"))
cancel("after an empty drawer", "* Task‸\n:NOTES:\n:END:\nCLOCK: [2027-01-05 Tue 09:05]\nbody\n")
cancel("lower case", "* Task‸\nclock: [2027-01-05 Tue 09:05]\n", prelude=MARK)

interrupt("another entry after", RUNNING + "* Other‸\ntext\n")
interrupt("another entry before", "* Other‸\ntext\n" + RUNNING)
interrupt("the same entry", RUNNING.replace("* Task", "* Task‸"))
interrupt("the same entry from its body", RUNNING.replace("body", "bo‸dy"))
interrupt("the same entry, link in the heading", RUNNING.replace("* Task", "* TODO [#A] See [[https://x.org][the \"site\"]] :tag:‸"))
interrupt("a child of the clocked entry", RUNNING + "** Child‸\n")
interrupt("the parent of the clocked entry", "* Parent‸\n*" + RUNNING)
interrupt("no time spent, line removed", ZERO + "* Other‸\n", zero=True)
interrupt("no time spent, entry before", "* Other‸\n" + ZERO, zero=True)
interrupt("states switched on both", KEYWORDS + RUNNING.replace("* Task", "* STARTED Task") + "* TODO Other‸\n", in_state="STARTED", out_state="TODO")
interrupt("cursor on the heading after the clock", "* Task\nCLOCK: [2027-01-05 Tue 09:05]\n‸* Other\n", into=False)

DONE_RUNNING = RUNNING.replace("* Task", "* TODO Task")
todo("done stops the clock", DONE_RUNNING.replace("Task", "Task‸"))
todo("from the body", DONE_RUNNING.replace("body", "bo‸dy"))
todo("closed stamp above the clock", DONE_RUNNING.replace("Task", "Task‸"), log_done="time")
todo("cycling to done", DONE_RUNNING.replace("Task", "Task‸"), arg="", args=[])
todo("a state that is not done", RUNNING.replace("* Task", "* Task‸"), arg="\"TODO\"", args=[{"keyword": "TODO"}])
todo("another entry", RUNNING + "* TODO Other‸\n")
todo("a child of the clocked entry", RUNNING + "** TODO Child‸\n")
todo("the parent of the clocked entry", "* TODO Parent‸\n*" + RUNNING)
todo("setting off", DONE_RUNNING.replace("Task", "Task‸"), when_done=False)
todo("listed state", "#+TODO: TODO WAIT | DONE\n" + DONE_RUNNING.replace("Task", "Task‸"), arg="\"WAIT\"", args=[{"keyword": "WAIT"}], when_done=["WAIT"])
todo("done is not listed", "#+TODO: TODO WAIT | DONE\n" + DONE_RUNNING.replace("Task", "Task‸"), when_done=["WAIT"])
todo("done once more", RUNNING.replace("* Task", "* DONE Task‸"), arg="\"DONE\"", args=[{"keyword": "DONE"}])
todo("no time spent, line removed", "* TODO Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 10:15]\n:END:\n", zero=True)
todo("selection of headings", "⁁* TODO A\n" + DONE_RUNNING + "‸")
todo("clock under the heading", "* TODO Task‸\nCLOCK: [2027-01-05 Tue 09:05]\nbody\n", log_done="time")
todo("cursor on the clock line", "* TODO Task\nCLOCK: [2027-01-05 Tue 09:05]‸\nbody\n", log_done="time")
todo("parent cookie", "* Parent [0/1]\n*" + DONE_RUNNING.replace("Task", "Task‸"))

update("total wrong", "* Task\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] =>  1:00‸\n")
update("no total", "* Task\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30]‸\n")
update("day names wrong", "* Task\nCLO‸CK: [2027-01-04 Tue 10:00]--[2027-01-05 Fri 11:30] =>  1:00\n")
update("over days", "* Task\n‸CLOCK: [2027-01-01 Fri 08:00]--[2027-01-05 Tue 10:15] =>  0:00\n")
update("end before start", "* Task\nCLOCK: [2027-01-05 Tue 10:20]--[2027-01-05 Tue 10:15] =>  0:00‸\n")
update("indented", "* Task\n  CLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] =>  9:99‸\n")
update("cursor in the total", "* Task\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] => 10:0‸0\n")
update("cursor in the first stamp", "* Task\nCLOCK: [2027-01-04 Mon 10:‸00]--[2027-01-04 Mon 11:30] =>  1:00\n")
update("stamps without day names, cursor at the end", "* Task\nCLOCK: [2027-01-04 10:00]--[2027-01-04 11:30]‸\n")
update("stamps without day names, cursor in the second", "* Task\nCLOCK: [2027-01-04 10:00]--[2027-01-04 11:‸30] =>  0:00\n")
update("stamps without day names, cursor between them", "* Task\nCLOCK: [2027-01-04 10:00]-‸-[2027-01-04 11:30] =>  0:00\n")
update("text after the stamps", "* Task\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] and more‸\n")
update("open clock", "* Task\nCLOCK: [2027-01-04 Mon 10:00]‸\n")
update("not a clock line", "* Task\nbody‸ [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30]\n")
update("total already right", "* Task\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] =>  1:30‸\n")

# The value recorded is what the overlays show, one per line: the number of
# the heading's line and the text put in place of its title and tags.
OVERLAYS = ("(mapconcat (lambda (o) (format \"%d|%s\" (line-number-at-pos (overlay-start o))"
            " (overlay-get o 'display)))"
            " (sort (copy-sequence org-clock-overlays)"
            " (lambda (a b) (< (overlay-start a) (overlay-start b)))) \"\n\")")
DISPLAY_ARGS = {None: "", "today": " '(4)", "all": " 1"}

def display(name, input, range=None, **options):
    arg = DISPLAY_ARGS.get(range, " '%s" % range)
    case("display: " + name, "clockDisplay", "(progn (org-clock-display%s) %s)" % (arg, OVERLAYS),
         input, OUT_TIME, args=[] if range is None else [range], **options)

OPTIONS["default_range"] = ("org-clock-display-default-range", "clockDisplayDefaultRange")
SYMBOLS.append("default_range")

CLOCKED = (
    "#+TITLE: Clocked\n"
    "CLOCK: [2027-01-04 Mon 08:00]--[2027-01-04 Mon 08:10] =>  0:10\n"
    "* TODO [#A] Project‸ :work:\n"
    ":LOGBOOK:\n"
    "CLOCK: [2027-01-05 Tue 08:00]--[2027-01-05 Tue 09:30] =>  1:30\n"
    "CLOCK: [2027-01-04 Mon 23:30]--[2027-01-05 Tue 00:45] =>  1:15\n"
    "CLOCK: [2026-12-31 Thu 23:00]--[2027-01-01 Fri 02:00] =>  3:00\n"
    ":END:\n"
    "** Sub task with a long title that goes on and on until it is past the column\n"
    "CLOCK: [2026-12-28 Mon 10:00]--[2026-12-28 Mon 10:20] =>  0:20\n"
    "*** DONE Deep\n"
    "CLOCK: [2027-01-05 Tue 10:00]--[2027-01-05 Tue 10:30] =>  0:30\n"
    "CLOCK: [2027-01-05 Tue 10:00]\n"
    "** Nothing clocked\n"
    "body\n"
    "* Other\n"
    "CLOCK: [2026-06-01 Mon 09:00]--[2026-06-03 Wed 12:00] => 51:00\n"
    "CLOCK: => 2:05\n"
    "* Wide 日本語 title\n"
    "CLOCK: [2027-01-03 Sun 09:00]--[2027-01-03 Sun 09:01] =>  0:01\n"
    "* Empty\n"
)
display("this year by default", CLOCKED)
display("today", CLOCKED, "today")
display("all", CLOCKED, "all")
[display(name, CLOCKED, name) for name in
 ["yesterday", "thisweek", "lastweek", "thismonth", "lastmonth", "thisyear", "lastyear", "untilnow"]]
display("default range from the setting", CLOCKED, default_range="lastyear")
display("nothing clocked", "* Task‸\nbody\n")
display("no heading", "CLOCK: [2027-01-04 Mon 08:00]--[2027-01-04 Mon 08:10] =>  0:10‸\n")
display("more than a day", "* Long‸\nCLOCK: [2027-01-01 Fri 08:00]--[2027-01-03 Sun 10:15] => 50:15\n")

def shift(name, input, down=False, **options):
    case("shift: " + name, "clockTimestampsDown" if down else "clockTimestampsUp",
         "(org-shiftcontroldown)" if down else "(org-shiftcontrolup)", input, OUT_TIME, **options)

OPTIONS["rounding"] = ("org-time-stamp-rounding-minutes", "timestampRoundingMinutes")
RANGE = "* Task\nCLOCK: [2027-01-04 Mon 10:%s]--[2027-01-04 Mon 11:%s] =>  1:00\n"
SPOTS = {
    "year": "[20‸27-01-04 Mon 10:00]",
    "month": "[2027-0‸1-04 Mon 10:00]",
    "day": "[2027-01-0‸4 Mon 10:00]",
    "day name": "[2027-01-04 M‸on 10:00]",
    "hour": "[2027-01-04 Mon 1‸0:00]",
    "minute": "[2027-01-04 Mon 10:0‸0]",
    "opening bracket": "‸[2027-01-04 Mon 10:00]",
    "closing bracket": "[2027-01-04 Mon 10:00‸]",
    "after the stamp": "[2027-01-04 Mon 10:00]‸",
}
LINE = "* Task\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00\n"
SECOND_SPOTS = {
    "year": "--[20‸27-01-04 Mon 11:00]",
    "month": "--[2027-0‸1-04 Mon 11:00]",
    "day": "--[2027-01-0‸4 Mon 11:00]",
    "hour": "--[2027-01-04 Mon 1‸1:00]",
    "minute": "--[2027-01-04 Mon 11:0‸0]",
    "after the stamp": "--[2027-01-04 Mon 11:00]‸",
}
for spot, marked in SPOTS.items():
    shift("first stamp, " + spot, LINE.replace(marked.replace("‸", ""), marked, 1))
    shift("first stamp, " + spot + ", down", LINE.replace(marked.replace("‸", ""), marked, 1), down=True)
for spot, marked in SECOND_SPOTS.items():
    shift("second stamp, " + spot, LINE.replace(marked.replace("‸", ""), marked, 1))
    shift("second stamp, " + spot + ", down", LINE.replace(marked.replace("‸", ""), marked, 1), down=True)
shift("minutes off the step", RANGE % ("0‸3", "58"))
shift("minutes off the step, down", RANGE % ("0‸3", "58"), down=True)
shift("minutes off the step, second stamp", RANGE % ("03", "5‸8"))
shift("minutes off the step, second stamp, down", RANGE % ("03", "5‸8"), down=True)
shift("rounding step of 15", RANGE % ("0‸0", "00"), rounding=[0, 15])
shift("over midnight", "* Task\nCLOCK: [2027-01-04 Mon 2‸3:30]--[2027-01-05 Tue 00:15] =>  0:45\n")
shift("month from the 31st", "* Task\nCLOCK: [2027-01-3‸1 Sun 10:00]--[2027-02-01 Mon 11:00] => 25:00\n")
shift("month on the 31st", "* Task\nCLOCK: [2027-0‸1-31 Sun 10:00]--[2027-02-01 Mon 11:00] => 25:00\n")
shift("year in a leap year", "* Task\nCLOCK: [202‸8-02-29 Tue 10:00]--[2028-03-01 Wed 11:00] => 25:00\n")
# Org looks for the second stamp where it was before the first change gave
# the stamps their day names, and so moves only one of them; the port moves both.
shift("stamps without day names", "* Task\nCLOCK: [2027-01-04 10:00]--[2027-01-04 1‸1:00] =>  1:00\n", differs=True)
shift("stamps without day names, first", "* Task\nCLOCK: [2027-01-04 1‸0:00]--[2027-01-04 11:00] =>  1:00\n", differs=True)
shift("total wrong", "* Task\nCLOCK: [2027-01-04 Mon 1‸0:00]--[2027-01-04 Mon 11:00] =>  9:00\n")
shift("no total", "* Task\nCLOCK: [2027-01-04 Mon 1‸0:00]--[2027-01-04 Mon 11:00]\n")
shift("indented in a drawer", "* Task\n:LOGBOOK:\n  CLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 1‸1:00] =>  1:00\n:END:\n")
# Org means to change the one stamp of a running clock as S-up does, but
# fails on the missing second stamp before it gets there; the port changes it.
shift("open clock", "* Task\nCLOCK: [2027-01-04 Mon 1‸0:00]\n", differs=True)
shift("open clock, down", "* Task\nCLOCK: [2027-01-04 Mon 10:0‸0]\n", down=True, differs=True)
shift("between the stamps", "* Task\nCLOCK: [2027-01-04 Mon 10:00]-‸-[2027-01-04 Mon 11:00] =>  1:00\n")
shift("on the keyword", "* Task\nCL‸OCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00\n")
shift("in the total", "* Task\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:0‸0\n")
shift("not a clock line", "* Task\nSCHEDULED: <2027-01-04 Mon 1‸0:00>\n")
shift("stamp in text", "* Task\nmet [2027-01-04 Mon 1‸0:00]--[2027-01-04 Mon 11:00]\n")

clock_in("multi-byte heading", "* Tâche 😀 日本‸\ncorps é\n")
clock_in("multi-byte text before", "😀 é\n* Tâche‸\n")
clock_in("before a table", "* Task‸\n| a |\n")
clock_in("before a block", "* Task‸\n#+begin_src sh\necho\n#+end_src\n")
STATE_NOTE = "- State \"DONE\"       from \"TODO\"       [2027-01-04 Mon 10:00]\n"
clock_in("before state notes", "* Task‸\n" + STATE_NOTE + "body\n")
clock_in("no drawer: before state notes", "* Task‸\n" + STATE_NOTE + "body\n", into=False)
clock_in("wrap: clock after state notes", "* Task‸\n" + STATE_NOTE + C1 + "body\n")
clock_in("no drawer: clock after state notes", "* Task‸\n" + STATE_NOTE + C1 + "body\n", into=False)
clock_in("wrap: clock in a list item", "* Task‸\n- item\n  " + C1 + "body\n")
clock_in("deep heading", "*** Task‸\nbody\n")
clock_in("last line of blanks", "* Task‸\n   ")
clock_in("blank lines to the end", "* Task‸\n\n\n")
clock_in("from 2 clocks: drawer with notes only", "* Task‸\n:LOGBOOK:\n- note\n:END:\nbody\n", into=2)
clock_in("from 2 clocks: one in the drawer, one loose", "* Task‸\n:LOGBOOK:\n" + C1 + ":END:\n" + C2 + "body\n", into=2)
clock_in("drawer: after a loose clock", "* Task‸\n" + C1 + ":LOGBOOK:\n" + C2 + ":END:\nbody\n")
clock_in("drawer: not closed", "* Task‸\n:LOGBOOK:\n" + C1 + "body\n")
clock_in("drawer: its end on the last line", "* Task‸\n:LOGBOOK:\n" + C1 + ":END:")
clock_in("heading without a title", "* ‸\n")
clock_in("very deep heading", "* Task\n*************** inline‸\n*************** END\nbody\n")
clock_in("property: in lower case", "* Task‸\n:PROPERTIES:\n:clock_into_drawer: nil\n:END:\nbody\n")
clock_in("state: done with closed", KEYWORDS + "* TODO Task‸\nbody\n", in_state="DONE", log_done="time")
clock_in("from 0 clocks: one", "* Task‸\n" + C1, into=0)

clock_out("multi-byte", "* Tâche 😀‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:05]\n:END:\ncorps é\n")
clock_out("indented with a tab", "* Task‸\n\tCLOCK: [2027-01-05 Tue 09:05]\n")
clock_out("two open clocks", "* Task‸\nCLOCK: [2027-01-05 Tue 09:05]\nCLOCK: [2027-01-05 Tue 08:05]\n")
clock_out("a day exactly", "* Task‸\nCLOCK: [2027-01-04 Mon 10:15]\n")
clock_out("over a thousand hours", "* Task‸\nCLOCK: [2026-11-01 Sun 08:00]\n")
clock_out("zero: drawer kept for a note", "* Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 10:15]\n- note\n:END:\n", zero=True)
clock_out("zero: indented drawer", "* Task‸\n  :LOGBOOK:\n  CLOCK: [2027-01-05 Tue 10:15]\n  :END:\n  body\n", zero=True)
clock_out("zero: drawer on the last lines", "* Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 10:15]\n:END:", zero=True)
clock_out("state: tags realigned", KEYWORDS + "* TODO Task‸ :a:b:\nCLOCK: [2027-01-05 Tue 09:05]\n", out_state="DONE")
clock_out("cursor on the empty last line", "* Task\nCLOCK: [2027-01-05 Tue 09:05]\n‸")
clock_out("cursor before the first heading", "‸intro\n* Task\nCLOCK: [2027-01-05 Tue 09:05]\n")
cancel("multi-byte", "* Tâche 😀‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:05]\n:END:\ncorps é\n")
cancel("drawer on the last lines", "* Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:05]\n:END:")
cancel("drawer kept for a note", "* Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:05]\n- note\n:END:\n")
cancel("cursor on the empty last line", "* Task\nCLOCK: [2027-01-05 Tue 09:05]\n‸")
interrupt("loose clocks wrapped below the stopped one", "* A\nCLOCK: [2027-01-05 Tue 09:05]\n" + C1 + "* B‸\n" + C2)
interrupt("a child, from its body", RUNNING + "** Child\nte‸xt\n")
interrupt("no time spent, entry after", "* A‸\n* B\nCLOCK: [2027-01-05 Tue 10:15]\n", zero=True)
todo("no time spent, drawer kept, closed", "* TODO Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 10:15]\n" + C1 + ":END:\n", zero=True, log_done="time")
update("multi-byte line before", "* Tâche 😀\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] =>  1:00‸\n")
update("active stamps", "* Task\nCLOCK: <2027-01-04 Mon 10:00>--<2027-01-04 Mon 11:30> =>  1:00‸\n")
update("one dash", "* Task\nCLOCK: [2027-01-04 Mon 10:00]-[2027-01-04 Mon 11:30] =>  1:00‸\n")
update("lower case", "* Task\nclock: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] =>  1:00‸\n")
update("no space after the colon", "* Task\nCLOCK:[2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] =>  1:00‸\n")
update("stamps with seconds", "* Task\nCLOCK: [2027-01-04 Mon 10:00:30]--[2027-01-04 Mon 11:30:10] =>  1:00‸\n")
update("cursor at the start of the first line", "‸CLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] =>  1:00\n")
update("over years", "* Task\nCLOCK: [2025-01-04 Sat 10:00]--[2027-01-04 Mon 11:30] =>  1:00‸\n")
update("time range in the first stamp", "* Task\nCLOCK: [2027-01-04 Mon 10:00-10:30]--[2027-01-04 Mon 11:30] =>  1:00‸\n")

MIXED = (
    "* A‸\nCLOCK: [2027-01-05 Tue 08:00]--[2027-01-05 Tue 09:30] =>  1:30\n"
    "** B :tag:\nCLOCK: [2027-01-05 Tue 23:00]--[2027-01-06 Wed 01:00] =>  2:00\n"
    "*** C\n- note\nCLOCK: [2027-01-04 Mon 23:00]--[2027-01-05 Tue 01:00] =>  2:00\n"
    "* D\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 10:00]--[2027-01-05 Tue 10:15] =>  0:15\n:END:\n"
    "#+begin_example\nCLOCK: [2027-01-05 Tue 08:00]--[2027-01-05 Tue 09:30] =>  1:30\n#+end_example\n"
    "* E [1/2] [[https://x.org][link]] *bold*\nCLOCK: [2027-01-03 Sun 08:00]--[2027-01-04 Mon 09:30] => 25:30\n"
    "  CLOCK: [2027-01-05 Tue 08:00]--[2027-01-05 Tue 08:01]\n"
    "* F\nclock: [2027-01-05 Tue 08:00]--[2027-01-05 Tue 09:30] =>  1:30\n"
)
[display(f"mixed entries, {name or 'default'}", MIXED, name) for name in
 [None, "today", "yesterday", "thisweek", "all", "thismonth", "untilnow"]]
display("a running clock beside a closed one", "* A‸\nCLOCK: [2027-01-05 Tue 08:00]\n* B\nCLOCK: [2027-01-05 Tue 08:00]--[2027-01-05 Tue 09:00] =>  1:00\n", "today")
display("long heading with tags", "* " + "x" * 90 + " :tag:‸\nCLOCK: [2027-01-05 Tue 08:00]--[2027-01-05 Tue 09:00] =>  1:00\n", "today")
display("outermost heading below level 1", "********* Deep‸\nCLOCK: [2027-01-05 Tue 08:00]--[2027-01-05 Tue 09:00] =>  1:00\n", "today")
display("outermost headings of several levels", "** A‸\n" + C1 + "*** B\n" + C2 + "* C\n" + C3 + "** D\n" + C1, "all")
display("over a hundred hours", "* A‸\nCLOCK: [2027-01-01 Fri 00:00]--[2027-01-05 Tue 10:00] => 106:00\n", "all")
display("only a naked time", "* A‸\nCLOCK: => 3:30\n", "all")
WEEKEND = "* A‸\nCLOCK: [2027-01-03 Sun 23:00]--[2027-01-04 Mon 01:00] =>  2:00\n"
NEW_YEAR = "* A‸\nCLOCK: [2026-12-31 Thu 23:00]--[2027-01-01 Fri 01:00] =>  2:00\n"
display("clock over the start of this week", WEEKEND, "thisweek")
display("clock over the end of last week", WEEKEND, "lastweek")
display("clock over the start of this month", NEW_YEAR, "thismonth")
display("clock over the end of last month", NEW_YEAR, "lastmonth")
display("clock over the end of last year", NEW_YEAR, "lastyear")

json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
