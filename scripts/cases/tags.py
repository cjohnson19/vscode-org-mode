import json, sys
cases = []
def tag(name, input, tags, form=None, **extra):
    lisp = "'(" + " ".join('"%s"' % t for t in tags) + ")" if tags else "nil"
    c = {"name": name, "command": "setTags", "args": [tags],
         "form": form or "(save-excursion (org-back-to-heading) (org-set-tags %s))" % lisp,
         "input": input}
    c.update(extra)
    cases.append(c)

tag("set: on a plain heading", "* Tit‸le\n", ["a", "b"])
tag("set: from the body", "* Title\nbody‸\n", ["a"])
tag("set: nested entry", "* A\n** B\ntext‸\n** C\n", ["x"])
tag("set: replaces tags", "* TODO [#A] Title                                                       :a:b:\n‸body\n", ["c"])
tag("set: removes tags", "* Title‸                                                                :a:b:\n", [])
tag("set: cursor at end of line", "* Title‸\n", ["a"])
tag("set: cursor in tags", "* Title                                                                :a‸:b:\n", ["a", "b", "c"], cursor=False)
tag("set: long title pushes tags out", "* A very long title that runs all the way out to the column where tags go and past‸\n", ["tag"])
tag("set: no trailing newline", "* Tit‸le", ["a"])
tag("set: before the first heading", "intro‸\n* A\n", ["a"],
    form="(save-excursion (org-back-to-heading) (org-set-tags '(\"a\")))")
tag("set: special characters", "* Tit‸le\n", ["@home", "a_b", "x#1", "50%"])
tag("set: empty title", "* ‸\n", ["a"], cursor=False)
tag("set: commented heading", "* COMMENT Tit‸le\n", ["a"])
tag("region: every heading", "⁁* A\n** B :old:\ntext\n‸* C\n", ["x"],
    form="(org-map-entries (lambda () (org-set-tags '(\"x\"))) nil 'region)")
tag("configured column", "* Tit‸le\n", ["a"], vars={"org-tags-column": "-40"}, config={"tagsColumn": -40})
tag("positive column", "* Tit‸le\n", ["a"], vars={"org-tags-column": "30"}, config={"tagsColumn": 30})
tag("zero column", "* Tit‸le\n", ["a", "b"], vars={"org-tags-column": "0"}, config={"tagsColumn": 0})
json.dump(cases, sys.stdout, ensure_ascii=False, indent=1)
