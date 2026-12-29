import * as assert from "assert";
import { applyChanges, createContext } from "../../src/core/edit";
import {
  UseId,
  bracketLinks,
  defaultDescription,
  escapeLink,
  insertLink,
  linkAt,
  linkForInsertion,
  linkToHere,
  linksToStore,
  makeLink,
  unescapeLink,
} from "../../src/core/stored-links";
import { MARK, OracleCase, POINT, oracleCases } from "./support/oracle";

type LinkCase = OracleCase & { useId: UseId; org: boolean };

/** A context for text with `‸` at the cursor and, for a selection, `⁁` at its other end. */
const contextOf = (marked: string) => {
  const point = marked.replace(MARK, "").indexOf(POINT);
  const mark = marked.replace(POINT, "").indexOf(MARK);
  const text = marked.replace(POINT, "").replace(MARK, "");
  return createContext(text, {
    cursor: point,
    selection:
      mark === -1
        ? { start: point, end: point }
        : { start: Math.min(point, mark), end: Math.max(point, mark) },
  });
};

suite("stored links agree with Emacs", () =>
  (oracleCases("stored-links") as LinkCase[]).forEach((entry) =>
    test(entry.name, () => {
      const source = {
        path: entry.org ? "/tmp/oracle/notes.org" : "/tmp/oracle/code.js",
        isOrg: entry.org,
      };
      assert.strictEqual(linkToHere(contextOf(entry.input), source, entry.useId), entry.value);
    }),
  ));

suite("link helpers", () => {
  const source = { path: "~/org/notes.org", isOrg: true };

  test("an entry without an id gets one when asked to", () => {
    const ctx = contextOf("* Heading\nbo‸dy\n");
    const { links, changes } = linksToStore(ctx, source, "create", "new-id");
    assert.deepStrictEqual(links, [{ link: "id:new-id", description: "Heading" }]);
    assert.strictEqual(
      applyChanges(ctx.src.text, changes),
      "* Heading\n:PROPERTIES:\n:ID:       new-id\n:END:\nbody\n",
    );
  });

  test("an entry with an id and a custom id stores both links", () => {
    const ctx = contextOf("* Heading\n:PROPERTIES:\n:ID: abc\n:CUSTOM_ID: here\n:END:\n‸\n");
    assert.deepStrictEqual(linksToStore(ctx, source, "useExisting").links, [
      { link: "file:~/org/notes.org::#here", description: "Heading" },
      { link: "id:abc", description: "Heading" },
    ]);
  });

  test("escaping round trips", () => {
    const link = "file:a.org::*Draft [v2] \\[x\\] end\\";
    assert.strictEqual(escapeLink(link), "file:a.org::*Draft \\[v2\\] \\\\\\[x\\\\\\] end\\\\");
    assert.strictEqual(unescapeLink(escapeLink(link)), link);
  });

  test("a description is kept from closing the link", () => {
    assert.strictEqual(makeLink("a", "x]] y]"), "[[a][x]\u200b] y]\u200b]]");
    assert.strictEqual(makeLink("a", "  "), "[[a]]");
  });

  test("a link into the current file keeps only its search", () => {
    assert.strictEqual(
      linkForInsertion("file:~/org/notes.org::*Heading", "/home/me/org/notes.org", "/home/me"),
      "*Heading",
    );
  });

  test("a file below the current directory is named relative to it", () => {
    assert.strictEqual(
      linkForInsertion("file:~/org/sub/b.org::*H", "/home/me/org/notes.org", "/home/me"),
      "file:sub/b.org::*H",
    );
  });

  test("a file elsewhere is named from the home directory", () => {
    assert.strictEqual(
      linkForInsertion("file:/home/me/other/b.org", "/home/me/org/notes.org", "/home/me"),
      "file:~/other/b.org",
    );
    assert.strictEqual(linkForInsertion("id:abc", "/home/me/org/notes.org", "/home/me"), "id:abc");
  });

  test("the link under the cursor is found with its parts", () => {
    const ctx = contextOf("see [[file:a.org::\\[x\\]][the ‸file]] and <https://example.com>\n");
    assert.deepStrictEqual(linkAt(ctx), {
      start: 4,
      end: 35,
      link: "file:a.org::[x]",
      description: "the file",
    });
    assert.strictEqual(defaultDescription(ctx), "the file");
    assert.strictEqual(linkAt(contextOf("see <https://exa‸mple.com> now"))?.link, "https://example.com");
    assert.strictEqual(linkAt(contextOf("see https://exa‸mple.com/a. Now"))?.link, "https://example.com/a");
    assert.strictEqual(linkAt(contextOf("no ‸link here")), null);
  });

  test("inserting replaces the link under the cursor", () => {
    const ctx = contextOf("see [[old][te‸xt]] now");
    const result = insertLink(ctx, "new", "label");
    assert.strictEqual(applyChanges(ctx.src.text, result.changes), "see [[new][label]] now");
    assert.strictEqual(result.cursor, 18);
  });

  test("inserting replaces the selection, which is the default description", () => {
    const ctx = contextOf("see ⁁this‸ now");
    assert.strictEqual(defaultDescription(ctx), "this");
    const result = insertLink(ctx, "https://example.com", "this");
    assert.strictEqual(
      applyChanges(ctx.src.text, result.changes),
      "see [[https://example.com][this]] now",
    );
  });
});

suite("descriptive link display", () => {
  test("a link shows its description, or its target when it has none", () => {
    const text = "a [[file:x.org::\\[1\\]][see x]] b [[target]] c";
    const shown = bracketLinks(text).map(({ start, end, shownStart, shownEnd }) => [
      text.slice(start, end),
      text.slice(shownStart, shownEnd),
    ]);
    assert.deepStrictEqual(shown, [
      ["[[file:x.org::\\[1\\]][see x]]", "see x"],
      ["[[target]]", "target"],
    ]);
  });
});
