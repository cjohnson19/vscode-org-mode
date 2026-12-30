import json, sys
cases = []

T = "2027-01-05 09:05"

# What the settings of the port are called in Org.
OPTIONS = {
    "done": ("org-log-done", "logDone"),
    "repeat": ("org-log-repeat", "logRepeat"),
    "drawer": ("org-log-into-drawer", "logIntoDrawer"),
    "to_state": ("org-todo-repeat-to-state", "todoRepeatToState"),
    "clock_done": ("org-clock-out-when-done", "clockOutWhenDone"),
}

# Picks up the clock of the first open CLOCK line, as clock.py does.
RESUME = ("(save-excursion (goto-char (point-min))"
          " (re-search-forward \"^[ \\t]*CLOCK: \\\\[[^]]*\\\\][ \\t]*$\")"
          " (let ((org-clock-in-resume t) (org-clock-in-switch-to-state nil)) (org-clock-in)))")

def lisp(value):
    if value is True: return "t"
    if value is False: return "nil"
    return {"time": "'time", "note": "'note", "none": "nil"}.get(value, json.dumps(value))

# As in logging.py: the log line that waits for `post-command-hook' is stored
# here, with `note` typed into the note buffer or without one closed as
# C-c C-k does, and the text ends with a newline again as saving it does. Org asks whether to go on after ten shifts of a stamp; the
# port just does.
def logged(call, note):
    store = (f"(goto-char (point-max)) (insert {json.dumps(note, ensure_ascii=False)}) (org-store-log-note)" if note is not None
             else "(let ((org-note-abort t)) (org-store-log-note))")
    return ("(let ((buffer (current-buffer)) (newline (eq (char-before (point-max)) ?\\n)) (org-use-fast-todo-selection nil) value)"
            " (setq org-log-setup nil org-log-post-message nil)"
            f" (cl-letf (((symbol-function 'y-or-n-p) (lambda (&rest _) t))) {call})"
            " (when org-log-setup (org-add-log-note) (when (get-buffer \"*Org Note*\") (with-current-buffer \"*Org Note*\""
            f" (setq value (buffer-string)) {store})))"
            " (set-buffer buffer)"
            " (when newline (save-excursion (goto-char (point-max)) (unless (bolp) (insert \"\\n\"))))"
            " value)")

def case(name, input, state="'done", arg="done", note=None, clock=False, time=T, todo_options=None, **options):
    extra = {key: options.pop(key) for key in ["cursor", "differs"] if key in options}
    call = f"(org-todo {state})"
    c = {"name": name, "command": "todoClocked" if clock else "todo",
         "form": logged(f"{RESUME} {call}" if clock else call, note), "input": input, "time": time,
         "args": [note, arg, *([todo_options] if todo_options else [])]}
    if options:
        c["vars"] = {OPTIONS[key][0]: lisp(value) for key, value in options.items()}
        c["config"] = {OPTIONS[key][1]: value for key, value in options.items()}
    c.update(extra)
    cases.append(c)

