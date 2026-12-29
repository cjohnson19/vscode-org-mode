import json, sys

USE_ID = {"never": "nil", "useExisting": "(quote use-existing)"}

def form(use_id, mode=None):
    return ('(progn (require (quote ol)) (require (quote org-id)) %s(setq buffer-file-name "/tmp/oracle/%s") '
            '(unwind-protect (let ((org-id-link-to-org-use-id %s)) (org-store-link nil)) '
            '(set-buffer-modified-p nil) (setq buffer-file-name nil)))'
            % ("(%s) " % mode if mode else "", "code.js" if mode else "notes.org", USE_ID[use_id]))

cases = []
def case(name, input, use_id="never", mode=None, **extra):
    cases.append({"name": name, "command": "store", "input": input, "useId": use_id, "org": mode is None,
                  "vars": {"org-element-use-cache": "t"}, "form": form(use_id, mode), **extra})

case("on a heading", "* Top\n** He‸ading\nbody\n")
case("in the body of an entry", "* Top\n** Heading\nbo‸dy\n")
case("keyword, priority, tags and cookies are left out", "* TODO [#A] Buy   milk [1/2] [50%] :shop:home:\n‸body\n")
case("a commented heading", "* COMMENT Hidden‸ notes\n")
case("a heading with a link in it", "* See [[https://example.com][the site]] ‸now\n")
case("a heading with brackets", "* Draft [v2] and a\\‸\n")
case("a heading with a custom id", "* Heading\n:PROPERTIES:\n:CUSTOM_ID: here\n:END:\nbo‸dy\n")
case("a line before the first heading", "#+TITLE: Notes\nsome   intro ‸text\n* Heading\n")
case("a blank line before the first heading", "‸\nintro\n* Heading\n")
case("a comment line before the first heading", "# remember ‸this\n* Heading\n")
case("a parenthesized line before the first heading", "  (an aside) ‸\n* Heading\n")
case("on a target", "* Heading\nsome <<my tar‸get>> here\n")
case("next to a target is not on it", "* Heading\nsome <<my target>> he‸re\n")
case("on the name of an element", "* Heading\n#+NAME: sa‸les\n| a | b |\n")
case("in a table with a name", "* Heading\n#+NAME: sales\n| a‸ | b |\n")
case("in a source block with a name", "* Heading\n#+NAME: setup\n#+BEGIN_SRC sh\necho‸ hi\n#+END_SRC\n")
case("in a paragraph with a name", "* Heading\n#+NAME: intro\nsome ‸text\n")
case("a named element before the first heading", "#+NAME: intro\nsome ‸text\n* Heading\n")
case("a region", "* Heading\nsome ⁁chosen   words‸ here\n")
case("a region over lines", "* Heading\n⁁one\ntwo‸\n")
case("a region with search syntax", "* Heading\n⁁* (starred)‸\n")
case("an id is used when the entry has one", "* Top\n** Heading\n:PROPERTIES:\n:ID: abc-123\n:END:\nbo‸dy\n", use_id="useExisting")
case("an id is ignored unless asked for", "* Heading\n:PROPERTIES:\n:ID: abc-123\n:END:\nbo‸dy\n")
case("a parent's id does not count", "* Top\n:PROPERTIES:\n:ID: abc-123\n:END:\n** Child\nbo‸dy\n", use_id="useExisting")
case("no id on the entry", "* Heading\nbo‸dy\n", use_id="useExisting")
case("an id with a named element", "* Heading\n:PROPERTIES:\n:ID: abc-123\n:END:\n#+NAME: setup\n#+BEGIN_SRC sh\necho‸ hi\n#+END_SRC\n", use_id="useExisting")
case("an id with a region", "* Heading\n:PROPERTIES:\n:ID: abc-123\n:END:\nsome ⁁chosen words‸ here\n", use_id="useExisting")
case("an id with a custom id", "* Heading\n:PROPERTIES:\n:ID: abc-123\n:CUSTOM_ID: here\n:END:\nbo‸dy\n", use_id="useExisting")
case("an id on a heading with a keyword and tags", "* TODO [#B] Heading [1/2] :tag:\n:PROPERTIES:\n:ID: abc-123\n:END:\n‸\n", use_id="useExisting")
case("the id of the file", ":PROPERTIES:\n:ID: file-id\n:END:\n#+TITLE: My notes\nin‸tro\n* Heading\n", use_id="useExisting")
case("the id of a file without a title", ":PROPERTIES:\n:ID: file-id\n:END:\n‸\n* Heading\n", use_id="useExisting")
case("a file that is not Org", "function f() {\n    return   ‸1;\n}\n", mode="fundamental-mode")
case("a blank line in a file that is not Org", "function f() {\n‸\n}\n", mode="fundamental-mode")
case("a region in a file that is not Org", "function ⁁f()‸ {\n}\n", mode="fundamental-mode")
json.dump(cases, sys.stdout, ensure_ascii=False, indent=2)
