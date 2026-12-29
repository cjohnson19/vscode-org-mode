import json, sys
inputs = ["", ".", " . ", "+0", "+1", "+2d", "+1w", "+1m", "+1y", "-3", "-1d", "-2w", "++1d", "++2w", "--1m", "--1y",
  "+2h", "-3h", "+", "-", "++", "--", "fri", "Fri", "FRI", "friday", "tue", "-tue", "+2tue", "-2tue", "++fri", "--fri", "sun",
  "sat", "mon", "wed", "thu", "+1d 9am", "+1w 14:30", "fri 9am", "fri 17:30", "17:30", "9am", "12am", "12pm", "9:30pm",
  "11am-1:15pm", "11am+2:15", "11:00+2", "8:00-9:30", "14:30-16:00", "22:30+2:45", "8h30", "8h", "h30", "12", "1", "31", "28", "5", "4",
  "feb 15", "15 feb", "Feb 15 2028", "sep 12 9", "22 sept 0:34", "sep 12", "12 sep 2029", "january 3", "dec 25", "jan 1",
  "jan 5", "jan 4", "jan 6", "2/15", "2/15/28", "2/15/2028", "12/25", "1/5", "1/4", "1/6", "5/30/7", "15.2.", "15.2.2028", "1.1.",
  "5. 1.", "3-2-5", "2027-1-9", "2027-01-09", "2028-02-29", "2027-02-29", "1-9", "12-25", "8-11", "1-5", "1-4", "w4", "w04",
  "2027-w04-5", "w4-3", "w4-0", "w1", "w53", "27-w10", "w4 fri", "w4 9am", "2040-01-01", "1960-05-05", "45", "75", "2029", "99",
  "100", "0", "feb", "mar", "jan", "dec", "dec 2027", "may 5 17:00", "tomorrow", "noon", "9am fri", "17:30 fri", "mon 8h15",
  "+1d 8h", "fri 11am-1pm", "2/29", "+1D", "+1W", "today", "+5 10:00", "10:00", "0:15", "24:00", "7pm", "7 pm", "12:45",
  "3pm-5", "2027-01-05 10:00", "05 Jan", "5 january 2028 3pm", "9", "+10", "-10", "+2m", "-1y", "+12m", "+3w mon", "sunday",
  "  +2d", "  fri", "2/3/4", "13/1", "1.13.", "31.12.", "12:5", "8:00am", "8am-10am", "9-17", "may", "5 may", "may 2028",
  "6 5", "17 30", "23", "30", "29 feb", "feb 29", "31 apr", "0:00", "12:00am", "12:30pm", "1pm+1", "++1h", "+1h 30", "-fri 9am"]
time_only = {"17:30", "9am", "12am", "12pm", "9:30pm", "11am-1:15pm", "11am+2:15", "11:00+2", "8:00-9:30", "14:30-16:00",
  "22:30+2:45", "8h30", "8h", "h30", "10:00", "0:15", "24:00", "7pm", "12:45", "3pm-5", "8:00am", "8am-10am", "0:00",
  "12:00am", "12:30pm", "1pm+1", "tomorrow", "noon", "today"}
dated = [text for text in inputs if text not in time_only]
sensitive = ["", ".", "+1", "+2d", "++1d", "++2w", "--1m", "++", "--", "fri", "++fri", "--fri", "-tue", "+2h", "++1h", "17:30",
  "9am", "8:00", "9:04", "9:05", "9:06", "10:00", "12", "1", "5", "4", "31", "feb 15", "jan 4", "jan 5", "jan 6", "dec 25", "2/15", "1/4",
  "1/5", "1/6", "12-25", "1-4", "15.2.", "1.1.", "feb", "jan", "dec", "may 2028", "w4", "w4 9am", "2027-01-09", "9am fri",
  "45", "2029", "+1d 9am", "11am-1:15pm", "mar 9", "mar 10", "mar 11", "9", "10", "11"]
runs = [
  ("2027-01-05 09:05", None, "t", inputs),
  ("2026-12-28 23:50", None, "t", dated),
  ("2028-02-28 12:00", None, "t", dated),
  ("2027-01-05 09:05", "2027-03-10 Wed 14:30", "t", sensitive),
  ("2027-01-05 09:05", None, "nil", sensitive),
  ("2027-01-05 09:05", "2027-03-10 Wed 14:30", "nil", sensitive),
  ("2027-01-05 09:05", None, "'time", sensitive),
]
pf_port = {"t": True, "nil": False, "'time": "time"}

def default_fields(default):
    y, m, d = map(int, default[:10].split("-"))
    hh, mm = map(int, default[-5:].split(":"))
    return {"year": y, "month": m, "day": d, "hour": hh, "minute": mm}

def case(time, default, pf, text):
    escaped = json.dumps(text + " ")
    dflt = f'(org-time-string-to-time "{default}")' if default else "nil"
    options = {"preferFuture": pf_port[pf], **({"default": default_fields(default)} if default else {})}
    return {
        "name": f"{time} | {default or 'now'} | {pf} | {text!r}",
        "command": "readDate",
        "args": [text, options],
        "form": (f'(format "%s|%s|%s" (org-read-date nil nil {escaped} nil {dflt})'
                 ' org-end-time-was-given org-read-date-analyze-futurep)'),
        "vars": {"org-time-was-given": "nil", "org-end-time-was-given": "nil", "org-read-date-prefer-future": pf},
        "time": time,
        "input": "",
    }

cases = [case(time, default, pf, text) for time, default, pf, texts in runs for text in texts]
sys.stdout.write("[\n" + ",\n".join(json.dumps(entry, ensure_ascii=False) for entry in cases) + "\n]\n")