# Shifts, one stamp at a time. Now is Tuesday 2027-01-05 09:05.
STAMPS = [
    "<2027-01-05 Tue +1d>", "<2026-12-01 Tue +1w>", "<2026-12-01 Tue +2w>", "<2027-01-31 Sun +1m>", "<2024-02-29 Thu +1y>",
    "<2027-01-10 Sun +1d>", "<2026-12-01 Tue 10:00 +1w>", "<2026-12-01 Tue 10:00-11:30 +1w>",
    "<2027-01-05 Tue 08:00 +3h>", "<2027-01-05 Tue 23:00 +3h>", "<2027-01-05 Tue 08:00-09:30 +20h>",
    "<2026-12-01 Tue ++1w>", "<2027-01-05 Tue ++1w>", "<2027-01-05 Tue 08:00 ++1w>", "<2027-01-05 Tue 23:00 ++1w>", "<2027-01-20 Wed ++1w>",
    "<2026-10-31 Sat ++1m>", "<2026-08-31 Mon ++1m>", "<2020-02-29 Sat ++1y>", "<2026-12-30 Wed ++1d>", "<2025-01-01 Wed ++1d>",
    "<2027-01-05 Tue 08:00 ++1h>", "<2027-01-05 Tue 08:05 ++1h>", "<2027-01-05 Tue 12:00 ++1h>", "<2027-01-04 Mon 08:00-08:30 ++5h>",
    "<2026-12-01 Tue .+1w>", "<2027-01-05 Tue .+1d>", "<2027-01-20 Wed .+1d>", "<2026-12-31 Thu .+1m>", "<2026-12-01 Tue 10:00 .+2d>",
    "<2027-01-04 Mon 08:00 .+3h>", "<2027-01-05 Tue 12:30 .+3h>", "<2027-01-05 Tue 08:00-08:30 .+3h>",
    "<2026-12-01 Tue .+2d/4d>", "<2026-12-01 Tue +1w -3d>", "<2026-12-01 Tue +1w --3d>", "<2026-12-01 Tue ++1w --3d>", "<2026-12-01 Tue .+1w --3d -2d>",
    "<2026-12-01 Tue +0d>", "<2026-12-01 Tue ++0d>", "<2026-12-01 Tue .+0d>", "<2026-12-01 Tue +10d>", "<2026-12-01 Tue -3d>", "<2026-12-01 Tue>",
    "<2026-12-01 +1w>", "<2026-12-01 Di +1w>", "<2026-12-01 Tue  +1w>", "<2026-12-01 Tue +1w >", "<2026-12-01 Tue 9:00 +1w>",
    "[2026-12-01 Tue +1w]",
]
for stamp in STAMPS:
    case(f"scheduled {stamp}", f"* TODO Task‸\nSCHEDULED: {stamp}\n")
case("deadline <2026-12-01 Tue +1w -3d>", "* TODO Task‸\nDEADLINE: <2026-12-01 Tue +1w -3d>\n")
case("time later in the day", "* TODO Task‸\nSCHEDULED: <2027-01-05 Tue 20:00 ++1d>\n", time="2027-01-05 23:59")
# Org has changed the state by the time it finds that it cannot go on.
case("hours without a time", "* TODO Task‸\nSCHEDULED: <2026-12-01 Tue +3h>\n", differs=True)
# Org cannot find a stamp again that has more than 16 characters after its time.
case("a long stamp", "* TODO Task‸\nSCHEDULED: <2026-12-01 Tue 10:00-11:00 .+1w/2w --2d>\n", differs=True)

