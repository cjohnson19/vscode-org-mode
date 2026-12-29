import json, sys
cases = []

T = "2027-01-05 09:05"

# What the settings of the port are called in Org.
OPTIONS = {
    "done": ("org-log-done", "logDone"),
    "repeat": ("org-log-repeat", "logRepeat"),
    "drawer": ("org-log-into-drawer", "logIntoDrawer"),
    "reversed": ("org-log-states-order-reversed", "logStatesOrderReversed"),
    "reschedule": ("org-log-reschedule", "logReschedule"),
    "redeadline": ("org-log-redeadline", "logRedeadline"),
    "clock_out": ("org-log-note-clock-out", "logNoteClockOut"),
    "clock_state": ("org-clock-in-switch-to-state", "clockInSwitchToState"),
    "clock_out_state": ("org-clock-out-switch-to-state", "clockOutSwitchToState"),
    "zero": ("org-clock-out-remove-zero-time-clocks", "clockOutRemoveZeroTimeClocks"),
}

# Picks up the clock of the first open CLOCK line, as clock.py does.
RESUME = ("(save-excursion (goto-char (point-min))"
          " (re-search-forward \"^[ \\t]*CLOCK: \\\\[[^]]*\\\\][ \\t]*$\")"
          " (let ((org-clock-in-resume t) (org-clock-in-switch-to-state nil)) (org-clock-in)))")

def lisp(value):
    if value is True: return "t"
    if value is False: return "nil"
    return {"time": "'time", "note": "'note", "none": "nil"}.get(value, json.dumps(value))

# Batch Emacs has no command loop, so what `org-add-log-setup' leaves for
# `post-command-hook' is run here. A note is typed into the note buffer and
# stored; the value of the form is what the buffer starts out with. Without a
# note the buffer is closed as C-c C-k does. Org writes over the empty last line
# of the text, and Emacs ends it with a newline again when it saves the file,
# which is the text recorded here.
def logged(call, note):
    store = (f"(goto-char (point-max)) (insert {json.dumps(note, ensure_ascii=False)}) (org-store-log-note)" if note is not None
             else "(let ((org-note-abort t)) (org-store-log-note))")
    return ("(let ((buffer (current-buffer)) (newline (eq (char-before (point-max)) ?\\n)) (org-use-fast-todo-selection nil) value) (setq org-log-setup nil org-log-post-message nil)"
            f" {call}"
            " (when org-log-setup (org-add-log-note) (when (get-buffer \"*Org Note*\") (with-current-buffer \"*Org Note*\""
            f" (setq value (buffer-string)) {store})))"
            " (set-buffer buffer)"
            " (when newline (save-excursion (goto-char (point-max)) (unless (bolp) (insert \"\\n\"))))"
            " value)")

def case(name, input, command, call, args, note=None, **options):
    extra = {key: options.pop(key) for key in ["cursor", "differs"] if key in options}
    vars = options.pop("vars", {})
    config = options.pop("config", {})
    c = {"name": name, "command": command, "form": logged(call, note), "input": input, "time": T,
         "args": [note, *args]}
    vars = {**vars, **{OPTIONS[key][0]: lisp(value) for key, value in options.items()}}
    config = {**config, **{OPTIONS[key][1]: value for key, value in options.items()}}
    if vars: c["vars"] = vars
    if config: c["config"] = config
    c.update(extra)
    cases.append(c)

def todo(name, input, state=None, note=None, **options):
    call = "(org-todo)" if state is None else f"(org-todo {json.dumps(state)})"
    case("todo: " + name, input, "todo", call, ["cycle" if state is None else {"keyword": state}], note, **options)

def action(name, input, lisp_arg, arg, note=None, **options):
    case("todo: " + name, input, "todo", f"(org-todo {lisp_arg})", [arg], note, **options)

def forced(name, input, note, **options):
    case("forced: " + name, input, "todo", "(org-todo '(4))", ["cycle", {"note": True}], note, **options)

def add(name, input, note, **options):
    case("note: " + name, input, "addNote", "(org-add-note)", [], note, **options)

ENTER = "#+TODO: TODO WAIT(w!) | DONE(d!)\n"
LEAVE = "#+TODO: TODO(/!) WAIT(w/!) | DONE(d) DROPPED(/!)\n"
BOTH = "#+TODO: TODO(t) WAIT(w@/!) | DONE(d@) DROPPED(c!)\n"

