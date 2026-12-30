import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { POINT } from "../core/support/oracle";
import { readmeKey } from "./readme";
import { workbench } from "./session";
import { EditorState, inTurn, sameState, shown } from "./workbench";

/**
 * One of Org's keys as the README names it, text to type into the editor,
 * text to type into a prompt, or a key in VS Code's syntax.
 */
type Step = string | { type: string } | { answer: string } | { press: string };

interface Edit {
  name: string;
  /** A file shown and closed first, for what its selection leaves behind in VS Code. */
  after?: string;
  /**
   * The text to start from, with ‸ the cursor and ⁁ the other end of a
   * selection. Without a ‸ the file is left as VS Code opens it.
   */
  text: string;
  steps: Step[];
  /** The text afterwards. Without a ‸ in it, where the cursor ends up is not checked. */
  shows?: string;
  /** For text that holds the time of the test. */
  matches?: RegExp;
  /** The lines folded away afterwards. */
  hides?: number[];
  /** The buffer in front afterwards, when it is another one. */
  language?: string;
  /** Other files in the workspace afterwards, by name. */
  files?: Record<string, RegExp>;
}

const CHANGE_WAIT = 300;

const DATE = String.raw`\d{4}-\d\d-\d\d \w{3}`;
const TIME = String.raw`\d\d:\d\d`;

const SELECTED = "⁁* One\nBod‸y\n";