S = "SCHEDULED: <2026-12-01 Tue +1w>"
D = "DEADLINE: <2026-12-03 Thu +1w>"
PLACES = [
    ("scheduled and deadline", f"* TODO Task‸\n{S} {D}\n"),
    ("deadline and scheduled", f"* TODO Task‸\n{D} {S}\nbody\n"),
    ("scheduled without a repeater goes", f"* TODO Task‸\nSCHEDULED: <2026-12-01 Tue> {D}\n"),
    ("scheduled last without a repeater goes", f"* TODO Task‸\n{D} SCHEDULED: <2026-12-01 Tue>\nbody\n"),
    ("scheduled alone without a repeater goes", "* TODO Task‸\nSCHEDULED: <2026-12-01 Tue>\nMeet <2026-12-01 Tue +1w>\n"),
    ("deadline without a repeater stays", f"* TODO Task‸\nDEADLINE: <2026-12-02 Wed> {S}\n"),
    ("closed goes", f"* TODO Task‸\nCLOSED: [2026-11-30 Mon 08:00] {S}\n"),
    ("in the heading", "* TODO Task <2026-12-01 Tue +1w>‸\nbody\n"),
    ("in the heading after a cursor", "* TODO Ta‸sk <2026-12-01 Tue +1w>\n"),
    ("in the body", "* TODO Task‸\nMeet <2026-12-01 Tue +1w> and <2026-12-02 Wed> and <2026-12-03 Thu ++1w>\n"),
    ("in a list and a table", "* TODO Task‸\n- <2026-12-01 Tue +1w>\n| <2026-12-01 Tue +1w> | x |\n"),
    ("a range", "* TODO Task‸\n<2026-12-01 Tue +1w>--<2026-12-02 Wed +1w>\n"),
    ("in a property", "* TODO Task‸\n:PROPERTIES:\n:WHEN: <2026-12-01 Tue +1w>\n:END:\n"),
    ("in an example block", "* TODO Task‸\n#+begin_example\n<2026-12-01 Tue +1w>\n#+end_example\n"),
    ("in a comment", "* TODO Task‸\n# <2026-12-01 Tue +1w>\n"),
    ("in verbatim text", "* TODO Task‸\n=<2026-12-01 Tue +1w>= ~<2026-12-01 Tue +1w>~\n"),
    ("in a comment beside a scheduled date", f"* TODO Task‸\n{S}\n# <2026-12-01 Tue +1w>\n"),
    ("in a child", "* TODO Task‸\n** Child\n<2026-12-01 Tue +1w>\n"),
    ("in a parent", "* Parent\n<2026-12-01 Tue +1w>\n** TODO Task‸\n"),
    ("first one repeats zero times", f"* TODO Task‸\n{S.replace('+1w', '+0w')}\n<2026-12-01 Tue +1w>\n"),
    ("later one repeats zero times", f"* TODO Task‸\n{S}\n<2026-12-01 Tue +0w>\n"),
    ("indented planning", f"* TODO Task‸\n  {S}\n  body\n"),
    ("before a heading", f"* TODO Task‸\n{S}\n* Next\n"),
    ("a list body", f"* TODO Task‸\n{S}\n- one\n- two\n"),
    ("a property drawer", f"* TODO Task‸\n{S}\n:PROPERTIES:\n:K: v\n:END:\nbody\n"),
    ("an earlier repeat", f"* TODO Task‸\n{S}\n:PROPERTIES:\n:LAST_REPEAT: [2026-12-01 Tue 08:00]\n:END:\n- State \"DONE\"       from \"TODO\"       [2026-12-01 Tue 08:00]\n"),
    ("from the body", f"* TODO Task\n{S}\nbo‸dy\n"),
    ("cursor at the start of the body", f"* TODO Task\n{S}\n‸body\n"),
    ("cursor in the keyword", f"* TO‸DO Task\n{S}\n"),
    ("cursor before the stamp", f"* TODO Task\nSCHEDULED:‸ <2026-12-01 Tue +1w>\n"),
    ("cursor at the stamp", f"* TODO Task\nSCHEDULED: ‸<2026-12-01 Tue +1w>\n"),
    ("cursor in the stamp", f"* TODO Task\nSCHEDULED: <2026-1‸2-01 Tue +1w>\n"),
    ("cursor after the stamp", f"* TODO Task\nSCHEDULED: <2026-12-01 Tue +1w>‸\n"),
    ("cursor in a stamp in the body", f"* TODO Task\nMeet <2026-12-01 Tue ++‸1w> there\n"),
    ("tags", f"* TODO Task‸ :a:\n{S}\n"),
    ("priority", f"* TODO [#A] Task‸\n{S}\n"),
    ("parent's cookie", f"* Parent [0/2]\n** TODO Task‸\n{S}\n** TODO Other\n"),
]
for label, text in PLACES:
    case(label, text)
    case(f"{label}, no log", text, repeat="none")
# The port ends the text with a newline, as Emacs does only on saving it.
case("planning on the last line", f"* TODO Task‸\n{S}", differs=True)
case("planning on the last line, no log", f"* TODO Task‸\n{S}", repeat="none")

case("a stamp without a repeater", "* TODO Task‸\nSCHEDULED: <2026-12-01 Tue>\n", done="time")
case("not a done state", f"#+TODO: TODO WAIT | DONE\n* TODO Task‸\n{S}\n", '"WAIT"', {"keyword": "WAIT"})
case("done to done", f"#+TODO: TODO | DONE DROPPED\n* DONE Task‸\n{S}\n", '"DROPPED"', {"keyword": "DROPPED"})
case("from no state", f"* Task‸\n{S}\n")
case("by cycling", f"* TODO Task‸\n{S}\n", "nil", "cycle")
case("by going right", f"* TODO Task‸\n{S}\n", "'right", "right")

