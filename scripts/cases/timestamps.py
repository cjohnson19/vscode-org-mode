import json, sys

P = "‸"
NOW = "2027-01-05 09:05"
POPUP = {"org-read-date-popup-calendar": "nil"}
STUB_KEEP = "(lambda (_p &optional initial &rest _) (concat (or initial \"\") %s \" \"))"
STUB_SET = "(lambda (_p &rest _) (concat %s \" \"))"

COMMANDS = {
    "up": ("timestampUp", "(org-timestamp-up)"),
    "down": ("timestampDown", "(org-timestamp-down)"),
    "right": ("timestampUpDay", "(org-timestamp-up-day)"),
    "left": ("timestampDownDay", "(org-timestamp-down-day)"),
}

def case(name, command, form, text, pos, args=None, vars=None, config=None, time=None):
    return {
        "name": name, "command": command, "form": form, "input": text[:pos] + P + text[pos:],
        **({"args": args} if args is not None else {}),
        **({"vars": vars} if vars else {}),
        **({"config": config} if config else {}),
        **({"time": time} if time else {}),
    }

def shift(key, name, text, pos, **more):
    command, form = COMMANDS[key]
    return case(name, command, form, text, pos, **more)

full = [
    ("date", "x <2027-01-05 Tue> y"),
    ("inactive", "x [2027-01-05 Tue] y"),
    ("time", "x <2027-01-05 Tue 10:07> y"),
    ("time range", "x <2027-01-05 Tue 10:00-11:32> y"),
    ("repeater and warning", "x <2027-01-05 Tue 10:00 +1w -2d> y"),
    ("no day name", "x <2027-01-05> y"),
    ("time, no day name", "x <2027-01-05 23:58> y"),
]

# Each line is "x STAMP y": the cursor goes everywhere from just before the stamp to just after it.
def sweep(label, line, keys):
    return [shift(key, f"{key} {label} @{pos - 2}", line + "\n", pos) for pos in range(1, len(line)) for key in keys]

def fields(stamp):
    colon = stamp.find(":")
    return {"bracket": 0, "year": 2, "month": 6, "day": 9, "name": 13, "after": len(stamp),
            **({"hour": colon - 1, "minute": colon + 2} if colon != -1 else {})}

def keys_on(spot):
    return ["up", "down"] + (["right", "left"] if "day" in spot or "after" in spot else [])

sampled = [
    ("month end", "<2027-01-31 Sun>"),
    ("year end", "<2027-12-31 Fri 23:58>"),
    ("year start", "<2027-01-01 Fri 00:02>"),
    ("leap day", "<2028-02-29 Tue>"),
    ("march first", "<2027-03-01 Mon>"),
    ("leap march first", "<2028-03-01 Wed>"),
    ("wrong day name", "<2027-01-05 Xyz>"),
    ("long day name", "<2027-01-05 Tuesday 10:00>"),
    ("double plus repeater", "<2027-01-05 Tue ++2m>"),
    ("dot repeater", "<2027-01-05 Tue .+1d>"),
    ("habit repeater", "<2027-01-05 Tue .+2d/4d>"),
    ("warning only", "<2027-01-05 Tue -3d>"),
    ("double warning", "<2027-01-05 Tue +1y --2d>"),
    ("yearly", "<2027-01-05 Tue 09:00 +1y>"),
    ("range to midnight", "<2027-01-05 Tue 22:30-23:58>"),
    ("inactive time", "[2027-01-05 Tue 09:05]"),
    ("minute on step", "<2027-01-05 Tue 10:05>"),
    ("minute 58", "<2027-01-05 Tue 10:58>"),
    ("minute 02", "<2027-01-05 Tue 10:02>"),
]