const EDITS: Edit[] = [
  {
    name: "TAB folds a heading",
    text: "* O‸ne\nBody\n* Two\n",
    steps: ["TAB"],
    hides: [1],
  },
  {
    name: "TAB folds a heading in a file opened after one with a selection",
    after: SELECTED,
    text: "* One\nBody\n* Two\n",
    steps: ["TAB"],
    hides: [1],
  },
  {
    name: "S-RIGHT changes the TODO state in a file opened after one with a selection",
    after: SELECTED,
    text: "* TODO One\n",
    steps: ["S-RIGHT"],
    shows: "* DONE One\n",
  },
  {
    name: "S-TAB folds a file opened after one with a selection",
    after: SELECTED,
    text: "* One\nBody\n** Sub\nMore\n* Two\nText\n",
    steps: ["S-TAB"],
    hides: [1, 2, 3, 5, 6],
  },
  {
    name: "TAB indents the lines selected",
    text: "⁁* One\n* Tw‸o\n",
    steps: ["TAB"],
    shows: "    * One\n    * Two\n",
  },
  {
    name: "S-TAB outdents the lines selected",
    text: "⁁    One\n    Tw‸o\n",
    steps: ["S-TAB"],
    shows: "One\nTwo\n",
  },
  {
    name: "S-RIGHT on a heading goes on selecting",
    text: "* TODO ⁁On‸e\n",
    steps: ["S-RIGHT"],
    shows: "* TODO ⁁One‸\n",
  },
  {
    name: "RET in a table replaces what is selected",
    text: "| a⁁bc‸d |\n",
    steps: ["RET"],
    shows: "| a\n‸d |\n",
  },
  {
    name: "TAB twice opens it again",
    text: "* O‸ne\nBody\n* Two\n",
    steps: ["TAB", "TAB"],
    hides: [],
  },
  {
    name: "S-TAB folds the file to its top headings",
    text: "* One\nBody\n** Sub\nMore\n* T‸wo\nText\n",
    steps: ["S-TAB"],
    hides: [1, 2, 3, 5, 6],
  },
  {
    name: "TAB in a paragraph is VS Code's and indents",
    text: "* One\n‸text\n",
    steps: ["TAB"],
    shows: "* One\n    ‸text\n",
  },
  {
    name: "RET in a paragraph is VS Code's and breaks the line",
    text: "one‸\n",
    steps: ["RET"],
    shows: "one\n‸\n",
  },
  {
    name: "M-RET at the end of a list item adds an item",
    text: "- one\n- two‸\n",
    steps: ["M-RET"],
    shows: "- one\n- two\n- ‸\n",
  },
  {
    name: "what is typed after M-RET goes into the new item",
    text: "- one\n- two‸\n",
    steps: ["M-RET", { type: "three" }],
    shows: "- one\n- two\n- three‸\n",
  },
  {
    name: "M-RET at the end of a heading adds a heading below it",
    text: "* One‸\nBody\n",
    steps: ["M-RET"],
    shows: "* One\n* ‸\nBody\n",
  },
  {
    name: "C-RET adds a heading after the entry's text",
    text: "* One‸\nBody\n",
    steps: ["C-RET"],
    shows: "* One\nBody\n* ‸\n",
  },
  {
    name: "C-S-RET adds a TODO heading after the entry's text",
    text: "* One‸\nBody\n",
    steps: ["C-S-RET"],
    shows: "* One\nBody\n* TODO ‸\n",
  },
  {
    name: "M-S-RET adds a checkbox item",
    text: "- [ ] one‸\n",
    steps: ["M-S-RET"],
    shows: "- [ ] one\n- [ ] ‸\n",
  },
  {
    name: "M-RIGHT demotes a heading",
    text: "* One\n** Tw‸o\n",
    steps: ["M-RIGHT"],
    shows: "* One\n*** Tw‸o\n",
  },
  {
    name: "M-LEFT promotes a heading",
    text: "** Tw‸o\n",
    steps: ["M-LEFT"],
    shows: "* Tw‸o\n",
  },
  {
    name: "M-S-RIGHT demotes a subtree",
    text: "* O‸ne\n** Two\n",
    steps: ["M-S-RIGHT"],
    shows: "** O‸ne\n*** Two\n",
  },
  {
    name: "M-S-LEFT promotes a subtree",
    text: "** O‸ne\n*** Two\n",
    steps: ["M-S-LEFT"],
    shows: "* O‸ne\n** Two\n",
  },
  {
    name: "M-UP moves a subtree up",
    text: "* One\n* Tw‸o\n",
    steps: ["M-UP"],
    shows: "* Tw‸o\n* One\n",
  },
  {
    name: "M-DOWN moves a subtree down with its text",
    text: "* O‸ne\nBody\n* Two\n",
    steps: ["M-DOWN"],
    shows: "* Two\n* O‸ne\nBody\n",
  },
  {
    name: "M-RIGHT indents a list item",
    text: "- one\n- tw‸o\n",
    steps: ["M-RIGHT"],
    shows: "- one\n  - tw‸o\n",
  },
  {
    name: "M-DOWN moves a list item down",
    text: "- o‸ne\n- two\n",
    steps: ["M-DOWN"],
    shows: "- two\n- o‸ne\n",
  },
  {
    name: "M-LEFT in a paragraph is VS Code's and moves back a word",
    text: "some words here‸\n",
    steps: ["M-LEFT"],
    shows: "some words ‸here\n",
  },
  {
    name: "S-RIGHT on a heading moves to the next TODO state",
    text: "* TODO O‸ne\n",
    steps: ["S-RIGHT"],
    shows: "* DONE O‸ne\n",
  },
  {
    name: "S-UP on a heading raises its priority",
    text: "* [#B] O‸ne\n",
    steps: ["S-UP"],
    shows: "* [#A] O‸ne\n",
  },
  {
    name: "S-RIGHT on a timestamp moves it a day",
    text: "<2026-12-2‸8 Mon>\n",
    steps: ["S-RIGHT"],
    shows: "<2026-12-2‸9 Tue>\n",
  },
  {
    name: "S-UP on a timestamp's month moves it a month",
    text: "<2026-1‸2-28 Mon>\n",
    steps: ["S-UP"],
    shows: "<2027-0‸1-28 Thu>\n",
  },
  {
    name: "S-RIGHT in a paragraph is VS Code's and selects",
    text: "pl‸ain\n",
    steps: ["S-RIGHT"],
    shows: "pl⁁a‸in\n",
  },
  {
    name: "S-RIGHT on a list bullet changes the bullets of the list",
    text: "‸- one\n- two\n",
    steps: ["S-RIGHT"],
    shows: "‸+ one\n+ two\n",
  },
  {
    name: "C-c C-t makes a heading a TODO",
    text: "* O‸ne\n",
    steps: ["C-c C-t"],
    shows: "* TODO O‸ne\n",
  },
  {
    name: "C-c C-t twice makes it DONE",
    text: "* O‸ne\n",
    steps: ["C-c C-t", "C-c C-t"],
    shows: "* DONE O‸ne\n",
  },
  {
    name: "C-c C-c on a checkbox checks it",
    text: "- [ ] o‸ne\n",
    steps: ["C-c C-c"],
    shows: "- [X] o‸ne\n",
  },
  {
    name: "C-c C-x C-b checks a checkbox",
    text: "- [ ] o‸ne\n",
    steps: ["C-c C-x C-b"],
    shows: "- [X] o‸ne\n",
  },
  {
    name: "C-c # counts the checkboxes under a heading",
    text: "* Ta‸sks [/]\n- [X] one\n- [ ] two\n",
    steps: ["C-c #"],
    shows: "* Ta‸sks [1/2]\n- [X] one\n- [ ] two\n",
  },
  {
    name: "C-c - on a list item changes the bullets of the list",
    text: "- o‸ne\n- two\n",
    steps: ["C-c -"],
    shows: "+ o‸ne\n+ two\n",
  },
  {
    name: "C-c - in a table adds a line under the row",
    text: "| a‸ | b |\n| 1 | 2 |\n",
    steps: ["C-c -"],
    shows: "| a‸ | b |\n|---+---|\n| 1 | 2 |\n",
  },
  {
    name: "C-c RET in a table adds a line and goes to the next row",
    text: "| a‸ | b |\n| 1 | 2 |\n",
    steps: ["C-c RET"],
    shows: "| a | b |\n|---+---|\n| ‸1 | 2 |\n",
  },
  {
    name: "C-c * makes a line a heading",
    text: "Some te‸xt\n",
    steps: ["C-c *"],
    shows: "* Some te‸xt\n",
  },
  {
    name: "C-c * in a table works out the row's formulas",
    text: "| 2 | 3 | ‸  |\n#+TBLFM: $3=$1+$2\n",
    steps: ["C-c *"],
    shows: "| 2 | 3 | 5 |\n#+TBLFM: $3=$1+$2\n",
  },
  {
    name: "C-c C-c on a table's formulas works out the table",
    text: "| 2 | 3 |   |\n| 4 | 5 |   |\n#+TBLFM: $3=$1‸+$2\n",
    steps: ["C-c C-c"],
    shows: "| 2 | 3 | 5 |\n| 4 | 5 | 9 |\n#+TBLFM: $3=$1+$2\n",
  },
  {
    name: "TAB in a table goes to the next field and lines the table up",
    text: "| a‸ | bbb |\n| long cell | c |\n",
    steps: ["TAB"],
    shows: "| a         | ‸bbb |\n| long cell | c   |\n",
  },
  {
    name: "TAB in a table's last field adds a row",
    text: "| a | b‸ |\n",
    steps: ["TAB"],
    shows: "| a | b |\n| ‸  |   |\n",
  },
  {
    name: "S-TAB in a table goes to the field before",
    text: "| a | b‸ |\n",
    steps: ["S-TAB"],
    shows: "| ‸a | b |\n",
  },
  {
    name: "RET in a table goes to the row below",
    text: "| a‸ | b |\n| c | d |\n",
    steps: ["RET"],
    shows: "| a | b |\n| ‸c | d |\n",
  },
  {
    name: "M-RIGHT in a table moves the column right",
    text: "| a‸ | b |\n| 1 | 2 |\n",
    steps: ["M-RIGHT"],
    shows: "| b | a |\n| 2 | 1 |\n",
  },
  {
    name: "M-S-DOWN in a table adds a row above",
    text: "| a‸ | b |\n",
    steps: ["M-S-DOWN"],
    shows: "|   |   |\n| a | b |\n",
  },
  {
    name: "M-S-UP in a table removes the row",
    text: "| a‸ | b |\n| c | d |\n",
    steps: ["M-S-UP"],
    shows: "| c | d |\n",
  },
  {
    name: "M-S-RIGHT in a table adds a column",
    text: "| a‸ | b |\n",
    steps: ["M-S-RIGHT"],
    shows: "|   | a | b |\n",
  },
  {
    name: "M-S-LEFT in a table removes the column",
    text: "| a‸ | b |\n",
    steps: ["M-S-LEFT"],
    shows: "| b |\n",
  },
  {
    name: "C-c | makes a table of the size asked for",
    text: "‸\n",
    steps: ["C-c |", { answer: "2x2\n" }],
    shows: "|   |   |\n|---+---|\n|   |   |\n\n",
  },
  {
    name: "C-c ^ sorts the headings under a heading",
    text: "* Li‸st\n** b\n** a\n",
    steps: ["C-c ^", { answer: "a" }],
    shows: "* List\n** a\n** b\n",
  },
  {
    name: "C-c ^ sorts a list",
    text: "- b‸\n- a\n",
    steps: ["C-c ^", { answer: "a" }],
    shows: "- a\n- b\n",
  },
  {
    name: "C-c C-x C-w cuts a subtree",
    text: "* O‸ne\nBody\n* Two\n",
    steps: ["C-c C-x C-w"],
    shows: "‸* Two\n",
  },
  {
    name: "C-c C-x C-y pastes the subtree that was cut",
    text: "* O‸ne\nBody\n* Two\n",
    steps: ["C-c C-x C-w", "C-c C-x C-y"],
    shows: "* One\nBody\n* Two\n",
  },
  {
    name: "C-c @ selects a subtree",
    text: "* O‸ne\nBody\n* Two\n",
    steps: ["C-c @"],
    shows: "‸* One\nBody\n⁁* Two\n",
  },
  {
    name: "C-c C-n goes to the next heading",
    text: "* O‸ne\n** Sub\n* Two\n",
    steps: ["C-c C-n"],
    shows: "* One\n‸** Sub\n* Two\n",
  },
  {
    name: "C-c C-f goes to the next heading of the same level",
    text: "* O‸ne\n** Sub\n* Two\n",
    steps: ["C-c C-f"],
    shows: "* One\n** Sub\n‸* Two\n",
  },
  {
    name: "C-c C-u goes up to the parent heading",
    text: "* One\n** S‸ub\n",
    steps: ["C-c C-u"],
    shows: "‸* One\n** Sub\n",
  },
  {
    name: "C-c C-q sets the tags typed at its prompt",
    text: "* O‸ne\n",
    steps: ["C-c C-q", { answer: "work\n" }],
    shows: `* One${" ".repeat(66)}:work:\n`,
  },
  {
    name: "C-c , sets the priority whose letter is typed",
    text: "* O‸ne\n",
    steps: ["C-c ,", { answer: "A" }],
    shows: "* [#A] One\n",
  },
  {
    name: "C-c C-s schedules the entry for the date typed",
    text: "* O‸ne\n",
    steps: ["C-c C-s", { answer: "2027-01-05\n" }],
    shows: "* One\nSCHEDULED: <2027-01-05 Tue>\n",
  },
  {
    name: "C-c C-d gives the entry a deadline",
    text: "* O‸ne\n",
    steps: ["C-c C-d", { answer: "2027-01-05\n" }],
    shows: "* One\nDEADLINE: <2027-01-05 Tue>\n",
  },
  {
    name: "C-c . inserts a timestamp",
    text: "Meet ‸\n",
    steps: ["C-c .", { answer: "2027-01-05\n" }],
    shows: "Meet <2027-01-05 Tue>‸\n",
  },
  {
    name: "C-c ! inserts an inactive timestamp",
    text: "Met ‸\n",
    steps: ["C-c !", { answer: "2027-01-05\n" }],
    shows: "Met [2027-01-05 Tue]‸\n",
  },
  {
    name: "C-c C-x p sets a property",
    text: "* O‸ne\n",
    steps: ["C-c C-x p", { answer: "Effort\n" }, { answer: "1:00\n" }],
    shows: "* One\n:PROPERTIES:\n:Effort:   1:00\n:END:\n",
  },
  {
    name: "C-c C-x d inserts a drawer",
    text: "* One\n‸\n",
    steps: ["C-c C-x d", { answer: "NOTES\n" }],
    shows: "* One\n:NOTES:\n‸\n:END:\n\n",
  },
  {
    name: "C-c C-, inserts the block chosen",
    text: "‸\n",
    steps: ["C-c C-,", { answer: "s" }],
    shows: "#+begin_src ‸\n#+end_src\n",
  },
  {
    name: "C-c C-, SPC asks for the block's name",
    text: "‸\n",
    steps: ["C-c C-,", { answer: " " }, { answer: "aside\n" }],
    shows: "#+begin_aside\n#+end_aside\n",
  },
  {
    name: "C-c C-x C-f puts the selection in the emphasis typed",
    text: "a ⁁word‸ here\n",
    steps: ["C-c C-x C-f", { answer: "*" }],
    shows: "a *word* here\n",
  },
  {
    name: "C-c C-l inserts a link with a description",
    text: "See ‸\n",
    steps: ["C-c C-l", { answer: "https://orgmode.org\n" }, { answer: "Org\n" }],
    shows: "See [[https://orgmode.org][Org]]‸\n",
  },
  {
    name: "C-c C-x C-i starts a clock in the entry",
    text: "* O‸ne\n",
    steps: ["C-c C-x C-i"],
    matches: new RegExp(String.raw`^\* One\n:LOGBOOK:\nCLOCK: \[${DATE} ${TIME}\]\n:END:\n$`),
  },
  {
    name: "C-c C-x C-o stops the clock",
    text: "* O‸ne\n",
    steps: ["C-c C-x C-i", "C-c C-x C-o"],
    matches: new RegExp(
      String.raw`^\* One\n:LOGBOOK:\nCLOCK: \[${DATE} ${TIME}\]--\[${DATE} ${TIME}\] =>  0:00\n:END:\n$`,
    ),
  },
  {
    name: "C-c C-y works out a clock line's time",
    text: "* One\nCLOCK: [2026-12-29 Tue 10:00]--[2026-12-29 Tue 11:3‸0] =>  0:00\n",
    steps: ["C-c C-y"],
    shows: "* One\nCLOCK: [2026-12-29 Tue 10:00]--[2026-12-29 Tue 11:30] =>  1:30\n",
  },
  {
    name: "C-S-UP moves both ends of a clock line",
    text: "* One\nCLOCK: [2026-12-29 Tue 10:0‸0]--[2026-12-29 Tue 11:00] =>  1:00\n",
    steps: ["C-S-UP"],
    shows: "* One\nCLOCK: [2026-12-29 Tue 10:05]--[2026-12-29 Tue 11:05] =>  1:00\n",
  },
  {
    name: "C-c C-z takes a note that C-c C-c stores in the entry",
    text: "* TODO O‸ne\n",
    steps: ["C-c C-z", { type: "Called back" }, "C-c C-c"],
    matches: new RegExp(
      String.raw`^\* TODO One\n- Note taken on \[${DATE} ${TIME}\] \\\\\n  Called back\n$`,
    ),
  },
  {
    name: "C-c C-k drops the note being written",
    text: "* TODO O‸ne\n",
    steps: ["C-c C-z", { type: "Never mind" }, "C-c C-k"],
    shows: "* TODO O‸ne\n",
  },
  {
    name: "C-c ' keeps the cursor's place in the code",
    text: "- item\n  #+begin_src nolang\n    first\n    sec‸ond\n  #+end_src\n",
    steps: ["C-c '"],
    shows: "first\nsec‸ond\n",
    language: "plaintext",
  },
  {
    name: "C-c ' keeps what is selected in the code",
    text: "#+begin_src nolang\nfi⁁rst\nsec‸ond\n#+end_src\n",
    steps: ["C-c '"],
    shows: "fi⁁rst\nsec‸ond\n",
    language: "plaintext",
  },
  {
    name: "C-c ' opens a block for editing and C-c ' writes it back",
    text: "#+begin_src nolang\nco‸de\n#+end_src\n",
    steps: ["C-c '", { type: "X" }, "C-c '"],
    shows: "#+begin_src nolang\n  coX‸de\n#+end_src\n",
  },
  {
    name: "C-c C-k leaves the block as it was",
    text: "#+begin_src nolang\nco‸de\n#+end_src\n",
    steps: ["C-c '", { type: "X" }, "C-c C-k"],
    shows: "#+begin_src nolang\n‸code\n#+end_src\n",
  },
  {
    name: "C-c / t shows only the TODO entries",
    text: "* TODO One\n* Tw‸o\nBody\n** TODO Three\n* Four\nText\n",
    steps: ["C-c /", { answer: "t" }],
    hides: [2, 5, 6],
  },
  {
    name: "M-g n goes to the next match of the sparse tree",
    text: "* TODO O‸ne\n* Two\n** TODO Three\n",
    steps: ["C-c /", { answer: "t" }, "M-g n"],
    shows: "* TODO One\n* Two\n‸** TODO Three\n",
  },
  {
    name: "C-c C-w refiles the entry under the heading chosen",
    text: "* One\n* T‸wo\n",
    steps: ["C-c C-w", { answer: "One\n" }],
    shows: "* One\n** Two\n",
  },
  {
    name: "C-c $ moves the subtree to the archive file",
    text: "* O‸ne\n* Two\n",
    steps: ["C-c $"],
    shows: "* Two\n",
    files: { "$.org_archive": /^\* One$/m },
  },
  {
    name: "C-c c t captures a task that C-c C-c files",
    text: "* O‸ne\n",
    steps: ["C-c c", { answer: "t" }, { type: "Buy milk" }, "C-c C-c"],
    shows: "* O‸ne\n",
    files: { "notes.org": /^\*\* TODO Buy milk$/m },
  },
  {
    name: "C-c a t lists the TODO entries in the agenda",
    text: "* TODO Wri‸te\n* Done already\n",
    steps: ["C-c a", { answer: "t" }],
    language: "org-agenda",
    matches: /TODO Write/,
  },
  {
    name: "C-c C-e h H exports to HTML in a buffer",
    text: "* O‸ne\nBody\n",
    steps: ["C-c C-e", { answer: "h H\n" }],
    language: "html",
    matches: /<h2 id="[^"]+">(<span[^>]*>1\.?<\/span> )?One<\/h2>/,
  },
];

