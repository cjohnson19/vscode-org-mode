import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { Headline, OrgElement } from "../../src/core/element-types";
import { parseOrg } from "../../src/core/parse";
import {
  elementRecord,
  elementsAt,
  flattenElements,
} from "../../src/core/traverse";

// Compiled tests run from out/test/core; the fixtures stay in the source tree.
const fixtureDir = path.resolve(
  __dirname,
  "../../../test/fixtures/org-element",
);

const fixtures = fs
  .readdirSync(fixtureDir)
  .filter((name) => name.endsWith(".org"));

/** What Emacs made of a fixture, as written by `npm run generate-oracle`. */
const golden = (name: string): unknown[] =>
  fs
    .readFileSync(
      path.join(fixtureDir, name.replace(/\.org$/, ".elements.jsonl")),
      "utf8",
    )
    .split("\n")
    .filter(Boolean)
    .slice(1)
    .map((line) => JSON.parse(line));

const types = (elements: OrgElement[]): string[] =>
  elements.map((element) => element.type);

const headlines = (text: string, options = {}): Headline[] =>
  flattenElements(parseOrg(text, options)).filter(
    (element): element is Headline => element.type === "headline",
  );

suite("parseOrg agrees with Emacs org-element", () => {
  fixtures.forEach((name) =>
    test(name, () => {
      const text = fs.readFileSync(path.join(fixtureDir, name), "utf8");
      const actual = flattenElements(parseOrg(text)).map(elementRecord);
      const expected = golden(name);
      expected.forEach((record, index) =>
        assert.deepStrictEqual(actual[index], record, `element ${index}`),
      );
      assert.strictEqual(actual.length, expected.length);
    }),
  );
});

suite("parseOrg", () => {
  test("nests subtrees by heading level", () => {
    const tree = parseOrg("intro\n* A\n** A1\ntext\n* B\n");
    const [, a] = tree.children;
    assert.deepStrictEqual(types(tree.children), [
      "section",
      "headline",
      "headline",
    ]);
    assert.deepStrictEqual(types(a.children), ["headline"]);
    assert.deepStrictEqual(types(a.children[0].children), ["section"]);
  });

  test("takes TODO keywords from the options", () => {
    const [waiting, finished, plain] = headlines(
      "* WAIT call back\n* OK called\n* TODO x\n",
      { todoKeywords: { active: ["WAIT"], done: ["OK"] } },
    );
    assert.deepStrictEqual(
      [waiting.todoKeyword, waiting.todoType, waiting.rawValue],
      ["WAIT", "todo", "call back"],
    );
    assert.deepStrictEqual(
      [finished.todoKeyword, finished.todoType],
      ["OK", "done"],
    );
    assert.deepStrictEqual(
      [plain.todoKeyword, plain.rawValue],
      [null, "TODO x"],
    );
  });

  test("prefers TODO keywords set in the text over the options", () => {
    const [waiting, started] = headlines(
      "#+TODO: START | STOP\n* WAIT x\n* START y\n",
      { todoKeywords: { active: ["WAIT"], done: [] } },
    );
    assert.strictEqual(waiting.todoKeyword, null);
    assert.strictEqual(started.todoKeyword, "START");
  });

  test("keeps offsets into the original text when lines end in CRLF", () => {
    const text = "* H\r\n- one\r\n- two\r\n";
    const items = flattenElements(parseOrg(text)).filter(
      (element) => element.type === "item",
    );
    assert.deepStrictEqual(
      items.map((item) => text.slice(item.begin, item.end)),
      ["- one\r\n", "- two\r\n"],
    );
  });
});

suite("elementsAt", () => {
  test("lists the elements around an offset, outermost first", () => {
    const text = "* H\n- one\n  - two\n";
    const chain = elementsAt(parseOrg(text), text.indexOf("two"));
    assert.deepStrictEqual(types(chain), [
      "org-data",
      "headline",
      "section",
      "plain-list",
      "item",
      "plain-list",
      "item",
      "paragraph",
    ]);
  });

  test("stops at the innermost element that holds the offset", () => {
    const text = "* H\n\n\n* K\n";
    const chain = elementsAt(parseOrg(text), text.indexOf("\n\n") + 1);
    assert.deepStrictEqual(types(chain), ["org-data", "headline"]);
  });
});