tails = [
    ("repeater", "<2027-01-05 Tue +1w>"),
    ("repeater d", "<2027-01-05 Tue +1d>"),
    ("repeater y", "<2027-01-05 Tue +3y>"),
    ("warning", "<2027-01-05 Tue +1m -0d>"),
    ("range and repeater", "<2027-01-05 Tue 10:00-11:00 +2w -1w>"),
]
def tail_cases(label, stamp):
    start = stamp.index("Tue") + 3
    return [shift(key, f"{key} {label} tail @{pos - start}", stamp + "\n", pos)
            for pos in range(start, len(stamp) + 1) for key in ["up", "down"]]

COUNTED = "<2027-01-05 Tue 10:07-11:00>"
def counted(key, count, spot, pos):
    command, form = COMMANDS[key]
    return case(f"{key} by {count} on {spot}", command, f"(let ((current-prefix-arg {count})) {form[:-1]} {count}))",
                COUNTED + "\n", pos, args=[count])

def step_cases(step, minutes):
    stamp = f"<2027-01-05 Tue 23:{minutes}-23:{minutes}>"
    return [shift(key, f"{key} step {step} from :{minutes} @{pos}", stamp + "\n", pos,
                  vars={"org-timestamp-rounding-minutes": f"'(0 {step})"},
                  config={"timestampRoundingMinutes": [0, step]})
            for pos in [stamp.index(":") + 2, len(stamp) - 2] for key in ["up", "down"]]

contexts = [
    ("range first", "<2027-01-05 Tue>--<2027-01-07 Thu>\n", 3),
    ("range second", "<2027-01-05 Tue>--<2027-01-07 Thu>\n", 22),
    ("range between", "<2027-01-05 Tue>--<2027-01-07 Thu>\n", 17),
    ("range end of first", "<2027-01-05 Tue>--<2027-01-07 Thu>\n", 16),
    ("two stamps second", "<2027-01-05 Tue> <2027-01-07 Thu>\n", 20),
    ("planning", "* TODO Task\nSCHEDULED: <2027-01-05 Tue +1w>\n", 24),
    ("heading", "* Meet <2027-01-05 Tue 10:00>   :tag:\n", 10),
    ("property", "* A\n:PROPERTIES:\n:CREATED:  [2027-01-05 Tue 09:05]\n:END:\n", 36),
    ("end of buffer", "<2027-01-05 Tue>", 16),
    ("not at a stamp", "plain text\n", 3),
    ("unpadded is no stamp", "<2027-1-5 Tue>\n", 3),
    ("table", "| <2027-01-05 Tue> | a |\n", 5),
]

clocks = [
    ("clock", "CLOCK: [2027-01-05 Tue 09:05]--[2027-01-05 Tue 09:10] =>  0:05\n"),
    ("indented clock", "  CLOCK: [2027-01-05 Tue 09:05]--[2027-01-05 Tue 11:10] =>  2:05\n"),
    ("clock with stale total", "CLOCK: [2027-01-05 Tue 09:05]--[2027-01-06 Wed 19:10] => 99:99\n"),
    ("clock without total", "CLOCK: [2027-01-05 Tue 09:05]--[2027-01-05 Tue 09:10]\n"),
    ("clock with padded total", "CLOCK: [2027-01-05 Tue 09:05]--[2027-01-05 Tue 09:10] =>  00:05\n"),
    ("running clock", "CLOCK: [2027-01-05 Tue 09:05]\n"),
    ("clock, bad day names", "CLOCK: [2027-01-05 Mon 09:05]--[2027-01-05 Xy 09:10] =>  0:05\n"),
    ("clock, long first stamp", "CLOCK: [2027-01-05 09:05]--[2027-01-05 Tue 09:10] =>  0:05\n"),
    ("clock over a day", "CLOCK: [2027-01-05 Tue 23:50]--[2027-01-07 Thu 00:10] => 24:20\n"),
]
def stamp_spots(text, which, bracket):
    colon = text.index(":", bracket)
    return {f"{which} day": bracket + 9, f"{which} hour": colon - 1, f"{which} minute": colon + 2}