const hidden = ({ text, visible }: EditorState): number[] =>
  text
    .split("\n")
    .map((_, line) => line)
    .filter((line) => !visible.some(([first, last]) => first <= line && line <= last));

const read = (file: string): string => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");

/** Does one step and waits for its command to be done with the editor. */
async function perform(step: Step): Promise<void> {
  const bench = workbench();
  const before = await bench.state();
  if (typeof step === "string") await bench.press(readmeKey(step));
  else if ("press" in step) await bench.press(step.press);
  else if ("type" in step) await bench.type(step.type);
  else await bench.answer(step.answer);
  await bench.until((state) => !sameState(state, before), CHANGE_WAIT);
  await bench.rest();
}

const met = (edit: Edit, state: EditorState): boolean =>
  (edit.shows === undefined ||
    (edit.shows.includes(POINT) ? shown(state) : state.text) === edit.shows) &&
  (edit.matches === undefined || edit.matches.test(state.text)) &&
  (edit.hides === undefined || hidden(state).join() === edit.hides.join()) &&
  (edit.language === undefined || state.language === edit.language);

suite("What keys do in VS Code", function () {
  this.timeout(30000);

  EDITS.forEach((edit) => {
    test(edit.name, async () => {
      const bench = workbench();
      if (edit.after !== undefined) await bench.open(edit.after);
      const opened = await bench.open(edit.text);
      await inTurn(edit.steps, perform);
      const state = await bench.until((reached) => met(edit, reached));
      if (edit.shows !== undefined) {
        assert.strictEqual(edit.shows.includes(POINT) ? shown(state) : state.text, edit.shows);
      }
      if (edit.matches !== undefined) assert.match(state.text, edit.matches);
      if (edit.hides !== undefined) assert.deepStrictEqual(hidden(state), edit.hides);
      if (edit.language !== undefined) assert.strictEqual(state.language, edit.language);
      const stem = path.basename(new URL(opened.file).pathname, ".org");
      const written = Object.entries(edit.files ?? {}).map(([name, content]) => ({
        file: path.join(bench.workspace, name.replace("$", stem)),
        content,
      }));
      await bench.until(() => written.every(({ file, content }) => content.test(read(file))));
      written.forEach(({ file, content }) => assert.match(read(file), content));
    });
  });
});
