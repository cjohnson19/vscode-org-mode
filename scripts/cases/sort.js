const TIME = "2024-03-15 10:00";
const g = (label, form, args, inputs, extra = {}) => ({
  label: `${label}: ${form}`,
  command: extra.command ?? "entries",
  form,
  args,
  inputs,
  time: TIME,
  ...extra,
});
const quoted = (text) => JSON.stringify(text);
const options = (key, extra = {}) => [{ key, ...extra }];
const REVERSE = { reverse: true };

const entries = (key, inputs, { property, withCase, ...extra } = {}) =>
  [key, key.toUpperCase()].map((type) =>
    g(
      `entries ${type}`,
      `(org-sort-entries ${withCase ? "t" : "nil"} ?${type} nil nil ${property ? quoted(property) : "nil"})`,
      options(key, {
        ...(type === key ? {} : REVERSE),
        ...(property ? { property } : {}),
        ...(withCase ? { withCase } : {}),
      }),
      inputs,
      extra,
    ));

const list = (key, inputs, { withCase, ...extra } = {}) =>
  [key, key.toUpperCase()].map((type) =>
    g(
      `list ${type}`,
      `(progn (require 'org-timer) (org-sort-list ${withCase ? "t" : "nil"} ?${type}))`,
      options(key, { ...(type === key ? {} : REVERSE), ...(withCase ? { withCase } : {}) }),
      inputs,
      { command: "list", ...extra },
    ));

