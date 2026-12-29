import * as assert from "assert";
import { cursorFlags } from "../../src/core/context";
import { createContext } from "../../src/core/edit";
import { unmark } from "./support/oracle";

const flags = (marked: string): string[] => {
  const { text, cursor } = unmark(marked);
  return cursorFlags(createContext(text, { cursor })).sort();
};

suite("cursorFlags", () => {
  test("heading line, with and without a body", () => {
    assert.deepStrictEqual(flags("* A‸\nbody\n"), ["foldable", "heading"]);
    assert.deepStrictEqual(flags("* A‸\n"), ["heading"]);
    assert.deepStrictEqual(flags("* A\nbo‸dy\n"), []);
  });

  test("table rows and the formula line", () => {
    assert.deepStrictEqual(flags("| a‸ | b |\n| c | d |\n"), ["table"]);
    assert.deepStrictEqual(flags("| a |\n#+TBLFM: $1=1‸\n"), ["tableFormula"]);
    assert.deepStrictEqual(flags("| a |\n‸\ntext\n"), []);
  });

  test("items, their first lines and checkboxes", () => {
    assert.deepStrictEqual(flags("- one‸\n  more\n"), ["foldable", "item", "itemLine"]);
    assert.deepStrictEqual(flags("- one\n  mo‸re\n"), ["item"]);
    assert.deepStrictEqual(flags("- [ ] box‸\n"), ["checkbox", "item", "itemLine"]);
  });

  test("timestamps of both kinds, brackets included", () => {
    assert.deepStrictEqual(flags("at <2027-01-05 Tue‸>\n"), ["timestamp"]);
    assert.deepStrictEqual(flags("at ‸[2027-01-05 Tue]\n"), ["timestamp"]);
    assert.deepStrictEqual(flags("a‸t <2027-01-05 Tue>\n"), []);
  });

  test("source blocks and their bodies", () => {
    assert.deepStrictEqual(flags("#+begin_src sh‸\necho\n#+end_src\n"), [
      "block",
      "foldable",
      "srcBlock",
    ]);
    assert.deepStrictEqual(flags("#+begin_src sh\nec‸ho\n#+end_src\n"), [
      "block",
      "srcBlock",
      "srcBody",
    ]);
    assert.deepStrictEqual(flags("#+begin_quote\nte‸xt\n#+end_quote\n"), ["block"]);
  });

  test("drawers, properties, planning, clocks and keywords", () => {
    const entry =
      "* A\nSCHEDULED: <2027-01-05 Tue>\n:PROPERTIES:\n:KEY: value\n:END:\n" +
      "CLOCK: [2027-01-05 Tue 09:05]\n#+TITLE: t\n";
    const at = (needle: string) => entry.replace(needle, `${needle}‸`);
    assert.deepStrictEqual(flags(at("SCHEDULED:")), ["planning"]);
    assert.deepStrictEqual(flags(at(":PROPERTIES:")), ["drawer", "foldable"]);
    assert.deepStrictEqual(flags(at(":KEY:")), ["drawer", "property"]);
    assert.deepStrictEqual(flags(at("CLOCK:")), ["clock"]);
    assert.deepStrictEqual(flags(at("#+TITLE:")), ["keyword"]);
  });

  test("links and footnotes", () => {
    assert.deepStrictEqual(flags("see [[file:a.org][th‸is]] now\n"), ["link"]);
    assert.deepStrictEqual(flags("text[fn:1]‸\n"), ["footnote"]);
  });

  test("empty text", () => {
    assert.deepStrictEqual(flags("‸"), []);
  });
});