SEQ = "#+TODO: TODO NEXT WAIT | DONE DROPPED\n"
STATE = ":PROPERTIES:\n:REPEAT_TO_STATE: %s\n:END:\n"
case("to the head of the sequence", SEQ + f"* WAIT Task‸\n{S}\n")
case("logs the done state it reached", SEQ + f"* WAIT Task‸\n{S}\n", '"DROPPED"', {"keyword": "DROPPED"})
case("second sequence", SEQ + f"#+TODO: BUG OPEN | FIXED\n* OPEN Task‸\n{S}\n")
case("to the state in REPEAT_TO_STATE", SEQ + f"* TODO Task‸\n{S}\n{STATE % 'NEXT'}")
case("REPEAT_TO_STATE is not a keyword", SEQ + f"* WAIT Task‸\n{S}\n{STATE % 'NOPE'}")
case("REPEAT_TO_STATE is not inherited", SEQ + f"* P\n{STATE % 'NEXT'}** TODO Task‸\n{S}\n")
case("REPEAT_TO_STATE is a done state", SEQ + f"* TODO Task‸\n{S}\n{STATE % 'DROPPED'}")
case("to the previous state", SEQ + f"* WAIT Task‸\n{S}\n", to_state=True)
case("to the previous state from none", SEQ + f"* Task‸\n{S}\n", to_state=True)
case("to a state from the settings", SEQ + f"* WAIT Task‸\n{S}\n", to_state="NEXT")
case("property over the settings", SEQ + f"* WAIT Task‸\n{S}\n{STATE % 'TODO'}", to_state="NEXT")
case("types go back to the type", f"#+TYP_TODO: Fred Sara | DONE\n* Sara Task‸\n{S}\n")

MARKED = "#+TODO: TODO(!) WAIT(@) | DONE(!) DROPPED(@)\n"
LOCAL = ":PROPERTIES:\n:LOGGING: %s\n:END:\n"
case("log: none but a clock", f"* TODO Task‸\n{S}\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00\n", repeat="none")
case("log: note", f"* TODO Task‸\n{S}\nbody\n", repeat="note", note="went well")
case("log: note abandoned", f"* TODO Task‸\n{S}\nbody\n", repeat="note")
case("log: in a drawer", f"* TODO Task‸\n{S}\nbody\n", drawer=True)
case("log: with closed on", f"* TODO Task‸\n{S}\n", done="time")
case("log: done note", f"* TODO Task‸\n{S}\n", done="note", note="fine")
case("log: done note over a repeat note", f"* TODO Task‸\n{S}\n", done="note", repeat="note", note="fine")
case("log: state marker", MARKED + f"* TODO Task‸\n{S}\n")
case("log: state marker without a repeat log", MARKED + f"* TODO Task‸\n{S}\n", repeat="none")
case("log: state marker made a note", MARKED + f"* TODO Task‸\n{S}\n", repeat="note", note="why")
case("log: state note", MARKED + f"* TODO Task‸\n{S}\n", '"DROPPED"', {"keyword": "DROPPED"}, note="why")
case("log: state note from no state", MARKED + f"* Task‸\n{S}\n", '"DROPPED"', {"keyword": "DROPPED"}, note="why")
case("log: forced note", f"* TODO Task‸\n{S}\n", "'(4)", "cycle", note="why", todo_options={"note": True})
case("log: #+STARTUP nologrepeat", f"#+STARTUP: nologrepeat\n* TODO Task‸\n{S}\n")
case("log: #+STARTUP lognoterepeat", f"#+STARTUP: lognoterepeat\n* TODO Task‸\n{S}\n", note="hm")
case("log: #+STARTUP logrepeat", f"#+STARTUP: logrepeat\n* TODO Task‸\n{S}\n", repeat="none")
case("log: LOGGING nil", f"* TODO Task‸\n{S}\n{LOCAL % 'nil'}")
case("log: LOGGING logrepeat", f"* TODO Task‸\n{S}\n{LOCAL % 'logrepeat'}", repeat="none")
case("log: LOGGING lognoterepeat", f"* TODO Task‸\n{S}\n{LOCAL % 'lognoterepeat'}", note="local")
case("log: LOGGING logs the way back", f"* TODO Task‸\n{S}\n{LOCAL % 'TODO(!) DONE(@)'}", note="local")
case("log: LOGGING logs the way back and repeats", f"* TODO Task‸\n{S}\n{LOCAL % 'TODO(!) DONE(!) logrepeat'}")
case("log: LOGGING logs the way back, repeat note", f"* TODO Task‸\n{S}\n{LOCAL % 'TODO(!) lognoterepeat'}", note="local")
case("log: LOGGING with closed and the way back", f"* TODO Task‸\n{S}\n{LOCAL % 'logdone TODO(!)'}")

