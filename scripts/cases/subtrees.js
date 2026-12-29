const lisp = (text) => JSON.stringify(text);
const g = (label, command, form, inputs, extra = {}) => ({ label, command, form, inputs, ...extra });

const entryInputs = [
  "‸* A\nbody\n* B\n",
  "* A\nbo‸dy\n* B\n",
  "* A\n** B‸\ntext\n*** C\n** D\n* E\n",
  "* A\n** B\n** D‸\n\n\n* E\n",
  "* A\n* B‸",
  "* A\n\n- item‸\n\n* B\n",
  "* A\n** B\n‸",
  "* A\nbody\n‸* B\n** C\n",
  "\n\n* A‸\n\n",
  "text‸\n* A\n",
  "‸\n",
];
// With no subtree to take Emacs moves point to the start of the text, so it starts there.
const takeInputs = entryInputs.map((input) =>
  input.replace(/^text‸/, "‸text"));
const countInputs = [
  "* P\n** A‸\n** B\nbody\n** C\n* Q\n",
  "* A‸\n** A1\n* B\n\n* C\n",
  "* P\n*** A‸\n** B\n** C\n",
  "* P\n** A‸\n*** A1\n** B",
];
const marking = (up) => `(progn (org-mark-subtree ${up}) (number-to-string (1- (mark))))`;
const taking = (count, cut) => `(progn (org-copy-subtree ${count}${cut ? " 'cut" : ""}) org-subtree-clip)`;

const pastePlaces = [
  "‸",
  "‸* A\n* B\n",
  "* A‸\nbody\n* B\n",
  "* A\nbo‸dy\n* B\n",
  "* A\nbody\n‸* B\n",
  "* A\nbody\n‸\n* B\n",
  "* A\nbody‸",
  "* A\nbody\n‸",
  "* A\n** B\ntext‸\n* C\n",
  "* A\ntext‸\n*** B\n* C\n",
  "* A\n** B\n*** C\n‸\n** D\n",
  "intro‸\n** A\n",
  "no headings‸\n",
  "* A\n***‸\n* B\n",
  "* A\n*** ‸\nbody\n* B\n",
  "* A\n*‸**\n* B\n",
  "* A\n‸*** \n* B\n",
  "* A\n** B\n**** ‸",
  "* A\n\n\n** B‸\n\n\n* C\n",
  "** A\n‸** B\n*** C\n",
];
const levelPlaces = [
  "* A\n** B‸\nbody\n*** C\n* D\n",
  "‸** B\nbody\n* D\n",
  "* A\nbo‸dy\n\n* D\n",
  "* A\n** B\n** ‸\n* D\n",
  "text‸\n* A\n",
  "* A\n** B\n‸",
];
const TREES = {
  plain: "* X\n",
  "no newline": "* X",
  nested: "*** X :tag:\ntext\n**** Y                                                               :t2:\n*** Z\n",
  "leading blanks": "\n\n** X\nbody\n",
  "trailing blanks": "* X\nbody\n\n\n",
};
const REFUSED = {
  text: "just text\n",
  "higher level later": "** X\n* Y\n",
  empty: "",
  "text first": "text\n* X\n",
};
const pasting = (level, text) => `(org-paste-subtree ${level} ${lisp(text)})`;

module.exports = [
  g("mark", "mark", marking("nil"), entryInputs),
  g("mark one up", "mark", marking(1), entryInputs, { args: [1] }),
  g("mark five up", "mark", marking(5), ["* A\n** B\n*** C‸\n* D\n"], { args: [5] }),
  g("copy", "copy", taking(1), takeInputs),
  g("cut", "cut", taking(1, true), takeInputs),
  ...[2, 3, 9].flatMap((count) => [
    g(`copy ${count}`, "copy", taking(count), countInputs, { args: [count] }),
    g(`cut ${count}`, "cut", taking(count, true), countInputs, { args: [count] }),
  ]),
  ...Object.entries(TREES).map(([label, text]) =>
    g(`paste ${label}`, "paste", pasting("nil", text), pastePlaces, { args: [text] })),
  // Before the first heading Emacs pastes at level 0 and stops halfway.
  ...[
    ["C-u", "'(4)", "sibling"],
    ["C-u C-u", "'(16)", "child"],
    ["3", 3, 3],
    ["1", 1, 1],
  ].map(([label, level, place]) =>
    g(`paste with ${label}`, "paste", pasting(level, TREES.nested),
      levelPlaces.map((input) =>
        (label === "C-u" && input.startsWith("text") ? { input, differs: true } : input)),
      { args: [TREES.nested, place] })),
  ...Object.entries(REFUSED).map(([label, text]) =>
    g(`paste refuses ${label}`, "paste", pasting("nil", text), ["* A‸\n"], { args: [text] })),
];
