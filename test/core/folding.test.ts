import * as assert from "assert";
import { foldingRanges } from "../../src/core/folding";
import { parseOrg } from "../../src/core/parse";
import { createSource } from "../../src/core/source";

const folds = (text: string): number[][] =>
  foldingRanges(createSource(text), parseOrg(text)).map(({ start, end }) => [
    start,
    end,
  ]);

const lines = (...text: string[]): string => text.join("\n") + "\n";

// Every expectation here is what TAB folds in Emacs (Org 9.7.11) on the same
// text.
suite("foldingRanges", () => {
  test("folds a subtree up to the next heading that is not deeper", () => {
    const text = lines(
      "* One",
      "text",
      "** Child",
      "more",
      "*** Grandchild",
      "deep",
      "* Two",
      "text",
    );
    assert.deepStrictEqual(folds(text), [
      [0, 5],
      [2, 5],
      [4, 5],
      [6, 7],
    ]);
  });

  test("hides one blank line before the next heading", () => {
    assert.deepStrictEqual(folds(lines("* One", "text", "", "* Two")), [
      [0, 2],
    ]);
  });

  test("leaves one of several blank lines before the next heading", () => {
    const text = lines("* One", "** Child", "text", "", "", "", "* Two");
    assert.deepStrictEqual(folds(text), [
      [0, 4],
      [1, 4],
    ]);
  });

  test("does not fold a heading with only blank lines under it", () => {
    assert.deepStrictEqual(folds(lines("* One", "", "", "* Two", "")), []);
  });

  test("hides the blank lines that end the text after a subtree", () => {
    assert.deepStrictEqual(folds(lines("* One", "text", "", "")), [[0, 3]]);
  });

  test("keeps the blank lines after the last heading of the text", () => {
    const text = lines("* One", "text", "** Last", "", "");
    assert.deepStrictEqual(folds(text), [[0, 2]]);
  });

  test("folds drawers and blocks through their closing line", () => {
    const text = lines(
      "* H",
      ":PROPERTIES:",
      ":ID: x",
      ":END:",
      "#+NAME: code",
      "#+begin_src python",
      "print(1)",
      "#+end_src",
      "",
      "#+begin_quote",
      "Quoted",
      "#+begin_example",
      "x",
      "#+end_example",
      "#+end_quote",
      "#+begin_src",
      "never closed",
    );
    assert.deepStrictEqual(folds(text), [
      [0, 16],
      [1, 3],
      [5, 7],
      [9, 14],
      [11, 13],
    ]);
  });

  test("folds list items that run over several lines", () => {
    const text = lines(
      "- one line",
      "- two lines",
      "  continued",
      "  - nested",
      "    deeper",
      "",
      "- after a blank",
      "",
      "  second paragraph",
      "",
      "text",
    );
    assert.deepStrictEqual(folds(text), [
      [1, 4],
      [3, 4],
      [6, 8],
    ]);
  });

  test("counts lines the same way when they end in CRLF", () => {
    const text = "* One\r\n:LOGBOOK:\r\n- note\r\n:END:\r\n\r\n\r\n* Two\r\n";
    assert.deepStrictEqual(folds(text), [
      [0, 4],
      [1, 3],
    ]);
  });

  test("reaches the last line of text that has no final newline", () => {
    assert.deepStrictEqual(folds("* One\n- item\n  more"), [
      [0, 2],
      [1, 2],
    ]);
  });
});