todo("time on entering", ENTER + "* TODO Task‸\nbody\n", "WAIT")
todo("time on entering a done state", ENTER + "* TODO Task‸\nbody\n", "DONE")
todo("nothing on entering a state without a marker", ENTER + "* WAIT Task‸\nbody\n", "TODO")
todo("time on leaving", LEAVE + "* WAIT Task‸\nbody\n", "TODO")
todo("time on leaving for a done state", LEAVE + "* WAIT Task‸\nbody\n", "DONE")
todo("time on leaving a done state", LEAVE + "* DROPPED Task‸\nbody\n", "TODO")
todo("leaving for a state with only a leaving marker", LEAVE + "* DONE Task‸\nbody\n", "WAIT")
todo("leaving for no state", LEAVE + "* WAIT Task‸\nbody\n", "")
todo("entering from no state", ENTER + "* Task‸\nbody\n", "WAIT")
todo("same state", ENTER + "* WAIT Task‸\nbody\n", "WAIT")
todo("note on entering", BOTH + "* TODO Task‸\nbody\n", "WAIT", "waiting for Fred")
todo("note abandoned", BOTH + "* TODO Task‸\nbody\n", "WAIT")
todo("note left empty", BOTH + "* TODO Task‸\nbody\n", "WAIT", "")
todo("note of blanks", BOTH + "* TODO Task‸\nbody\n", "WAIT", "  \n\n ")
todo("note over several lines", BOTH + "* TODO Task‸\nbody\n", "WAIT", "first\nsecond line\n\n  indented\nlast\n\n")
todo("note that starts blank and indented", BOTH + "* TODO Task‸\nbody\n", "WAIT", "\n\n   text\nmore")
todo("note with comment lines", BOTH + "* TODO Task‸\nbody\n", "WAIT", "# one\n# two\ntext\n# three\n")
todo("note with a percent sign", BOTH + "* TODO Task‸\nbody\n", "WAIT", "100%s done \\1")
todo("time on leaving a state with a note marker", BOTH + "* WAIT Task‸\nbody\n", "TODO")
todo("entering wins over leaving", BOTH + "* WAIT Task‸\nbody\n", "DROPPED")
todo("note on entering a done state", BOTH + "* TODO Task‸\nbody\n", "DONE", "done it")
todo("cycle", ENTER + "* TODO Task‸\nbody\n")
action("right", ENTER + "* TODO Task‸\nbody\n", "'right", "right")
action("left", ENTER + "* Task‸\nbody\n", "'left", "left")
action("next set", "#+TODO: TODO | DONE\n#+TODO: BUG(!) | FIXED(!)\n* TODO Task‸\n", "'nextset", "nextset", done="time")
action("next set keeps closed", "#+TODO: TODO | DONE\n#+TODO: BUG(!) | FIXED(!)\n* DONE Task‸\nCLOSED: [2026-12-01 Tue 08:00]\n", "'nextset", "nextset", done="time")
todo("no space for long states", "#+TODO: TODO SOMETHING_LONG(!) | DONE\n* TODO Task‸\n", "SOMETHING_LONG")
todo("keyword listed twice", "#+TODO: TODO(!) | DONE\n#+TODO: TODO(/!) | DONE(!)\n* Task‸\n", "TODO")
todo("marker that is none", "#+TODO: TODO WAIT(w@!) | DONE\n* TODO Task‸\n", "WAIT")
todo("configured keywords", "* TODO Task‸\n", "WAIT",
     vars={"org-todo-keywords": "'((sequence \"TODO\" \"WAIT(w!)\" \"|\" \"DONE\"))"},
     config={"todoKeywords": ["TODO", "WAIT(w!)", "|", "DONE"]})

