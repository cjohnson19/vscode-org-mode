import * as assert from "assert";
import { OutlineSymbol, outlineSymbols } from "../../src/core/outline";
import { parseOrg } from "../../src/core/parse";
import { createSource } from "../../src/core/source";
import { TodoKeywords } from "../../src/core/todo-keywords";

const outline = (text: string, todoKeywords?: TodoKeywords): OutlineSymbol[] =>
  outlineSymbols(createSource(text), parseOrg(text, { todoKeywords }));

const lines = (...text: string[]): string => text.join("\n") + "\n";

type Summary = [kind: string, name: string, detail: string, children: Summary[]];

const summary = (symbols: OutlineSymbol[]): Summary[] =>
  symbols.map(({ kind, name, detail, children }): Summary => [
    kind,
    name,
    detail,
    summary(children),
  ]);

suite("outlineSymbols", () => {
  test("nests headings by level and puts blocks under their heading", () => {
    const text = lines(
      "#+begin_src sh",
      "#+end_src",
      "* Plan",
      "** Draft",
      "#+NAME: totals",
      "#+BEGIN: clocktable :scope file",
      "#+END:",
      "*** Notes",
      "#+begin_quote",
      "  #+BEGIN_EXAMPLE -n",
      "  #+END_EXAMPLE",
      "#+end_quote",
      "* Ship",
    );
    assert.deepStrictEqual(summary(outline(text)), [
      ["block", "src sh", "", []],
      [
        "heading",
        "Plan",
        "",
        [
          [
            "heading",
            "Draft",
            "",
            [
              ["block", "clocktable :scope file", "", []],
              [
                "heading",
                "Notes",
                "",
                [["block", "quote", "", [["block", "EXAMPLE -n", "", []]]]],
              ],
            ],
          ],
        ],
      ],
      ["heading", "Ship", "", []],
    ]);
  });

  test("names a heading by its title and details the rest of its line", () => {
    const text = lines(
      "* TODO [#A] COMMENT Call [[tel:555][the office]] :work:urgent:",
      "* WAIT [[https://orgmode.org]] [1/2]",
      "* Plain",
    );
    const keywords = { active: ["TODO", "WAIT"], done: ["DONE"] };
    assert.deepStrictEqual(summary(outline(text, keywords)), [
      ["heading", "Call the office", "TODO [#A] COMMENT :work:urgent:", []],
      ["heading", "https://orgmode.org [1/2]", "WAIT", []],
      ["heading", "Plain", "", []],
    ]);
  });

  test("names a heading without a title by its stars", () => {
    const text = lines("* ", "** TODO", "*** :tag:");
    assert.deepStrictEqual(summary(outline(text)), [
      [
        "heading",
        "*",
        "",
        [["heading", "**", "TODO", [["heading", "***", ":tag:", []]]]],
      ],
    ]);
  });

  test("covers a subtree up to the next heading, blank lines included", () => {
    const text = lines("intro", "* One", "text", "** Child", "", "* Two", "");
    const [one, two] = outline(text);
    const [child] = one.children;
    const covered = (symbol: OutlineSymbol): string =>
      text.slice(symbol.begin, symbol.end);
    assert.strictEqual(covered(one), "* One\ntext\n** Child\n");
    assert.strictEqual(covered(child), "** Child\n");
    assert.strictEqual(covered(two), "* Two\n\n");
    assert.strictEqual(two.end, text.length);
  });

  test("points at the line that names each symbol", () => {
    const text = lines(
      "* TODO One :tag:",
      "#+NAME: code",
      "  #+begin_src python",
      "  #+end_src",
      "",
    );
    const [one] = outline(text);
    const [block] = one.children;
    const named = (symbol: OutlineSymbol): string =>
      text.slice(symbol.nameBegin, symbol.nameEnd);
    assert.strictEqual(named(one), "* TODO One :tag:");
    assert.strictEqual(named(block), "  #+begin_src python");
    assert.strictEqual(
      text.slice(block.begin, block.end),
      "#+NAME: code\n  #+begin_src python\n  #+end_src",
    );
  });

  test("keeps offsets into the original text when lines end in CRLF", () => {
    const text = "* One\r\n#+begin_src\r\n#+end_src\r\n\r\n* Two\r\n";
    const [one, two] = outline(text);
    assert.strictEqual(
      text.slice(one.begin, one.end),
      "* One\r\n#+begin_src\r\n#+end_src\r\n",
    );
    assert.strictEqual(one.children[0].name, "src");
    assert.strictEqual(text.slice(two.nameBegin, two.nameEnd), "* Two");
  });
});