case("region: each repeats, one is logged", f"⁁* TODO A\n{S}\n* TODO B\n{D}\nbody\n* TODO C\n‸* D\n")
case("region: a marker logs the last", MARKED + f"⁁* TODO A\n{S}\n* TODO B\n{D}\n‸* D\n")
case("region: parent and child", f"⁁* TODO A [0/1]\n{S}\n** TODO B\n{D}\n‸* D\n")

CLOCKED = f"* TODO Task‸\n{S}\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 08:00]\n:END:\nbody\n"
case("clock: stops and repeats", CLOCKED, clock=True)
case("clock: stops and logs in the drawer", CLOCKED, clock=True, drawer=True)
case("clock: stops without a log", CLOCKED, clock=True, repeat="none")
case("clock: left running", CLOCKED, clock=True, clock_done=False)

case("cancel: scheduled", f"* TODO Task‸\n{S}\n", "-1", "cycle", todo_options={"cancelRepeater": True})
case("cancel: deadline", f"* TODO Task‸\n{D}\n", "-1", "cycle", todo_options={"cancelRepeater": True})
case("cancel: only the first stamp", f"* TODO Task‸\n{D} {S}\n", "-1", "cycle", todo_options={"cancelRepeater": True})
case("cancel: catch-up", "* TODO Task‸\nSCHEDULED: <2026-12-01 Tue ++1w -2d>\n", "-1", "cycle", todo_options={"cancelRepeater": True})
case("cancel: body", "* TODO Task‸\n<2026-12-01 Tue .+12w>\n", "-1", "cycle", todo_options={"cancelRepeater": True})
case("cancel: first stamp does not repeat", f"* TODO Task‸\nSCHEDULED: <2026-12-01 Tue> {D}\n", "-1", "cycle", todo_options={"cancelRepeater": True})
case("cancel: no stamp", "* TODO Task‸\nbody +3d\n", "-1", "cycle", todo_options={"cancelRepeater": True})

MORE_STAMPS = [
    "<2027-01-05 Tue 09:05 ++1h>", "<2027-01-05 Tue 09:06 ++1h>", "<2027-01-05 Tue 09:04 ++1h>",
    "<2027-01-05 Tue 09:05 .+1h>", "<2027-01-05 Tue 09:05 +1h>", "<2027-01-05 Tue 00:00 ++1d>", "<2027-01-05 Tue 23:59 ++1d>",
    "<2027-01-06 Wed ++1d>", "<2027-01-06 Wed .+1d>", "<2027-01-06 Wed +1d>", "<2027-01-05 Tue ++2w>", "<2026-01-05 Mon ++1y>",
    "<2026-01-31 Sat ++1m>", "<2026-03-31 Tue +1m>", "<2027-01-29 Fri .+1m>", "<2027-01-31 Sun .+1m>", "<2024-02-29 Thu ++1y>",
    "<2024-02-29 Thu .+1y>", "<2026-12-31 Thu +1d>", "<2026-12-31 Thu 23:30 +1h>", "<2027-01-05 Tue 10:00-11:00 ++1d>",
    "<2027-01-05 Tue 23:00-23:30 +2h>", "<2027-01-05 Tue 23:00-23:30 .+2h>", "<2026-12-01 Tue +1w -1d>", "<2026-12-01 Tue ++1w -1w>",
    "<2026-12-01 Tue .+1w/2w>", "<2026-12-01 Tue +1w/2w -1d>", "<2026-12-01 Tue 10:00 +1w --1d>", "<2026-12-01 Tue +12m>",
    "<2026-12-01 Tue +100d>", "<2026-12-01 Tue ++100d>", "<2026-12-01 Tue +2y>", "<2026-12-01 Tue  10:00 +1w>", "<2026-12-01 tue +1w>",
    "<2026-12-01 Tue 7:30 ++1d>", "<2026-12-01 Tue 07:30AM +1d>", "<2026-12-01 Tue +1d +1w>", "<2026-12-01 Tue +1w>--<2026-12-03 Thu>",
    "<2026-12-01 Mardi +1w>", "<2026-12-01 火 +1w>",
]
for stamp in MORE_STAMPS:
    case(f"deadline {stamp}", f"* TODO Task‸\nDEADLINE: {stamp}\nbody\n")