SHAPES = [
    ("heading only", "* TODO Task‸\n"),
    ("last line", "* TODO Task‸"),
    ("before a heading", "* TODO Task‸\n* Next\n"),
    ("before a child", "* TODO Task‸\n** Child\n"),
    ("cursor on the next heading's start", "* TODO Task\n‸* Next\n"),
    ("body", "* TODO Task\n‸body\n"),
    ("body on the last line", "* TODO Task\nbo‸dy"),
    ("blank line then body", "* TODO Task‸\n\nbody\n"),
    ("blank lines at the end", "* TODO Task‸\n\n\n"),
    ("blank line then heading", "* TODO Task‸\n\n* Next\n"),
    ("blank with spaces then heading", "* TODO Task‸\n   \n* Next\n"),
    ("planning and properties", "* TODO Task‸\nSCHEDULED: <2027-01-05 Tue>\n:PROPERTIES:\n:K: v\n:END:\nbody\n"),
    ("planning on the last line", "* TODO Task‸\nSCHEDULED: <2027-01-05 Tue>"),
    ("indented planning", "* TODO Task‸\n  SCHEDULED: <2027-01-05 Tue>\n  body\n"),
    ("indented body", "* TODO Task‸\n  body\n"),
    ("list body", "* TODO Task‸\n- one\n- two\n"),
    ("indented list body", "* TODO Task‸\n  - one\n  - two\n"),
    ("state notes", "* TODO Task‸\n- State \"WAIT\"       from \"TODO\"       [2027-01-04 Mon 10:00] \\\\\n  why\n- State \"TODO\"       from              [2027-01-03 Sun 10:00]\nbody\n"),
    ("state notes on the last line", "* TODO Task‸\n- State \"WAIT\"       from \"TODO\"       [2027-01-04 Mon 10:00]"),
    ("indented state notes", "* TODO Task‸\n  - State \"WAIT\"       from \"TODO\"       [2027-01-04 Mon 10:00]\n  body\n"),
    ("drawer with notes", "* TODO Task‸\n:LOGBOOK:\n- State \"WAIT\"       from \"TODO\"       [2027-01-04 Mon 10:00]\n:END:\nbody\n"),
    ("indented drawer with notes", "* TODO Task‸\n  :LOGBOOK:\n  - State \"WAIT\"       from \"TODO\"       [2027-01-04 Mon 10:00]\n  :END:\n"),
    ("drawer with a clock", "* TODO Task‸\n:LOGBOOK:\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00\n:END:\nbody\n"),
    ("empty drawer", "* TODO Task‸\n:LOGBOOK:\n:END:\n"),
    ("drawer with a blank line", "* TODO Task‸\n:LOGBOOK:\n\n:END:\n"),
    ("nested entry", "* Parent\n** TODO Task\nte‸xt\n** Next\n"),
]
for label, text in SHAPES:
    for place, options in [("under heading", {}), ("under heading, oldest first", {"reversed": False}),
                           ("drawer", {"drawer": True}), ("drawer, oldest first", {"drawer": True, "reversed": False})]:
        todo(f"{place}: {label}", ENTER + text, "WAIT", **options)
        add(f"{place}: {label}", text, "a note\nof two lines", **options)

todo("named drawer", ENTER + "* TODO Task‸\n", "WAIT", drawer="NOTES")
todo("drawer from a property", ENTER + "* TODO Task‸\n:PROPERTIES:\n:LOG_INTO_DRAWER: MINE\n:END:\n", "WAIT")
todo("drawer from an inherited property", ENTER + "* P\n:PROPERTIES:\n:LOG_INTO_DRAWER: t\n:END:\n** TODO Task‸\n", "WAIT")
todo("drawer from #+STARTUP", "#+STARTUP: logdrawer\n" + ENTER + "* TODO Task‸\n", "WAIT")

todo("closed and a done note", "* TODO Task‸\nbody\n", note="all good\nreally", done="note")
todo("closed and an empty done note", "* TODO Task‸\nbody\n", note="", done="note")
todo("closed and no note", "* TODO Task‸\nbody\n", done="note")
todo("closed and a done note in a drawer", "* TODO Task‸\nbody\n", note="fine", done="note", drawer=True)
todo("done note from #+STARTUP", "#+STARTUP: lognotedone\n* TODO Task‸\n", note="fine")
todo("state marker wins over the done note", ENTER + "* TODO Task‸\n", "DONE", done="note")
todo("done note of a state without a marker", LEAVE + "* TODO Task‸\n", "DROPPED", "x", done="note")
todo("done to done gives no done note", "#+TODO: TODO | DONE DROPPED\n* DONE Task‸\n", "DROPPED", done="note")
todo("closed and a state line", ENTER + "* TODO Task‸\nSCHEDULED: <2027-01-06 Wed>\nbody\n", "DONE", done="time")
todo("closed removed by a file that logs states", ENTER + "* DONE Task‸\nCLOSED: [2026-12-01 Tue 08:00]\n", "TODO")
todo("parent's cookie", ENTER + "* Parent [0/1]\n** TODO Task‸\n", "DONE")
todo("tags", ENTER + "* TODO Task‸ :a:\n", "WAIT")

forced("plain keywords", "* TODO Task‸\nbody\n", "because")
forced("abandoned", "* TODO Task‸\nbody\n", None)
forced("from no state", "* Task‸\nbody\n", "because")
forced("to no state", "* DONE Task‸\nCLOSED: [2026-12-01 Tue 08:00]\nbody\n", "because")
forced("over a time marker", ENTER + "* WAIT Task‸\n", "because")
forced("with closed", "* TODO Task‸\n", "because", done="time")

