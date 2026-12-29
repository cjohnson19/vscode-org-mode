import json, sys

# Property reads change nothing in the buffer: the test compares the value Emacs returns.
def get(name, key, input, inherit=False):
    return {"name": name, "command": "get", "args": [key, inherit],
            "form": '(or (org-entry-get nil "%s" %s) "<nil>")' % (key, "t" if inherit else "nil"),
            "input": input}

def each(label, keys, input, inherit=False):
    return [get("%s: %s" % (label, key), key, input, inherit) for key in keys]

DOC = ("#+PROPERTY: GLOBAL from keyword\n#+PROPERTY: LIST_ALL a b \"c d\"\n#+FILETAGS: :ft:\n"
       "* TODO [#A] Parent title :p1:p2:\nSCHEDULED: <2027-01-06 Wed> DEADLINE: <2027-01-08 Fri>\n"
       ":PROPERTIES:\n:OWN: parent\n:SHARED: from parent\n:ACC: base\n:CATEGORY: cat\n:END:\n"
       "Some text <2027-02-01 Mon> and [2027-02-02 Tue].\n"
       "** DONE Child title :c:\nCLOSED: [2027-01-05 Tue 09:05]\n"
       ":PROPERTIES:\n:OWN: child\n:ACC+: more\n:ACC+: again\n:EMPTY:\n:NILLED: nil\n:END:\nchild body‸\n"
       "** Plain\nplain body\n")
PARENT = DOC.replace("child body‸", "child body").replace("Some text", "Some‸ text")
PLAIN = DOC.replace("child body‸", "child body").replace("plain body", "plain body‸")
TOP = ":PROPERTIES:\n:FILEPROP: top\n:ACC: file\n:END:\nintro‸\n* A\n:PROPERTIES:\n:ACC+: entry\n:END:\n"
TOP_ENTRY = TOP.replace("intro‸", "intro").replace("* A\n", "* A‸\n")

cases = [
    *each("child", ["OWN", "own", "SHARED", "ACC", "EMPTY", "NILLED", "MISSING", "GLOBAL", "LIST_ALL",
                    "ITEM", "TODO", "PRIORITY", "TAGS", "ALLTAGS", "CLOSED", "SCHEDULED", "DEADLINE", "CATEGORY"], DOC),
    *each("child inherits", ["OWN", "SHARED", "ACC", "MISSING", "GLOBAL", "NILLED"], DOC, True),
    *each("parent", ["ITEM", "TODO", "PRIORITY", "TAGS", "ALLTAGS", "SCHEDULED", "DEADLINE", "CLOSED",
                     "TIMESTAMP", "TIMESTAMP_IA", "ACC", "CATEGORY"], PARENT),
    *each("plain", ["TODO", "PRIORITY", "TAGS", "ALLTAGS", "CATEGORY", "OWN"], PLAIN),
    *each("plain inherits", ["OWN", "ACC", "GLOBAL"], PLAIN, True),
    get("file level: own", "FILEPROP", TOP),
    get("file level: inherited by entry", "FILEPROP", TOP_ENTRY, True),
    get("file level: accumulates", "ACC", TOP_ENTRY, True),
    get("file level: not inherited without asking", "FILEPROP", TOP_ENTRY),
]
json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
