import * as assert from "assert";
import { configOf, createContext } from "../../src/core/edit";
import { todoHighlights } from "../../src/core/highlight";

const highlights = (text: string, config: Record<string, unknown> = {}) => {
  const { src, tree } = createContext(text, { config: configOf(config) });
  const { keywords, doneHeadlines } = todoHighlights(src, tree);
  return {
    keywords: keywords.map(({ start, end, type }) => `${type}:${text.slice(start, end)}`),
    doneHeadlines: doneHeadlines.map(({ start, end }) => text.slice(start, end)),
  };
};

suite("todoHighlights", () => {
  test("finds the default keywords by type", () => {
    assert.deepStrictEqual(highlights("* TODO One\n** DONE Two\n* Three\n"), {
      keywords: ["todo:TODO", "done:DONE"],
      doneHeadlines: ["Two"],
    });
  });

  test("uses the configured keywords, the last one as the done state", () => {
    assert.deepStrictEqual(
      highlights("* NEXT One\n* TODO Two\n* FINISHED Three\n", {
        todoKeywords: ["NEXT", "WAITING", "FINISHED"],
      }),
      { keywords: ["todo:NEXT", "done:FINISHED"], doneHeadlines: ["Three"] },
    );
  });

  test("uses a file's #+TODO line over the settings", () => {
    assert.deepStrictEqual(
      highlights("#+TODO: OPEN | CLOSED CANCELED\n* OPEN One\n* CANCELED Two\n* TODO Three\n"),
      { keywords: ["todo:OPEN", "done:CANCELED"], doneHeadlines: ["Two"] },
    );
  });

  test("ignores look-alike words", () => {
    assert.deepStrictEqual(
      highlights("* TODOS One\n* Buy TODO list\nTODO in a paragraph\n * TODO list item\n"),
      { keywords: [], doneHeadlines: [] },
    );
  });

  test("dims everything after a done keyword up to the end of the text", () => {
    assert.deepStrictEqual(
      highlights("*** DONE [#A] Title   :tag:  \n* DONE\n* DONE   \n").doneHeadlines,
      ["[#A] Title   :tag:"],
    );
  });

  test("gives offsets into the document", () => {
    const text = "intro\n**  TODO Title\n";
    const { src, tree } = createContext(text);
    assert.deepStrictEqual(todoHighlights(src, tree).keywords, [
      { start: 10, end: 14, keyword: "TODO", type: "todo" },
    ]);
  });
});