LOCAL = ":PROPERTIES:\n:LOGGING: %s\n:END:\n"
todo("LOGGING turns the file's markers off", ENTER + "* TODO Task‸\n" + LOCAL % "nil", "WAIT")
todo("LOGGING with a marker", "* TODO Task‸\n" + LOCAL % "DONE(!)")
todo("LOGGING with a marker and key", "* TODO Task‸\n" + LOCAL % "TODO(t!) DONE(d@/!)", note="local")
todo("LOGGING with a leaving marker", "* TODO Task‸\n" + LOCAL % "TODO(/!)")
todo("LOGGING with an unknown keyword", "* TODO Task‸\n" + LOCAL % "NOPE(!)")
todo("LOGGING inherited", ENTER + "* P\n" + LOCAL % "logdone" + "** TODO Task‸\n", "DONE")
todo("LOGGING logdone", "* TODO Task‸\n" + LOCAL % "logdone")
todo("LOGGING lognotedone", "* TODO Task‸\n" + LOCAL % "lognotedone", note="local")
todo("LOGGING nologdone", "* TODO Task‸\n" + LOCAL % "nologdone", done="time")
todo("LOGGING without logdone", "* TODO Task‸\n" + LOCAL % "DONE(!)", done="time")
todo("LOGGING keeps closed when it logs nothing", "* DONE Task‸\nCLOSED: [2026-12-01 Tue 08:00]\n" + LOCAL % "nil", "TODO", done="time")
todo("LOGGING from #+PROPERTY", "#+PROPERTY: LOGGING DONE(!)\n* TODO Task‸\n")

todo("region logs once", ENTER + "⁁* TODO A\n* TODO B\nbody\n* TODO C\n‸* D\n", "WAIT")
todo("region with one note", BOTH + "⁁* TODO A\n* TODO B\nbody\n‸* D\n", "WAIT", "why")
todo("region where the last does not log", LEAVE + "⁁* WAIT A\n* DONE B\nbody\n‸* D\n", "TODO")

add("empty", "* Task‸\n", "")
add("abandoned", "* Task‸\n", None)
add("from the body", "* Task\nbody\nmore‸\n", "text")
add("with a link and markup", "* Task‸\n", "see [[https://orgmode.org][Org]] *now*")

def clock_in(name, input, note=None, running=False, **options):
    case("clock in: " + name, input, "clockInRunning" if running else "clockIn",
         f"{RESUME} (org-clock-in)" if running else "(org-clock-in)", [], note, **options)

def clock_out(name, input, note=None, **options):
    case("clock out: " + name, input, "clockOut", f"{RESUME} (org-clock-out)", [], note, **options)

for place, options in [("drawer", {"drawer": True}), ("under heading", {}), ("oldest first", {"drawer": True, "reversed": False})]:
    clock_in(f"state logged, {place}", ENTER + "* TODO Task‸\nbody\n", clock_state="WAIT", **options)
    clock_in(f"state note, {place}", BOTH + "* TODO Task‸\nbody\n", "why", clock_state="WAIT", **options)
RUNNING = "* TODO [#A] Task‸ :a:\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 08:00]\n:END:\nbody\n"
clock_out("state logged", ENTER + RUNNING, clock_out_state="WAIT", drawer=True)
clock_out("state logged under heading", ENTER + RUNNING, clock_out_state="WAIT")
clock_out("note", RUNNING, "did some\nwork", clock_out=True)
clock_out("note abandoned", RUNNING, clock_out=True)
clock_out("note empty", RUNNING, "", clock_out=True)
clock_out("note from #+STARTUP", "#+STARTUP: lognoteclock-out\n" + RUNNING, "work")
clock_out("note over the state line", ENTER + RUNNING, "work", clock_out=True, clock_out_state="WAIT", drawer=True)
clock_out("note with an earlier one", RUNNING.replace(":END:", "- old\nCLOCK: [2027-01-04 Mon 08:00]--[2027-01-04 Mon 09:00] =>  1:00\n:END:"), "work", clock_out=True)
clock_out("note indented", "* Task‸\n  :LOGBOOK:\n  CLOCK: [2027-01-05 Tue 08:00]\n  :END:\n", "work\nmore", clock_out=True)
clock_out("note on the last line", "* Task‸\nCLOCK: [2027-01-05 Tue 08:00]", "work", clock_out=True)
clock_out("no note on a removed line", "* Task‸\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:05]\nCLOCK: [2027-01-04 Mon 08:00]--[2027-01-04 Mon 09:00] =>  1:00\n:END:\n", "work", clock_out=True, zero=True)
clock_in("note on the clock it stops", RUNNING.replace("‸", "") + "* Other‸\n", "work", running=True, clock_out=True)

