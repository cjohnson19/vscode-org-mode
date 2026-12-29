const g = (label, form, args, inputs, extra = {}) => ({ label, command: "insertDrawer", form, args, inputs, ...extra });
const named = (name) => `(org-insert-drawer nil ${JSON.stringify(name)})`;

const places = [
  "‸",
  "‸\n",
  "‸\ntext\n",
  "text‸",
  "te‸xt\n",
  "a\n‸b\n",
  "* A\n‸",
  "* A‸\nbody\n",
  "- item‸\n  more\n",
  "  in‸dented\n",
];
const regions = [
  "⁁a\nb‸\nc\n",
  "a\nb⁁b\nc‸c\nd\n",
  "⁁a\nb\n‸c\n",
  "* A\n⁁a\n\nb\n‸* B\n",
  "* A\n⁁a\n\nb\n\n\n‸",
  "⁁\n\na\n\n‸b\n",
  "⁁a‸",
  "‸a\nb⁁\n",
  "⁁  a\n  b‸\n",
  "⁁  a\n    b\n  c‸\n",
  "x\n⁁  a\n    b\n  c‸\n",
  "    x\n⁁  a\n    b\n  c‸\n",
  "- item\n⁁  a\n  b‸\n",
  "- item\n⁁  a\n  b‸\n- c\n",
  "- item\n\n⁁  a\n\n  b‸\n",
  "⁁- a\n- b‸\n",
  "⁁- a\n  text‸\n- b\n",
  "- a\n⁁  - b\n  - c‸\n",
  "⁁| a | b |\n| c | d |‸\n",
  "⁁#+begin_src sh\n  ls\n#+end_src‸\n",
  "⁁#+begin_example\n  a\n#+end_example‸\nafter\n",
  "⁁  #+begin_src sh\n    ls\n  #+end_src‸\n",
  "⁁a‸ b\n",
  "* A\n⁁SCHEDULED: <2024-01-01 Mon>\ntext‸\n",
  "* A\n:PROPERTIES:\n:P: 1\n:END:\n⁁text‸\n",
  "  #+begin_quote\n⁁a\nb‸\n  #+end_quote\n",
  "  #+begin_quote\n    x\n\n⁁a\nb‸\n  #+end_quote\n",
  "    - x\n    - y\n⁁a‸\n",
  "[fn:1] x\n\n\n⁁a‸\n",
  "[fn:1] x\n⁁a‸\n",
  "  p\n\n[fn:1] x\n\n\n⁁a‸\n",
  "  | a |\n⁁a‸\nb\n",
  "* A\n  SCHEDULED: <2024-01-01 Mon>\n⁁text‸\n",
  "⁁\ta\n\tb‸\n",
];
const refused = ["‸a\n* B⁁\n", "a\n‸* B⁁\n", "x\n‸a\n\n* B\nc⁁\n"];

// A drawer cannot hold another, so Org reads the last line as text at the
// margin. The port lines it up with the opening line all the same.
const nested = [
  { input: "    x\n\n⁁a\n:LOGBOOK:\nl\n:END:\nb‸\n", differs: true },
];

// Emacs indents the opening line with TAB while the region is still active.
// With point at the start of the region, or the mark inside its first line,
// that indents the selected lines too, and can take them out of the item
// they were in. The port leaves them as they are.
const reindented = [
  "‸  a\n  b⁁\n",
  "  x\n‸a\nb⁁\n",
  "  x\na⁁a\nb‸\n",
  "- item\n‸  a\n  b⁁\n",
].map((input) => ({ input, differs: true }));

module.exports = [
  g("at the cursor", named("NOTE"), ["NOTE"], places),
  g("around", named("NOTE"), ["NOTE"], [...regions, ...nested, ...reindented]),
  g("around with a headline", named("NOTE"), ["NOTE"], refused),
  g("bad name", named("A B"), ["A B"], ["a‸\n", "⁁a‸\n"]),
  g("empty name", named(""), [""], ["a‸\n"]),
  g("odd name", named("my-drawer_2"), ["my-drawer_2"], ["a‸\n"]),
];
