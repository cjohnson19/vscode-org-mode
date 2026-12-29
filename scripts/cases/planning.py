import json, sys

NOW = "2027-01-05 09:05"
POPUP = {"org-read-date-popup-calendar": "nil"}
STUB_KEEP = "(lambda (_p &optional initial &rest _) (concat (or initial \"\") %s \" \"))"
STUB_SET = "(lambda (_p &rest _) (concat %s \" \"))"

# Emacs deletes the old entry around the cursor and so drops the cursor at the
# start of the planning line; the port leaves it in the date.
CURSOR_DIFFERS = "cursor on the planning line"
DIFFERS = {
    # `org-remove-timestamp-with-keyword' also eats the space before the entry
    # that follows, leaving "CLOSED: [...]SCHEDULED: <...>".
    "remove deadline: all three",
    # Org does nothing when the region holds no heading; the port then takes the
    # entry at the cursor, since a stray selection is common in an editor.
    "schedule '+1d' over the default: selection without a heading",
}

def case(name, command, form, text, args, vars=None, config=None):
    return {
        "name": name, "command": command, "form": form, "input": text, "time": NOW,
        "vars": {**POPUP, **(vars or {})},
        "args": args,
        **({"config": config} if config else {}),
        **({"cursor": False} if name.endswith(CURSOR_DIFFERS) else {}),
        **({"differs": True} if name in DIFFERS else {}),
    }

def prompted(call, typed, keep=True):
    stub = (STUB_KEEP if keep else STUB_SET) % json.dumps(typed)
    return f"(cl-letf (((symbol-function 'read-string) {stub})) {call})"

KINDS = {"schedule": ("(org-schedule nil)", "SCHEDULED"), "deadline": ("(org-deadline nil)", "DEADLINE")}

def plan(label, text, typed, kind="schedule", keep=True, **more):
    call, keyword = KINDS[kind]
    return case(f"{kind} {typed!r}{'' if keep else ' over the default'}: {label}", "setPlanningDate",
                prompted(call, typed, keep), text, [keyword, typed, keep], **more)

def remove(label, text, kind="schedule"):
    return case(f"remove {kind}: {label}", "removePlanningDate", f"(org-{kind} '(4))", text, [KINDS[kind][1]])

entries = [
    ("bare heading", "* TODO Task‸\nbody\n"),
    ("from the body", "* Task\nsome ‸body\n"),
    ("last line", "* Task‸"),
    ("heading then end", "* Task‸\n"),
    ("nested entry", "* A\n** B\ntext‸\n** C\n"),
    ("blank line after heading", "* Task‸\n\nbody\n"),
    ("property drawer", "* Task‸\n:PROPERTIES:\n:ID: 1\n:END:\n"),
    ("scheduled", "* Task\nSCHEDULED: <2027-03-10 Wed>\n‸body\n"),
    ("scheduled with time", "* Task‸\nSCHEDULED: <2027-03-10 Wed 14:30>\n"),
    ("scheduled with time range", "* Task‸\nSCHEDULED: <2027-03-10 Wed 14:30-16:00>\n"),
    ("scheduled with repeater", "* Task‸\nSCHEDULED: <2027-03-10 Wed +1w>\n"),
    ("scheduled with catch-up repeater", "* Task‸\nSCHEDULED: <2027-03-10 Wed 08:00 ++1m>\n"),
    ("scheduled with delay", "* Task‸\nSCHEDULED: <2027-03-10 Wed -2d>\n"),
    ("deadline", "* Task‸\nDEADLINE: <2027-03-12 Fri>\n"),
    ("deadline with repeater and warning", "* Task‸\nDEADLINE: <2027-03-12 Fri +1y -3d>\n"),
    ("deadline with habit repeater", "* Task‸\nDEADLINE: <2027-03-12 Fri .+2d/4d>\n"),
    ("deadline and scheduled", "* Task\nDEADLINE: <2027-03-12 Fri> SCHEDULED: <2027-03-10 Wed>\nbo‸dy\n"),
    ("scheduled and deadline", "* Task‸\nSCHEDULED: <2027-03-10 Wed> DEADLINE: <2027-03-12 Fri>\n"),
    ("closed", "* DONE Task‸\nCLOSED: [2027-01-04 Mon 10:00]\n"),
    ("closed and scheduled", "* DONE Task‸\nCLOSED: [2027-01-04 Mon 10:00] SCHEDULED: <2027-03-10 Wed>\n"),
    ("closed and deadline", "* DONE Task‸\nCLOSED: [2027-01-04 Mon 10:00] DEADLINE: <2027-03-12 Fri>\n"),
    ("all three", "* DONE Task‸\nCLOSED: [2027-01-04 Mon 10:00] DEADLINE: <2027-03-12 Fri> SCHEDULED: <2027-03-10 Wed>\n"),
    ("indented planning", "* Task‸\n  SCHEDULED: <2027-03-10 Wed>\n  body\n"),
    ("cursor on the planning line", "* Task\nSCHEDULED: <2027-03-1‸0 Wed>\n"),
    ("before the first heading", "intro‸\n* Task\n"),
    ("no heading", "just text‸\n"),
]
def entry_cases(label, text, kind):
    return [
        *[plan(label, text, typed, kind) for typed in ["", "+1d", " ++1d", "fri 10:00"]],
        plan(label, text, "2/15 11am-1pm", kind, keep=False),
        remove(label, text, kind),
    ]

# With headings selected Org prompts once per entry; the port asks once and
# uses the answer for all of them, so these answers replace the prompt's text.
regions = [
    ("two entries selected", "⁁* A\n* B\nSCHEDULED: <2027-03-10 Wed 14:30 +1w>\n‸* C\n"),
    ("selection ending inside a heading", "* A\n⁁** B\n** C‸ rest\n* D\n"),
    ("selection starting inside a heading", "* A‸ rest\n** B\nDEADLINE: <2027-03-12 Fri>\n** C\n⁁* D\n"),
    ("whole buffer selected", "⁁* DONE A\nCLOSED: [2027-01-04 Mon 10:00]\n* B\nbody\n** C\nDEADLINE: <2027-03-12 Fri -2d> SCHEDULED: <2027-03-10 Wed>\n‸"),
]
def region_cases(label, text, kind):
    return [
        *[plan(label, text, typed, kind, keep=False) for typed in ["+1d", "fri 10:00-11:30"]],
        remove(label, text, kind),
    ]

cases = [
    *[entry for label, text in entries for kind in KINDS for entry in entry_cases(label, text, kind)],
    plan("without prefer-future", "* Task‸\n", "3", vars={"org-read-date-prefer-future": "nil"},
         config={"readDatePreferFuture": False}),
    plan("with prefer-future", "* Task‸\n", "3"),
    plan("rounded current time is not written", "* Task‸\n", "", vars={"org-timestamp-rounding-minutes": "'(15 5)"},
         config={"timestampRoundingMinutes": [15, 5]}),
    *[entry for label, text in regions for kind in KINDS for entry in region_cases(label, text, kind)],
    plan("selection without a heading", "* A\nso⁁me bo‸dy\n* B\n", "+1d", keep=False),
]
sys.stdout.write("[\n" + ",\n".join(json.dumps(entry, ensure_ascii=False) for entry in cases) + "\n]\n")
