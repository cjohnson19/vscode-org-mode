import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { documentObjects } from "../../src/core/object-contents";
import { OrgObject } from "../../src/core/object-types";
import { flattenObjects, parseObjects } from "../../src/core/objects";
import { parseOrg } from "../../src/core/parse";
import { createSource } from "../../src/core/source";

// Compiled tests run from out/test/core; the fixtures stay in the source tree.
const fixtureDir = path.resolve(__dirname, "../../../test/fixtures/org-objects");

const fixtures = fs
  .readdirSync(fixtureDir)
  .filter((name) => name.endsWith(".org"));

type ObjectRecord = Record<string, unknown>;

const inTextOrder = (records: ObjectRecord[]): ObjectRecord[] =>
  [...records].sort(
    (a, b) =>
      (a.begin as number) - (b.begin as number) ||
      (b.end as number) - (a.end as number),
  );

/** What Emacs made of a fixture, as written by scripts/org-object-oracle.js. */
const golden = (name: string): ObjectRecord[] =>
  inTextOrder(
    fs
      .readFileSync(
        path.join(fixtureDir, name.replace(/\.org$/, ".objects.jsonl")),
        "utf8",
      )
      .split("\n")
      .filter(Boolean)
      .slice(1)
      .map((line) => JSON.parse(line)),
  );

const record = (object: OrgObject): ObjectRecord =>
  Object.fromEntries(
    Object.entries(object).filter(([key]) => key !== "children"),
  );

const types = (text: string): string[] =>
  flattenObjects(parseObjects(text, "paragraph")).map(({ type }) => type);

suite("parseObjects agrees with Emacs org-element", () => {
  fixtures.forEach((name) =>
    test(name, () => {
      const text = fs.readFileSync(path.join(fixtureDir, name), "utf8");
      const actual = documentObjects(createSource(text), parseOrg(text)).map(
        record,
      );
      const expected = golden(name);
      expected.forEach((object, index) =>
        assert.deepStrictEqual(actual[index], object, `object ${index}`),
      );
      assert.strictEqual(actual.length, expected.length);
    }),
  );
});

suite("parseObjects", () => {
  test("covers the text with plain text between objects", () => {
    const nodes = parseObjects("a *b* c", "paragraph");
    assert.deepStrictEqual(
      nodes.map((node) => [node.type, node.begin, node.end]),
      [
        ["plain-text", 0, 2],
        ["bold", 2, 6],
        ["plain-text", 6, 7],
      ],
    );
  });

  test("adds the offset to every position, nested ones included", () => {
    const [bold] = parseObjects("*a /b/*", "paragraph", { offset: 10 });
    assert.deepStrictEqual(
      flattenObjects([bold]).map(({ type, begin, end }) => [type, begin, end]),
      [
        ["bold", 10, 17],
        ["italic", 13, 16],
      ],
    );
  });

  test("honors the restriction of the container", () => {
    assert.deepStrictEqual(types("[[https://x.y][a https://z.w *b*]]"), [
      "link",
      "bold",
    ]);
    assert.deepStrictEqual(
      flattenObjects(parseObjects("*a* [fn:1]", "keyword")).map(
        ({ type }) => type,
      ),
      ["bold"],
    );
  });

  test("links text that names a radio target", () => {
    const objects = flattenObjects(
      parseObjects("See the Radio  Target, not radio targets.", "paragraph", {
        radioTargets: ["radio target"],
      }),
    );
    assert.deepStrictEqual(
      objects.map((object) => [object.type, object.begin, object.end]),
      [["link", 8, 21]],
    );
  });

  test("expands #+LINK abbreviations", () => {
    const [link] = flattenObjects(
      parseObjects("[[gh:org/repo]]", "paragraph", {
        linkAbbreviations: { gh: "https://github.com/%s" },
      }),
    );
    assert.deepStrictEqual(
      link.type === "link" && [link.linkType, link.path],
      ["https", "//github.com/org/repo"],
    );
  });
});