# The prompt is answered with a date alone, as if its text were cleared first.
PLANS = {"SCHEDULED": ("schedule", "reschedule"), "DEADLINE": ("deadline", "redeadline")}

def dated(name, input, kind, typed, note=None, **options):
    function = PLANS[kind][0]
    stub = f"(lambda (_p &rest _) {json.dumps(typed + ' ')})"
    case(f"{function}: {name}", input, "setPlanningDate",
         f"(cl-letf (((symbol-function 'read-string) {stub})) (org-{function} nil))", [kind, typed], note,
         vars={"org-read-date-popup-calendar": "nil"}, **options)

def undated(name, input, kind, note=None, **options):
    function = PLANS[kind][0]
    case(f"no {function}: {name}", input, "removePlanningDate", f"(org-{function} '(4))", [kind], note, **options)

for kind, (_, option) in PLANS.items():
    text = f"* TODO Task‸\n{kind}: <2027-03-10 Wed>\nbody\n"
    timed = text.replace("Wed>", "Wed 14:30-16:00 +1w -2d>")
    for how in ["time", "note"]:
        dated(f"{how}", text, kind, "2027-04-01", "why", **{option: how})
        dated(f"{how}, abandoned", text, kind, "2027-04-01", **{option: how})
        dated(f"{how}, times and cookies", timed, kind, "2027-04-01 10:00", "why", **{option: how})
        undated(f"{how}", text, kind, "why\nnot", **{option: how})
        undated(f"{how}, abandoned", text, kind, **{option: how})
        undated(f"{how}, times and cookies", timed, kind, "why", **{option: how})
    dated("off", text, kind, "2027-04-01")
    dated("the first date", "* Task‸\nbody\n", kind, "2027-04-01", **{option: "time"})
    dated("the same date", text, kind, "2027-03-10", **{option: "time"})
    dated("the same date with a repeater", text.replace("Wed", "Wed +1w"), kind, "2027-03-10", **{option: "time"})
    dated("in a drawer", text, kind, "2027-04-01", drawer=True, **{option: "time"})
    dated("a named drawer", text.replace("body", ":PROPERTIES:\n:LOG_INTO_DRAWER: NOTES\n:END:\nbody"), kind, "2027-04-01", **{option: "time"})
    dated("below an older line", text.replace("body", "- old\n"), kind, "2027-04-01", reversed=False, **{option: "time"})
    dated("a LOGGING property has no say", text.replace("body", ":PROPERTIES:\n:LOGGING: nil\n:END:"), kind, "2027-04-01", **{option: "time"})
    dated("#+STARTUP turns it on", f"#+STARTUP: log{option}\n" + text, kind, "2027-04-01")
    dated("#+STARTUP asks", f"#+STARTUP: lognote{option}\n" + text, kind, "2027-04-01", "why")
    dated("#+STARTUP turns it off", f"#+STARTUP: nolog{option}\n" + text, kind, "2027-04-01", **{option: "time"})
    dated("a closed task", text.replace("TODO Task‸\n", "DONE Task‸\nCLOSED: [2027-01-04 Mon 10:00] "), kind, "2027-04-01", **{option: "time"})
    dated("both dates", text.replace(f"{kind}:", "DEADLINE: <2027-03-12 Fri> SCHEDULED:" if kind == "SCHEDULED" else "SCHEDULED: <2027-03-12 Fri> DEADLINE:"), kind, "2027-04-01", **{option: "time"})
    dated("the other kind", text, kind, "2027-04-01", **{"redeadline" if option == "reschedule" else "reschedule": "time"})
    dated("nested", "* A\n" + text.replace("* TODO", "** TODO") + "** B\n", kind, "2027-04-01", **{option: "time"})
    dated("indented", text.replace(kind, f"  {kind}"), kind, "2027-04-01", drawer=True, **{option: "time"})
    dated("the last line", text.replace("\nbody\n", ""), kind, "2027-04-01", **{option: "time"})
    undated("nothing to remove", "* Task‸\nbody\n", kind, **{option: "time"})
    region = f"⁁* A\n{kind}: <2027-03-10 Wed>\n* B\n{kind}: <2027-03-11 Thu>\n* C\n‸* D\n"
    dated("region", region, kind, "2027-04-01", **{option: "time"})
    undated("region", region, kind, **{option: "time"})

json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
