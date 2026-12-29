const TIME = "2024-03-15 10:00";
const both = (key, inputs, { withCase, ...extra } = {}) =>
  [key, key.toUpperCase()].map((type) => ({
    label: `${type}${withCase ? " with case" : ""}`,
    command: "sort",
    form: `(org-table-sort-lines ${withCase ? "t" : "nil"} ?${type})`,
    args: [{ key, ...(type === key ? {} : { reverse: true }), ...(withCase ? { withCase } : {}) }],
    inputs,
    time: TIME,
    ...extra,
  }));

const table = (values) => values.map((value) => `| ${value} | x |\n`).join("");
const at = (values) => table(values).replace("| ", "| ‸");

const scopes = [
  "| n | v |\n|---+---|\n| c‸ | 1 |\n| a | 2 |\n| b | 3 |\n|---+---|\n| z | 4 |\n| y | 5 |\n",
  "| n | v |\n|---+---|\n| c | 3 |\n| a | 1‸ |\n| b | 2 |\n",
  "| b‸ |\n| a |\n|---|\n| d |\n| c |\n",
  "|---|\n| b |\n| ‸a |\n",
  "text\n| b | 2 |\n| a‸ | 1 |\ntext\n",
  "  | b | 2 |\n  | a | ‸1 |\n",
  "‸| b | 2 |\n| a | 1 |\n",
  "  ‸| b | 2 |\n  | a | 1 |\n",
  "| b | 2 |‸\n| a | 1 |\n",
  "| b | 2 |\n|--‸-+---|\n| a | 1 |\n",
  "| d | 1 |\n‸| c | 4 |\n| b | 3⁁ |\n| a | 2 |\n",
  "| d | 1 |\n‸| c | 4 |\n| b | 3 |\n⁁| a | 2 |\n| 0 | 0 |\n",
  "‸| c | 1 |\n|---+---|\n| b | 2 |\n| a⁁ | 3 |\n",
  "| b‸ | 1 |\n| a | 2 |",
  "| b |\n| a‸ |",
  "| b‸ | 2 |\n| a |\n|  | 1 |\n",
  "| b |  ‸ |\n| a | 1 |\n",
  "| b | 1 |\n| a | 2‸",
  "| b‸   | 1 |\n|a|2|\n#+TBLFM: $2=1\n",
  "| ! | n |\n| # | b‸ |\n| # | a |\n",
  "- x\n  | b‸ |\n  | a |\n",
  "| b‸b |\n| aaaa |\n",
  "| é‸ |\n| f |\n| e |\n",
];

// Org goes to the start of the region before it looks at the region again.
// With the mark there it finds none and sorts the whole part of the table;
// with point there in the middle of a line it sorts from that column on and
// tears the line apart.
const regions = [
  "| a | 1 |\n| ⁁c | 2 |\n| b | 3 |\n| d‸ | 4 |\n| 0 | 5 |\n",
  "| d | 1 |\n| a | ‸4 |\n| b | 9⁁ |\n| a | 2 |\n",
].map((input) => ({ input, differs: true }));

const words = ["b", "a", "", "*bold*", "[[x][link]]", "=c=", "10", "9", "a", "~z", "é"];
const cased = ["b", "A", "a", "B"];
// Org asks for an order that ignores case, but Emacs compares strings without
// regard to that where the system has no collation, as here.
const caseIgnored = [{ input: at(cased), differs: true }];
const numbers = ["10", "9", "-3", "2.5", "x", "", "1e2", " 7a", "0.5", "$4", "1,000"];
const times = [
  "<2024-01-02 Tue>", "[2023-01-02 Mon 10:00]", "<2024-01-02 Tue 09:00>", "10:30", "9:05",
  "1:00:30", "x 2:15 y", "text", "", "1d", "2h 30min", "1h", "90min", "3d 1:00", "1.5h", "1w", "0:59", "7",
  "at <2022-05-05 Thu> then", "2h30min", "1m", "1y", "5 min", "10:3",
];

module.exports = [
  ...both("a", [...scopes, at(words), ...caseIgnored]),
  ...both("a", regions).slice(1),
  ...both("a", [at([...words, ...cased])], { withCase: true }),
  ...both("n", [at(numbers), "| b | 10‸ |\n| a | 9 |\n"]),
  ...both("t", [at(times)]),
  {
    label: "sort dispatch",
    command: "dispatch",
    form: "(cl-letf (((symbol-function 'read-char-exclusive) (lambda (&rest _) ?a))) (org-sort nil))",
    inputs: ["| b‸ |\n| a |\n", "- b‸\n- a\n", "* P‸\n** b\n** a\n", "- x\n  | b‸ |\n  | a |\n"],
  },
];