// Where there is nothing to sort Emacs moves point before it says so, which
// is why it starts out there.
const refused = [
  "* P\n\n‸** b\n\ntext\n\n** a\n\n\n* Q\n",
  "* P\n** b\n‸** a\n",
  "‸* P\ntext\n* a\n",
  "text\n‸",
  "* P\n‸** b\n** a\n* Q⁁\n",
  "* P\n‸*** b\n** a\n*** 0⁁\n",
];
const scopes = [
  ...refused,
  "‸intro\n* b\ntext b\n** z\n** y\n* a\n* C\n",
  "‸\n* b\n* a",
  "* P‸\n** b\n** a\n*** z\n*** y\n* O\n** d\n** c\n",
  "* P\nbo‸dy\n\n** b\n** a",
  "* P\n** b‸\n*** y\n*** x\n\n\n* Q\n",
  "‸",
  "⁁* c\n** z\n** y\n* b\n* a‸\n* 0\n",
  "* c\n⁁text\n* b\nmore\n* a\nin‸side\n** last\n* 0\n",
  "* P\n⁁** b\n** a‸\n* Q\n** c\n",
  "* P\n⁁*** b\n* a‸\n",
  "* a\nte⁁xt‸",
];
const titles = [
  "‸\n* b\n* A\n* B\n* a\n",
  "* P‸\n** TODO [#A] zeta\n** DONE alpha :tag:\n** COMMENT mid\n** Beta\n",
  "‸\n* *zz*\n* /yy/ a\n* =xx=\n* ~ww~ b\n* [[https://a.org][vv]]\n* [[https://uu.org]]\n* _tt_\n* +ss+\n* https://q.org\n* plain\n",
  "‸\n* é\n* f\n* e\n* Z\n* _b\n* 10\n* 9\n* a b\n* ab\n* -x\n* a-c\n",
  "‸\n* \n* b\n*  a\n** \n* TODO\n",
  "‸\n* *a /b/* c\n* a \\alpha b\n* [[x][*k*]] z\n",
];
const dated = [
  "‸\n* late <2024-05-01 Wed>\n* early\n<2024-01-01 Mon 10:00>\n* none\n* inactive [2024-02-01 Thu]\n* both [2020-01-01 Wed] <2024-04-01 Mon>\n* same day <2024-01-01 Mon 09:59>\n",
  "‸\n* a\nSCHEDULED: <2024-05-01 Wed> DEADLINE: <2024-01-02 Tue>\n* b\nDEADLINE: <2024-06-01 Sat>\n* c\nSCHEDULED: <2024-02-01 Thu +1w>\n* d\n* e\ntext SCHEDULED: <2023-01-01 Sun>\n",
  "‸\n* a\n[2024-02-02 Fri]\n* b\n  [2024-01-02 Tue 11:00]\n* c\ntext [2020-01-01 Wed]\n* d\n** sub\n[2019-01-01 Tue]\n* e\n:LOGBOOK:\n[2024-01-01 Mon]\n:END:\n",
  "‸\n* a <2024-01-10 Wed>--<2024-01-12 Fri>\n* b <2024-01-11 Thu>\n* c <%%(diary-float t 4 2)>\n* d <2024-03-15 Fri 10:00>\n* e\n* f <2024-03-15 Fri 10:01>\n",
];
const priorities = [
  "‸\n* [#C] c\n* none\n* TODO [#A] a\n* late [#A] cookie\n* [#B] b\n",
  "‸#+PRIORITIES: 1 9 5\n* [#9] c\n* none\n* [#1] a\n",
];
const todos = [
  "‸\n* DONE a\n* TODO b\n* c\n* TODO d\n",
  "‸#+TODO: ONE TWO | THREE FOUR\n#+TODO: FIVE | SIX\n* FOUR\n* SIX a\n* TWO a\n* FIVE a\n* none\n* THREE a\n* ONE a\n",
];
const properties = [
  "‸\n* a\n:PROPERTIES:\n:P: 10\n:END:\n* b\n:PROPERTIES:\n:P: 9\n:END:\n* c\n* d\n:PROPERTIES:\n:P: Z\n:END:\n* e\n:PROPERTIES:\n:p: a\n:END:\n",
];
const clocks = [
  "‸\n* a\nCLOCK: [2024-01-01 Mon 10:00]--[2024-01-01 Mon 11:00] =>  1:00\n* b\nCLOCK: [2024-01-01 Mon 10:00]--[2024-01-01 Mon 10:30] =>  0:30\n** c\nCLOCK: => 2:15\n* d\n* e\n:LOGBOOK:\nCLOCK: [2024-01-02 Tue 09:00]--[2024-01-02 Tue 09:45] =>  0:45\n:END:\n",
];
const lists = [
  "- b‸\n- a\n- C\n",
  "- b\n- a‸\n- C\n",
  "text\n- b\n\n  more b\n\n- a‸\n  - z\n  - y\n\n- c\n\nafter\n",
  "- b\n  - z‸\n  - y\n    body\n- a\n",
  "1. b‸\n2. a\n3. c\n",
  "3) b‸\n4) [@7] a\n5) c\n",
  "- [X] b‸\n- [ ] a\n- [-] c\n- d\n",
  "- 10 ten‸\n- 9 nine\n- x\n- -3\n- 1.5 z\n- 1e1 e\n- .5\n",
  "- b <2024-05-01 Wed>‸\n- a [2024-01-01 Mon]\n- c\n- d [2020-01-01 Wed] <2024-04-01 Mon>\n",
  "- 1:00:05 :: b‸\n- 0:59:00 :: a\n- 0:59:00 :: c\n",
  "- tag b :: x‸\n- a :: y\n",
  "- *b*‸\n- [[x][a]]\n- ~0~\n",
  "  + b‸\n    text\n  + a\n",
  "#+begin_quote\n- b‸\n- a\n#+end_quote\n",
  "- b‸\n- a\n\n\n- z\n",
];
// Org repairs only the items it sorted, so the list around them keeps its
// checkboxes, numbers and bullets.
const sublists = [
  "- [ ] parent\n  - [X] b‸\n  - [X] a\n",
  "- [X] parent\n  - [ ] b‸\n  - [X] a\n",
  "1. x\n3. y\n   - b‸\n   - a\n",
  "-\n  - b‸\n  - a\n",
  "1. p\n   3. b‸\n   2. a\n5. q\n",
  "- p\n  - b‸\n    - [X] y\n    - [ ] x\n  - a\n- [X] q\n",
];
// Emacs stops with an error on an item that has nothing after its bullet.
const bareItem = ["- b‸\n-\n- a"].map((input) => ({ input, differs: true }));
const checklist = ["- [X]b‸\n- [ ] a\n- [-] c\n- d\n-  [ ] e\n- [X] f\n", ...lists.slice(6, 7)];

module.exports = [
  ...entries("a", [...scopes, ...titles]),
  ...entries("a", titles, { withCase: true }),
  ...entries("n", ["‸\n* 10 a\n* 9 b\n* x\n* -2\n* 1.5\n* *3* b\n* 1e2\n* +4\n* .5\n* 007\n"]),
  ...["t", "s", "d", "c"].flatMap((key) => entries(key, dated)),
  ...entries("p", priorities),
  ...entries("p", ["‸\n* [#C] c\n* none\n* [#A] a\n"], {
    vars: { "org-priority-default": "?D", "org-priority-lowest": "?E" },
    config: { priorityDefault: "D", priorityLowest: "E" },
  }),
  ...entries("o", todos),
  ...entries("r", properties, { property: "P" }),
  ...entries("k", clocks),
  ...["a", "n", "t", "x"].flatMap((key) => list(key, [...lists, ...bareItem])),
  ...list("a", sublists),
  ...list("a", lists.slice(0, 2), { withCase: true }),
  ...list("x", checklist.slice(0, 1)),
];
