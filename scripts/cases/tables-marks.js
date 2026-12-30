// What the marks in the first column of a table do outside a recalculation:
// a line marked # is recalculated when TAB, RET or C-c C-c leaves a field of
// it, C-# changes the mark, and C-c + adds up a column or a rectangle.

const leaving = [
  ["TAB", "nextField", "(org-table-next-field)"],
  ["S-TAB", "previousField", "(org-table-previous-field)"],
  ["next row", "nextRow", "(org-table-next-row)"],
  ["RET", "return", "(org-return)"],
  ["C-c C-c", "ctrlCCtrlC", "(org-ctrl-c-ctrl-c)"],
];

const recalculated = [
  "| # | 2‸ | 3 |  |\n| # | 4 | 5 |  |\n#+TBLFM: $4=$2*$3\n",
  "| # | 2 | 3‸ |  |\n|   | 4 | 5 |  |\n#+TBLFM: $4=$2*$3\n",
  "|   | 2‸ | 3 |  |\n| # | 4 | 5 |  |\n#+TBLFM: $4=$2*$3\n",
  "| * | 2‸ | 3 |  |\n| # | 4 | 5 |  |\n#+TBLFM: $4=$2*$3\n",
  "| # | 2 | 3 | ‸ |\n#+TBLFM: $4=$2*$3\n",
  "| # | 2 | 3 | ‸ |\n#+TBLFM: $4=$2*$3::@1$3=100\n",
  "|#|2‸|3||\n|#|4|5||\n#+TBLFM: $4=$2*$3\n",
  "| # | 2‸ | 3 |  |\n",
  "| # | 22222‸ | 3 |  |\n| # | 4 | 5 | 20 |\n#+TBLFM: $4=$2*$3;%.3f\n",
  "  | # | 2‸ | 3 |  |\n  | # | 4 | 5 |  |\n  #+TBLFM: $4=$2*$3\n",
  "|   | N | M | P |\n| ! | n | m | p |\n|---+---+---+---|\n| # | 2‸ | 3 |  |\n#+TBLFM: $4=$n*$m\n",
  "| # ‸| 2 | 3 |  |\n#+TBLFM: $4=$2*$3\n",
  "| #x | 2‸ | 3 |  |\n#+TBLFM: $4=$2*$3\n",
  "| # | 2 | 3 |  |\n|---+---+---+---|\n| # | 4‸ | 5 |  |\n#+TBLFM: $4=$2*$3\n",
];

// Org stops halfway, with the cursor where the recalculation had taken it.
const stopped = [
  "| # | 2‸ | 3 |  |\n#+TBLFM: $4=@9$1\n",
  "| # | 2‸ | 3 |  |\n#+TBLFM: $4=$2::$4=$3\n",
];

const declined = ["| # | 2‸ | 3 |  |\n#+TBLFM: $4=$2*x\n"];

const rotate = {
  command: "rotateMarks",
  form: "(call-interactively #'org-table-rotate-recalc-marks)",
};

const sum = { command: "sum", form: "(progn (org-table-sum) (current-kill 0))" };

const mixed = [
  "| a | 1 | 2.5 | 1:30 | x |",
  "|---+---+-----+------+---|",
  "| b | 2 | 0 | 0:45 | 0.0q |",
  "| c | 3 | -1.5e2 | 10:00:30 | 5 apples |",
  "|---+---+-----+------+---|",
  "| d | 4 | .5 |  | 0.0 |",
  "",
].join("\n");
const after = (text, place = "‸") => mixed.replace(text, text + place);

module.exports = [
  ...leaving.flatMap(([key, command, form]) => [
    { label: `${key} in a marked line`, command, form, inputs: recalculated },
    { label: `${key} where Org stops`, command, form, cursor: false, inputs: stopped },
    { label: `${key} with a formula out of reach`, command, form, differs: true, inputs: declined },
  ]),
  {
    label: "rotate",
    ...rotate,
    inputs: [
      "| a‸ | b |\n| c | d |\n",
      "|   | a‸ | b |\n|   | c | d |\n",
      "| # | a‸ | b |\n|   | c | d |\n",
      "| * | a | b‸ |\n|   | c | d |\n",
      "| ! | a | b‸ |\n|   | c | d |\n",
      "| $ | a | b‸ |\n|   | c | d |\n",
      "| _ | a | b‸ |\n|   | c | d |\n",
      "| ^ | a | b‸ |\n|   | c | d |\n",
      "|#|a‸|b|\n||c|d|\n",
      "|   #   | a‸ | b |\n|   | c | d |\n",
      "| # | a | b |\n|---+--‸-+---|\n|   | c | d |\n",
      "‸| # | a | b |\n",
      "| # | a | b |‸\n",
      "| a | b‸ |\n|---+---|\n| c | d |\n#+TBLFM: $2=$1\n",
      "  | a‸ | b |\n  | c | d |\n",
      "| ## | a‸ |\n",
      "| x | a‸ |\n| # | b |\n",
      "| # | a‸ |\n| / | < |\n",
      "| 1‸ | 2 |",
    ],
  },
  {
    label: "sum",
    ...sum,
    inputs: [
      after("| 1"),
      after("| 2.5"),
      after("| 1:30"),
      after("| x"),
      after("| a"),
      after("| 2"),
      after("|---"),
      `‸${mixed}`,
      after("x |"),
      after("| 1").replace("| 3", "⁁| 3"),
      after("| 2.5").replace("| 3 ", "| 3 ⁁"),
      after("| 2").replace("0:45", "0:45⁁"),
      "| 1‸ |\n| 2 |\n| 3 |\n",
      "| 1.5‸ |\n| 2 |\n",
      "| 0:30‸ |\n| 0:45 |\n| 23:59:59 |\n",
      "| 1:30‸ |\n| 2 |\n",
      "| 1e3‸ |\n| 1 |\n",
      "| 9007199254740993‸ |\n| 1 |\n",
      "| 0.1‸ |\n| 0.2 |\n",
      "|---‸|\n",
      "| x‸ |\n",
      "|  ‸ |\n",
      "| 1‸ | 2\n| 3 | 4\n",
      "| 1 | 2‸\n| 3 | 4\n",
      "| -0:30‸ |\n| 1:00 |\n",
      "| 1:75‸ |\n",
      "| 0:00:29.6‸ |\n| 0:00:30 |\n| 0:00:01 |\n",
      "| 100:00‸ |\n| 0:00:59 |\n",
    ],
  },
];
