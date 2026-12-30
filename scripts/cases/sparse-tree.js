const TIME = "2024-03-15 10:00";
const lisp = (text) => JSON.stringify(text);

/**
 * Runs `form` in a buffer with its drawers folded, as Org opens a file, and
 * reports what is left on screen: the lines that show, counted from 0, then
 * the highlighted ranges as offsets.
 */
const seen = (form) => `(progn
  (org-cycle-hide-drawers 'all)
  ${form}
  (let ((lines (mapcar
                (lambda (line)
                  (save-excursion
                    (goto-char (point-min))
                    (forward-line line)
                    (unless (or (and (not (bobp)) (org-invisible-p (1- (point))))
                                (and (not (eolp)) (org-invisible-p)))
                      line)))
                (number-sequence 0 (cl-count ?\\n (buffer-string)))))
        (ranges (sort (mapcar (lambda (o) (list (1- (overlay-start o)) (1- (overlay-end o))))
                              org-occur-highlights)
                      (lambda (a b) (< (car a) (car b))))))
    (format "%S %S" (delq nil lines) ranges)))`;

const g = (label, command, form, args, inputs, extra = {}) => ({
  label,
  command,
  form: seen(form),
  args,
  inputs,
  time: TIME,
  ...extra,
});

const outline = `intro
:NOTE:
top
:END:
* A
a body
** A1
a1 body
*** A1a
needle deep
*** A1b
** A2
a2 body
** A3 needle
a3 body
*** A3a
x
* B
b body

** B1
* C
**** C4
needle c
*** C3
** C2
*** C2a
`;
const drawers = `* A
:PROPERTIES:
:P: needle
:Q: other
:END:
body
:NOTE:
needle
:END:
** B
:NOTE:
x
:END:
#+begin_example
needle
#+end_example
* C
`;
const archived = `* A
needle
** B :ARCHIVE:
needle
*** B1
* C :x:ARCHIVE:
** C1 needle
* D ARCHIVE: needle
** E
`;
const loose = "** Low\nneedle\n* A\n** B\nneedle\n\n";
const flat = "needle\n\nother\n";
const above = "needle\n* A\nbody\n** B\nb\n* C :ARCHIVE:\nc\n** D\n\n* E\n";
const tasks = `* TODO a
body
** DONE b
** todo c
*** TODO
*** TODO [#A] d :x:
* TODOS e
* WAIT f
** B
TODO g
* COMMENT TODO h
`;
const dates = `* TODO a
DEADLINE: <2024-03-20 Wed>
* DONE b
DEADLINE: <2024-03-20 Wed>
* c
SCHEDULED: <2024-03-01 Fri> DEADLINE: <2024-04-20 Sat>
text DEADLINE: <2024-03-16 Sat>
** d
SCHEDULED: <2024-03-15 Fri 12:00>
* e
DEADLINE: <2024-03-29 Fri +1w -3d>
* f
DEADLINE: <2024-03-30 Sat>
deadline: <2024-03-18 Mon>
* g
CLOSED: [2024-03-02 Sat] SCHEDULED: <2024-03-02 Sat>
`;
const tagged = `#+FILETAGS: :all:
* A :work:
:PROPERTIES:
:P: 1
:my-key: v x
:END:
** TODO B :urgent:
** C
*** DONE D
* E :home:ARCHIVE:
** TODO F
* G
`;

const occur = (pattern, inputs, extra = {}) =>
  g(`occur ${pattern}`, "occur", `(org-occur ${lisp(extra.lisp ?? pattern)})`, [pattern], inputs, extra);

const DETAILS = ["minimal", "local", "ancestors", "ancestors-full", "lineage", "tree", "canonical"];
const detailed = (detail) => ({
  vars: { "org-fold-show-context-detail": `'${detail}` },
  config: { showContextDetail: detail },
});
const relabel = (detail, group) => ({ ...group, label: `${detail}: ${group.label}` });

const match = (text, todoOnly = false) =>
  g(`match ${text}${todoOnly ? " todo" : ""}`, "match",
    `(org-match-sparse-tree ${todoOnly ? "t" : "nil"} ${lisp(text)})`, [text, todoOnly], [tagged]);

const dated = (label, form, args) => g(label, args[0], form, args.slice(1), [dates]);

const motion = (label, count) => ({
  label,
  command: "move",
  form: `(progn (save-excursion (org-occur "needle")) (org-occur-next-match ${count}))`,
  args: ["needle", count],
  inputs: [
    "‸* A needle\nneedleneedle x needle\n",
    "* A ‸needle\nneedleneedle x needle\n",
    "* A nee‸dle\nneedleneedle x needle\n",
    "* A needle\nneedleneedle ‸x needle\n",
    "* A needle\nneedleneedle x needle\n‸",
    "* A\n‸",
  ],
});

module.exports = [
  occur("needle", [outline, drawers, archived, loose, flat, "* A\n", ""]),
  occur("NEEDLE", [flat, loose]),
  occur("^\\*+ a", [outline]),
  occur("a[12]", [outline]),
  occur("b1", [outline]),
  occur("needle\\n\\*", [outline]),
  occur("absent", [outline, drawers]),
  occur("top|b body", [outline], { lisp: "top\\|b body" }),
  occur("other", [drawers]),
  ...DETAILS.flatMap((detail) => [
    relabel(detail, occur("needle", [outline, drawers, loose, above], detailed(detail))),
    relabel(detail, occur("intro", [outline], detailed(detail))),
    relabel(detail, occur("c2a", [outline], detailed(detail))),
    relabel(detail, occur("a2 body", [outline], detailed(detail))),
  ]),
  g("todo", "todo", "(org-show-todo-tree nil)", [], [tasks, outline]),
  g("todo own keywords", "todo", "(org-show-todo-tree nil)", [], [`#+TODO: WAIT NEXT | OK\n${tasks}`]),
  g("todo KWD", "todoKeyword", '(cl-letf (((symbol-function \'completing-read) (lambda (&rest _) "DONE"))) (org-show-todo-tree \'(4)))', ["DONE"], [tasks]),
  g("todo KWD|KWD", "todoKeyword", '(cl-letf (((symbol-function \'completing-read) (lambda (&rest _) "DONE|TODO"))) (org-show-todo-tree \'(4)))', ["DONE|TODO"], [tasks]),
  match("work"),
  match("work", true),
  match("all-work"),
  match("P=\"1\""),
  match("TODO=\"DONE\""),
  match("LEVEL=2/!"),
  match("home"),
  match("nothing"),
  g("property", "property", "(cl-letf (((symbol-function 'read-char-exclusive) (lambda (&rest _) ?p)) ((symbol-function 'completing-read) (let ((answers '(\"my-key\" \"v x\"))) (lambda (&rest _) (pop answers))))) (org-sparse-tree))", ["my-key", "v x"], [tagged]),
  dated("deadlines", "(org-check-deadlines nil)", ["deadlines"]),
  dated("deadlines 5", "(org-check-deadlines 5)", ["deadlines", 5]),
  dated("before", "(org-check-before-date \"2024-03-15\")", ["before", "2024-03-15"]),
  dated("before a time", "(org-check-before-date \"2024-03-15 13:00\")", ["before", "2024-03-15 13:00"]),
  dated("after", "(org-check-after-date \"2024-03-15\")", ["after", "2024-03-15"]),
  dated("range", "(org-check-dates-range \"2024-03-02\" \"2024-03-20\")", ["range", "2024-03-02", "2024-03-20"]),
  motion("next match", 1),
  motion("second next match", 2),
  motion("previous match", -1),
];
