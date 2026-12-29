import json, sys
cases = []
def case(name, input, form, args, **extra):
    c = {"name": name, "command": "priority", "form": form, "input": input, "args": args}
    c.update(extra)
    cases.append(c)

def fresh(fn): return "(let ((this-command '%s) (last-command 'other)) (%s))" % (fn, fn)
def repeat(fn): return "(let ((this-command '%s) (last-command '%s)) (%s))" % (fn, fn, fn)
UP, DOWN = "org-priority-up", "org-priority-down"
R = {"repeated": True}

case("set: on a plain heading", "* Tit‸le\n", "(org-priority ?A)", [{"value": "A"}])
case("set: after the keyword", "* TODO Tit‸le\n", "(org-priority ?B)", [{"value": "B"}])
case("set: replaces the cookie", "* TODO [#A] Tit‸le\n", "(org-priority ?C)", [{"value": "C"}])
case("set: lower case", "* Tit‸le\n", "(org-priority ?a)", [{"value": "a"}])
case("set: out of range", "* Tit‸le\n", "(org-priority ?D)", [{"value": "D"}])
case("set: from the body", "* Title\nbody‸\n", "(org-priority ?A)", [{"value": "A"}])
case("set: nested entry", "* A\n** B\ntext‸\n** C\n", "(org-priority ?A)", [{"value": "A"}])
case("set: before the first heading", "intro‸\n* A\n", "(org-priority ?A)", [{"value": "A"}])
case("set: realigns tags", "* TODO Title‸                                                           :a:b:\n", "(org-priority ?A)", [{"value": "A"}])
case("set: cursor at title start", "* ‸Title\n", "(org-priority ?A)", [{"value": "A"}])
case("set: cursor at line start", "‸* Title\n", "(org-priority ?A)", [{"value": "A"}])
case("set: cursor after keyword", "* TODO‸ Title\n", "(org-priority ?A)", [{"value": "A"}])
case("set: cursor before title after keyword", "* TODO ‸Title\n", "(org-priority ?A)", [{"value": "A"}])
case("set: empty title", "* ‸\n", "(org-priority ?A)", [{"value": "A"}], differs=True)
case("set: keyword and empty title", "* TODO‸\n", "(org-priority ?A)", [{"value": "A"}], cursor=False)
case("set: no trailing newline", "* Tit‸le", "(org-priority ?A)", [{"value": "A"}])
case("set: commented heading", "* COMMENT Tit‸le\n", "(org-priority ?A)", [{"value": "A"}])

case("remove: cookie", "* TODO [#A] Tit‸le\n", "(org-priority 'remove)", ["remove"])
case("remove: cookie without keyword", "* [#A] Tit‸le\n", "(org-priority 'remove)", ["remove"])
case("remove: no cookie", "* Tit‸le\n", "(org-priority 'remove)", ["remove"])
case("remove: realigns tags", "* [#A] Title‸                                                           :a:b:\n", "(org-priority 'remove)", ["remove"])

case("up: from none starts at the default", "* Tit‸le\n", fresh(UP), ["up"])
case("up: B to A", "* [#B] Tit‸le\n", fresh(UP), ["up"])
case("up: C to B", "* TODO [#C] Tit‸le\n", fresh(UP), ["up"])
case("up: past the highest removes", "* [#A] Tit‸le\n", fresh(UP), ["up"])
case("up: repeated from none wraps to lowest", "* Tit‸le\n", repeat(UP), ["up", R])
case("up: from the body", "* [#B] Title\nbody‸\n", fresh(UP), ["up"])
case("down: from none starts at the default", "* Tit‸le\n", fresh(DOWN), ["down"])
case("down: B to C", "* [#B] Tit‸le\n", fresh(DOWN), ["down"])
case("down: past the lowest removes", "* [#C] Tit‸le\n", fresh(DOWN), ["down"])
case("down: repeated from none wraps to highest", "* Tit‸le\n", repeat(DOWN), ["down", R])

P = "#+PRIORITIES: A E C\n"
case("file range: set E", P + "* Tit‸le\n", "(org-priority ?E)", [{"value": "E"}])
case("file range: default is C", P + "* Tit‸le\n", fresh(UP), ["up"])
case("file range: down to E then off", P + "* [#E] Tit‸le\n", fresh(DOWN), ["down"])
case("file range: out of range", P + "* Tit‸le\n", "(org-priority ?F)", [{"value": "F"}])
N = "#+PRIORITIES: 1 5 3\n"
case("numbers: default", N + "* Tit‸le\n", fresh(UP), ["up"])
case("numbers: up", N + "* [#3] Tit‸le\n", fresh(UP), ["up"])
case("numbers: set", N + "* Tit‸le\n", "(org-priority 4)", [{"value": "4"}])
case("numbers: past the highest removes", N + "* [#1] Tit‸le\n", fresh(UP), ["up"])
CONF = {"vars": {"org-priority-highest": "?A", "org-priority-lowest": "?D", "org-priority-default": "?C"},
        "config": {"priorityHighest": "A", "priorityLowest": "D", "priorityDefault": "C"}}
case("configured: default", "* Tit‸le\n", fresh(DOWN), ["down"], **CONF)
case("configured: lowest", "* [#C] Tit‸le\n", fresh(DOWN), ["down"], **CONF)

json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