case("at midnight", "* TODO Task‸\nSCHEDULED: <2027-01-05 Tue ++1d>\n", time="2027-01-05 00:00")
case("hours from just before midnight", "* TODO Task‸\nSCHEDULED: <2027-01-05 Tue 23:00 .+2h>\n", time="2027-01-05 23:59")
case("hours caught up just before midnight", "* TODO Task‸\nSCHEDULED: <2027-01-05 Tue 23:00 ++2h>\n", time="2027-01-05 23:59")

STAMP = "<2026-12-01 Tue +1w>"
MORE_PLACES = [
    ("deep heading, indented planning and properties", f"*** TODO Task‸\n    {S}\n    :PROPERTIES:\n    :K: v\n    :END:\n    body\n"),
    ("planning indented with a tab", f"* TODO Task‸\n\t{S}\n"),
    ("LAST_REPEAT before another property", f"* TODO Task‸\n{S}\n:PROPERTIES:\n:LAST_REPEAT: [2026-12-01 Tue 08:00]\n:OTHER: x\n:END:\n"),
    ("last_repeat in lower case", f"* TODO Task‸\n{S}\n:PROPERTIES:\n:last_repeat: [2026-12-01 Tue 08:00]\n:END:\n"),
    ("in a drawer", f"* TODO Task‸\n:NOTES:\n{STAMP}\n:END:\n"),
    ("in a quote block", f"* TODO Task‸\n#+begin_quote\n{STAMP}\n#+end_quote\n"),
    ("in a verse block", f"* TODO Task‸\n#+begin_verse\n{STAMP}\n#+end_verse\n"),
    ("in a center block", f"* TODO Task‸\n#+begin_center\n{STAMP}\n#+end_center\n"),
    ("in a source block", f"* TODO Task‸\n#+begin_src org\n{STAMP}\n#+end_src\n"),
    ("in an item's tag", f"* TODO Task‸\n- {STAMP} :: desc\n"),
    ("in a nested item", f"* TODO Task‸\n- a\n  - {STAMP}\n"),
    ("in a footnote", f"* TODO Task‸\n[fn:1] {STAMP}\n"),
    ("in a keyword", f"* TODO Task‸\n#+FOO: {STAMP}\n"),
    ("in a fixed-width line", f"* TODO Task‸\n: {STAMP}\n"),
    ("in a link's description", f"* TODO Task‸\n[[https://x.org][{STAMP}]]\n"),
    ("in bold text", f"* TODO Task‸\n*{STAMP}*\n"),
    ("in a clock line", f"* TODO Task‸\nCLOCK: {STAMP}\n"),
    ("in a logged note", f"* TODO Task‸\n:LOGBOOK:\n- Rescheduled from \"[2026-11-01 Sun +1w]\" on [2026-12-01 Tue 08:00]\n- note {STAMP}\n:END:\n"),
    ("in a heading with tags", f"* TODO {STAMP} Task‸ :a:b:\n"),
    ("two dates after closed", f"* TODO Task‸\nCLOSED: [2026-11-30 Mon 08:00] {D} {S}\n"),
    ("scheduled without a repeater, deadline on the next line", f"* TODO Task‸\nSCHEDULED: <2026-12-01 Tue>\nDEADLINE: <2026-12-03 Thu +1w>\n"),
    ("the word SCHEDULED in the body", f"* TODO Task‸\n{D}\nSCHEDULED: <2026-12-01 Tue>\n"),
    ("multi-byte heading and body", f"* TODO Tâche 😀‸\n{S}\ncorps é 日本\n"),
    ("multi-byte text before", f"😀 é\n* TODO Tâche 😀‸\n{S}\n"),
    ("a blank line before the body", f"* TODO Task‸\n{S}\n\nbody\n"),
    ("body on the last line", f"* TODO Task‸\n{S}\nbody"),
    ("a child that repeats too", f"* TODO Task‸\n{S}\n** TODO Child\nSCHEDULED: <2026-12-01 Tue +1d>\n"),
    ("a log drawer", f"* TODO Task‸\n{S}\n:LOGBOOK:\n- State \"DONE\"       from \"TODO\"       [2026-12-01 Tue 08:00]\n:END:\n"),
    ("properties and a log drawer", f"* TODO Task‸\n{S}\n:PROPERTIES:\n:LAST_REPEAT: [2026-12-01 Tue 08:00]\n:END:\n:LOGBOOK:\n- State \"DONE\"       from \"TODO\"       [2026-12-01 Tue 08:00]\n:END:\n"),
    ("cursor at the start of the planning line", f"* TODO Task\n‸{S}\nbody\n"),
    ("cursor on a blank line after the planning line", f"* TODO Task\n{S}\n‸\nbody\n"),
    ("cursor on the empty last line", f"* TODO Task\n{S}\n‸"),
    ("cursor in a property", f"* TODO Task\n{S}\n:PROPERTIES:\n:K: ‸v\n:END:\n"),
    ("cursor behind the keyword", f"* TODO‸ Task\n{S}\n"),
    ("cursor at the start of the heading", f"‸* TODO Task\n{S}\n"),
    ("cursor in the stars", f"*‸* TODO Task\n{S}\n"),
]
for label, text in MORE_PLACES:
    case(f"place: {label}", text)
    case(f"place: {label}, drawer", text, drawer=True)
