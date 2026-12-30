import * as assert from "assert";
import * as vscode from "vscode";
import { closeEditors, setting } from "./support/temp-files";

const TEXT = [
  "* A",
  "body a",
  "** A1",
  "needle one",
  "** TODO A2",
  "text 2",
  "* B :work:",
  "body b",
  "* C",
  "** C1",
  "needle two",
  "",
].join("\n");

const open = async (content: string): Promise<vscode.TextEditor> =>
  vscode.window.showTextDocument(
    await vscode.workspace.openTextDocument({ language: "org", content }),
  );

const run = (command: string, ...args: unknown[]) =>
  vscode.commands.executeCommand<boolean>(command, ...args);

const visibleLines = (editor: vscode.TextEditor): number[] =>
  editor.visibleRanges.flatMap(({ start, end }) =>
    Array.from({ length: end.line - start.line + 1 }, (_, index) => start.line + index),
  );

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function assertVisible(editor: vscode.TextEditor, expected: number[], label: string) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && visibleLines(editor).join() !== expected.join()) {
    await sleep(25);
  }
  assert.deepStrictEqual(visibleLines(editor), expected, label);
}

const at = (editor: vscode.TextEditor, line: number, column = 0) => {
  const position = new vscode.Position(line, column);
  editor.selection = new vscode.Selection(position, position);
};

const cursor = ({ selection }: vscode.TextEditor) => [
  selection.active.line,
  selection.active.character,
];

suite("Sparse trees", function () {
  this.timeout(10000);
  teardown(closeEditors);

  test("a regexp tree shows its matches with the headings above them", async () => {
    const editor = await open(TEXT);
    assert.strictEqual(await run("org.occur", "needle"), true);
    await assertVisible(editor, [0, 2, 3, 6, 8, 9, 10, 11], "matches");
  });

  test("the matches can be visited until the text changes", async () => {
    const editor = await open(TEXT);
    await run("org.sparseTree", "/", "needle");
    await run("org.occurNextMatch");
    assert.deepStrictEqual(cursor(editor), [3, 0]);
    await run("org.occurNextMatch");
    assert.deepStrictEqual(cursor(editor), [10, 0]);
    assert.strictEqual(await run("org.occurNextMatch"), false);
    await run("org.occurPreviousMatch");
    assert.deepStrictEqual(cursor(editor), [3, 0]);
    await editor.edit((edit) => edit.insert(new vscode.Position(3, 10), "!"));
    assert.strictEqual(await run("org.occurNextMatch"), false);
    await assertVisible(editor, [0, 2, 3, 6, 8, 9, 10, 11], "the folds stay");
  });

  test("C-c C-c removes the highlights and leaves the folds", async () => {
    const editor = await open(TEXT);
    await run("org.occur", "needle");
    assert.strictEqual(await run("org.ctrlCCtrlC"), true);
    assert.strictEqual(await run("org.occurNextMatch"), false);
    await assertVisible(editor, [0, 2, 3, 6, 8, 9, 10, 11], "still a sparse tree");
    await run("org.occur", "needle");
    assert.strictEqual(await run("org.removeOccurHighlights"), true);
    assert.strictEqual(await run("org.removeOccurHighlights"), false);
  });

  test("TODO and tags trees replace each other", async () => {
    const editor = await open(TEXT);
    await run("org.showTodoTree");
    await assertVisible(editor, [0, 4, 6, 8], "todo");
    await run("org.matchSparseTree", "LEVEL=2-work");
    await assertVisible(editor, [0, 2, 4, 6, 8, 9], "match");
    await run("org.sparseTree", "T", "TODO|DONE");
    await assertVisible(editor, [0, 4, 6, 8], "keywords");
  });

  test("the context setting widens what shows", async () => {
    await setting("showContextDetail", "canonical");
    try {
      const editor = await open(TEXT);
      await run("org.occur", "needle one");
      await assertVisible(editor, [0, 1, 2, 3, 4, 6, 8], "canonical");
    } finally {
      await setting("showContextDetail", undefined);
    }
  });

  test("TAB cycles a heading of a sparse tree on from what it shows", async () => {
    const editor = await open(TEXT);
    await run("org.occur", "needle");
    at(editor, 0);
    await run("org.cycle");
    await assertVisible(editor, [0, 1, 2, 4, 6, 8, 9, 10, 11], "children of A");
    await run("org.cycle");
    await assertVisible(editor, [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11], "subtree of A");
    await run("org.cycle");
    await assertVisible(editor, [0, 6, 8, 9, 10, 11], "A folded");
  });

  test("S-TAB leaves the sparse tree", async () => {
    const editor = await open(TEXT);
    await run("org.occur", "needle");
    await run("org.globalCycle");
    await assertVisible(editor, [0, 6, 8], "overview");
  });

  test("lines added above keep the sparse tree together", async () => {
    const editor = await open(TEXT);
    await run("org.occur", "needle two");
    await assertVisible(editor, [0, 6, 8, 9, 10, 11], "before");
    await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), "#+TITLE: x\n"));
    await assertVisible(editor, [0, 1, 7, 9, 10, 11, 12], "after");
  });

  test("a regular expression that is not one says so and folds nothing", async () => {
    const editor = await open(TEXT);
    assert.strictEqual(await run("org.occur", "a("), false);
    assert.ok(visibleLines(editor).includes(1));
  });
});
