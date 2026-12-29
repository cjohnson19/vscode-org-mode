import * as assert from "assert";
import { createContext } from "../../src/core/edit";
import { emacsLinkType, linkTargetAt, linkTargets } from "../../src/core/link-targets";
import { oracleCases, unmark } from "./support/oracle";

const follow = (marked: string): string | undefined => {
  const { text, cursor } = unmark(marked);
  return linkTargetAt(createContext(text), cursor)?.target;
};

suite("the link at the cursor agrees with Emacs", () =>
  oracleCases("open-links").forEach((entry) =>
    test(entry.name, () => {
      const target = follow(entry.input);
      if (entry.differs) assert.notStrictEqual(target, entry.value);
      else assert.strictEqual(target, entry.value);
    }),
  ));

suite("links in a document", () => {
  test("each is given once with the range it covers", () => {
    const text = "[[a][b]] <https://c.org> d https://e.org.\n# https://f.org\n";
    assert.deepStrictEqual(
      linkTargets(createContext(text)).map(({ start, end, target }) => [
        text.slice(start, end),
        target,
      ]),
      [
        ["[[a][b]]", "a"],
        ["<https://c.org>", "https://c.org"],
        ["https://e.org", "https://e.org"],
        ["https://f.org", "https://f.org"],
      ],
    );
  });

  test("a link for a chosen application is a link to the file", () =>
    assert.strictEqual(follow("file+sys:a‸.pdf\n"), "file:a.pdf"));

  test("links only Emacs can open are told apart", () => {
    assert.strictEqual(emacsLinkType("elisp:(message)", []), "elisp");
    assert.strictEqual(emacsLinkType("info:org#Links", []), "info");
    assert.strictEqual(emacsLinkType("news:comp.emacs", ["news"]), undefined);
    assert.strictEqual(emacsLinkType("https://a.org", []), undefined);
    assert.strictEqual(emacsLinkType("Time: 10:00", []), undefined);
  });
});