# Org reads a caption's text and so finds the stamp; the port does not, and the task stays done.
case("place: in a caption", f"* TODO Task‸\n#+CAPTION: {STAMP}\n| a |\n", differs=True)
case("place: heading on the last line, drawer", f"* TODO Task {STAMP}‸", drawer=True)
case("place: no log, cursor at the start of the body", f"* TODO Task\n{S}\n‸body\n", repeat="none")
case("place: closed on, drawer", f"* TODO Task‸\n{S}\nbody\n", done="time", drawer=True)
case("place: done note in a drawer", f"* TODO Task‸\n{S}\nbody\n", done="note", drawer=True, note="n")
case("place: multi-byte repeat note", f"* TODO Task‸\n{S}\nbody\n", repeat="note", note="日本 😀")

case("to the previous state, which is none", f"* Task‸\n{S}\n", to_state=True)
case("to a state from the settings that is no keyword", SEQ + f"* WAIT Task‸\n{S}\n", to_state="NOPE")
case("repeat_to_state in lower case", SEQ + f"* WAIT Task‸\n{S}\n:PROPERTIES:\n:repeat_to_state: NEXT\n:END:\n")
case("REPEAT_TO_STATE is nil", SEQ + f"* WAIT Task‸\n{S}\n{STATE % 'nil'}", to_state="NEXT")
case("REPEAT_TO_STATE without a value", SEQ + f"* WAIT Task‸\n{S}\n:PROPERTIES:\n:REPEAT_TO_STATE:\n:END:\n", to_state="NEXT")
case("only done keywords", f"#+TODO: | DONE\n* Task‸\n{S}\n")
case("types, from no state", f"#+TYP_TODO: Fred Sara | DONE\n* Task‸\n{S}\n")
case("done state of a second sequence, from no state", SEQ + f"#+TODO: BUG | FIXED\n* Task‸\n{S}\n", '"FIXED"', {"keyword": "FIXED"})
case("the way back is not logged by the file's markers", "#+TODO: TODO(!) | DONE\n" + f"* TODO Task‸\n{S}\n")
case("leaving marker of the done state", "#+TODO: TODO | DONE(/!)\n" + f"* TODO Task‸\n{S}\n", repeat="none")
case("note marker of the done state", "#+TODO: TODO | DONE(@)\n" + f"* TODO Task‸\n{S}\n", note="n")
case("by number", f"* TODO Task‸\n{S}\n", "2", {"index": 2})
case("by going left from no state", f"* Task‸\n{S}\n", "'left", "left")

json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
