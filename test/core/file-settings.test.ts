import * as assert from "assert";
import { configOf } from "../../src/core/config";
import { fileSettings } from "../../src/core/file-settings";
import { parseOrg } from "../../src/core/parse";
import { Headline } from "../../src/core/element-types";
import { flattenElements } from "../../src/core/traverse";

const settings = (text: string, config = {}, setupLines = []) =>
  fileSettings(parseOrg(text, { setupLines }), configOf(config), setupLines);

suite("fileSettings", () => {
  test("defaults come from the editor's settings", () => {
    const result = settings("* A\n", { todoKeywords: ["TODO", "NEXT", "|", "DONE", "DROPPED"] });
    assert.deepStrictEqual(result.todo.all, ["TODO", "NEXT", "DONE", "DROPPED"]);
    assert.deepStrictEqual(result.todo.done, ["DONE", "DROPPED"]);
    assert.deepStrictEqual(result.priorities, { highest: "A", lowest: "C", default: "B" });
    assert.deepStrictEqual(result.tags, []);
    assert.strictEqual(result.category, null);
  });

  test("#+TODO lines replace the configured keywords and keep keys and logging", () => {
    const { todo } = settings(
      "#+TODO: TODO(t) WAIT(w@/!) | DONE(d!)\n#+TYP_TODO: Fred Sara | Finished\n",
    );
    assert.deepStrictEqual(todo.all, ["Fred", "Sara", "Finished", "TODO", "WAIT", "DONE"]);
    assert.deepStrictEqual(todo.done, ["Finished", "DONE"]);
    assert.deepStrictEqual(
      todo.sequences.map(({ type }) => type),
      ["type", "sequence"],
    );
    assert.deepStrictEqual(todo.sequences[1].keywords[1], {
      name: "WAIT",
      fastKey: "w",
      logging: "@/!",
    });
  });

  test("tags, file tags, priorities, properties, category, archive and links", () => {
    const result = settings(
      [
        "#+TAGS: @work(w) @home(h) { laptop pc } errand",
        "#+FILETAGS: :project:alpha:",
        "#+PRIORITIES: 1 5 3",
        "#+PROPERTY: Effort_ALL 0:10 0:30",
        "#+PROPERTY: header-args :results output",
        "#+PROPERTY: header-args+ :exports both",
        "#+CATEGORY: Home",
        "#+ARCHIVE: archive.org::* Old",
        "#+LINK: gh https://github.com/%s",
        "#+STARTUP: overview logdone",
        "",
      ].join("\n"),
    );
    assert.deepStrictEqual(
      result.tags.map(({ name }) => name),
      ["@work", "@home", "laptop", "pc", "errand"],
    );
    assert.strictEqual(result.tags[0].fastKey, "w");
    assert.deepStrictEqual(result.filetags, ["project", "alpha"]);
    assert.deepStrictEqual(result.priorities, { highest: "1", lowest: "5", default: "3" });
    assert.deepStrictEqual(result.properties, {
      Effort_ALL: "0:10 0:30",
      "header-args": ":results output :exports both",
    });
    assert.strictEqual(result.category, "Home");
    assert.strictEqual(result.archive, "archive.org::* Old");
    assert.deepStrictEqual(result.links, { gh: "https://github.com/%s" });
    assert.deepStrictEqual(result.startup, ["overview", "logdone"]);
  });

  test("setup file lines count as the file's own", () => {
    const setupLines = [
      { key: "TODO", value: "OPEN | CLOSED" },
      { key: "CATEGORY", value: "Shared" },
    ];
    const text = "#+TODO: TODO | DONE\n* OPEN a\n* DONE b\n";
    const result = settings(text, {}, setupLines);
    assert.deepStrictEqual(result.todo.all, ["OPEN", "CLOSED", "TODO", "DONE"]);
    assert.strictEqual(result.category, "Shared");
    const headlines = flattenElements(parseOrg(text, { setupLines })).filter(
      (element): element is Headline => element.type === "headline",
    );
    assert.deepStrictEqual(
      headlines.map(({ todoKeyword, todoType }) => [todoKeyword, todoType]),
      [
        ["OPEN", "todo"],
        ["DONE", "done"],
      ],
    );
  });
});