def clock_spots(text):
    first = text.index("[")
    if text.count("[") == 1:
        return stamp_spots(text, "first", first)
    second = text.index("[", first + 1)
    return {**stamp_spots(text, "first", first), **stamp_spots(text, "second", second),
            "second after": text.index("]", second) + 1}

toggles = [
    ("active", "x <2027-01-05 Tue 10:00 +1w> y\n", 5),
    ("inactive", "x [2027-01-05 Tue] y\n", 2),
    ("after", "x [2027-01-05 Tue] y\n", 18),
    ("first of range", "<2027-01-05 Tue>--<2027-01-07 Thu>\n", 3),
    ("none", "plain\n", 2),
]
normalize = [
    ("wrong name", "<2027-01-05 Fri>\n", 4),
    ("no name", "x [2027-01-05 9:05] y\n", 6),
    ("overflow", "<2027-02-31 Xx 25:61>\n", 4),
    ("clock", "CLOCK: [2027-01-05 09:05]--[2027-01-05 Tue 10:10]\n", 10),
]

def prompted(call, typed, keep=True):
    stub = (STUB_KEEP if keep else STUB_SET) % json.dumps(typed)
    return f"(cl-letf (((symbol-function 'read-string) {stub})) {call})"

CALLS = {
    "active": ("(org-timestamp nil)", {}),
    "inactive": ("(org-timestamp-inactive nil)", {"inactive": True}),
    "with time": ("(org-timestamp '(4))", {"withTime": True}),
    "inactive with time": ("(org-timestamp-inactive '(4))", {"inactive": True, "withTime": True}),
    "current": ("(org-timestamp '(16))", {"current": True}),
    "inactive current": ("(org-timestamp-inactive '(16))", {"inactive": True, "current": True}),
    "range": ("(let ((this-command 'org-timestamp) (last-command 'org-timestamp)) (org-timestamp nil))", {"range": True}),
    "inactive range": ("(let ((this-command 'org-timestamp-inactive) (last-command 'org-timestamp-inactive)) (org-timestamp-inactive nil))", {"inactive": True, "range": True}),
    "range with time": ("(let ((this-command 'org-timestamp) (last-command 'org-timestamp)) (org-timestamp '(4)))", {"range": True, "withTime": True}),
}

def insert(label, text, typed, kind="active", keep=True, vars=None, config=None):
    call, options = CALLS[kind]
    return case(f"insert {kind} {typed!r}{'' if keep else ' over the default'}: {label}", "insertTimestamp",
                prompted(call, typed, keep), text.replace(P, ""), text.index(P), args=[typed, options, keep],
                vars={**POPUP, **(vars or {})}, config=config, time=NOW)

at_stamp = [
    ("date", "x <2027-03-1‸0 Wed> y\n"),
    ("date, at the bracket", "x ‸<2027-03-10 Wed> y\n"),
    ("date, after it", "x <2027-03-10 Wed>‸ y\n"),
    ("inactive", "x [2027-03-10 W‸ed] y\n"),
    ("time", "x <2027-03-10 Wed 1‸4:30> y\n"),
    ("time range", "x <2027-03-10 Wed 14:30-16:00‸> y\n"),
    ("uneven time range", "x <2027-03-10 Wed 14:45-16:15‸> y\n"),
    ("repeater", "x <2027-03-10 Wed +1‸w> y\n"),
    ("time, repeater, warning", "<2027-03-10 Wed 14:30 ++1m -2d>‸\n"),
    ("habit repeater", "<2027-03-‸10 Wed .+2d/4d>\n"),
    ("first of a range", "<2027-03-1‸0 Wed>--<2027-03-12 Fri>\n"),
    ("second of a range", "<2027-03-10 Wed>--<2027-03-1‸2 Fri>\n"),
    ("between a range", "<2027-03-10 Wed>-‸-<2027-03-12 Fri>\n"),
    ("end of the first of a range", "<2027-03-10 Wed>‸--<2027-03-12 Fri>\n"),
    ("start of the second of a range", "<2027-03-10 Wed>--‸<2027-03-12 Fri>\n"),
    ("range with times", "<2027-03-10 Wed 10:00>--<2027-03-12 Fri 1‸2:00>\n"),
    ("planning line", "* A\nSCHEDULED: <2027-03-1‸0 Wed +1w>\n"),
]
def at_stamp_cases(label, text):
    return [
        *[insert(label, text, typed) for typed in ["", " ++1d", "+1d"]],
        insert(label, text, "fri 9am", keep=False),
        *[insert(label, text, "", kind) for kind in ["inactive", "with time", "current", "range"]],
    ]

def rounded(step, label, text, kind):
    return insert(f"creation rounding {step}{label}", text, "", kind,
                  vars={"org-timestamp-rounding-minutes": f"'({step} 5)"},
                  config={"timestampRoundingMinutes": [step, 5]})

cases = [
    *[entry for label, line in full for entry in sweep(label, line, ["up", "down"])],
    *[entry for label, line in full[:1] + full[2:5] for entry in sweep(label, line, ["right"])],
    *[shift(key, f"{key} {label} on {spot}", stamp + "\n", pos)
      for label, stamp in sampled for spot, pos in fields(stamp).items() for key in keys_on(spot)],
    *[entry for label, stamp in tails for entry in tail_cases(label, stamp)],
    *[counted(key, count, spot, pos) for count in [2, 61] for spot, pos in fields(COUNTED).items() for key in COMMANDS],
    *[entry for step in [1, 15, 30] for minutes in ["00", "07", "15", "44", "59"] for entry in step_cases(step, minutes)],
    *[shift(key, f"{key} {label}", text, pos) for label, text, pos in contexts for key in COMMANDS],
    *[shift(key, f"{key} {label} on {spot}", text, pos)
      for label, text in clocks for spot, pos in clock_spots(text).items() for key in keys_on(spot)],
    *[case(f"toggle {label}", "toggleTimestampType", "(org-toggle-timestamp-type)", text, pos) for label, text, pos in toggles],
    *[case(f"normalize {label}", "normalizeTimestamp", "(org-timestamp-change 0 'day)", text, pos) for label, text, pos in normalize],
    *[insert("in text", "x ‸ y\n", typed)
      for typed in ["", "+1d", "fri 10:00", "11am-1pm", "17:30", "2/15", "+2h", "w10", "8:00+1:30"]],
    *[insert("in text", "x ‸ y\n", typed, kind)
      for kind in ["inactive", "with time", "inactive with time", "current", "inactive current", "range"]
      for typed in ["", "+1d", "14:30"]],
    insert("empty buffer", "‸", ""),
    insert("end of buffer", "* H\ntext ‸", "+1w"),
    insert("heading", "* Meet ‸\n", "fri 9am"),
    *[entry for label, text in at_stamp for entry in at_stamp_cases(label, text)],
    *[insert("date, after it", "x <2027-03-10 Wed>‸ y\n", typed, kind)
      for kind in ["inactive range", "range with time"] for typed in ["+3d", " ++3d"]],
    *[rounded(step, label, text, kind)
      for step in [5, 15] for kind in ["with time", "current", "active"]
      for label, text in [("", "x ‸\n"), (" at a stamp", "x <2027-03-10 Wed 14:3‸3>\n")]],
    insert("past day without prefer-future", "x ‸\n", "3", vars={"org-read-date-prefer-future": "nil"},
           config={"readDatePreferFuture": False}),
    insert("past time with prefer-future time", "x ‸\n", "8:00", vars={"org-read-date-prefer-future": "'time"},
           config={"readDatePreferFuture": "time"}),
]
sys.stdout.write("[\n" + ",\n".join(json.dumps(entry, ensure_ascii=False) for entry in cases) + "\n]\n")
