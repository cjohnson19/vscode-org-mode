import * as assert from "assert";
import * as vscode from "vscode";

const TEXT = [
  "* A",
  "body a",
  "** A1",
  "text 1",
  "** A2",
  "text 2",
  "* B",
  "body b",
].join("\n");

async function openOrg(content: string): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument({ language: "org", content });
  return vscode.window.showTextDocument(document);
}

const visibleLines = (editor: vscode.TextEditor): number[] =>
  editor.visibleRanges.reduce<number[]>(
    (lines, range) =>
      lines.concat(
        Array.from(
          { length: range.end.line - range.start.line + 1 },
          (_, index) => range.start.line + index,
        ),
      ),
    [],
  );

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function assertVisible(editor: vscode.TextEditor, expected: number[], label: string) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && visibleLines(editor).join() !== expected.join()) {
    await sleep(25);
  }
  assert.deepStrictEqual(visibleLines(editor), expected, label);
}

const at = (editor: vscode.TextEditor, line: number) => {
  const position = new vscode.Position(line, 0);
  editor.selection = new vscode.Selection(position, position);
};

const ALL = [0, 1, 2, 3, 4, 5, 6, 7];

suite("Visibility cycling", function () {
  this.timeout(10000);

  test("TAB on a heading goes FOLDED, CHILDREN, SUBTREE", async () => {
    const editor = await openOrg(TEXT);
    at(editor, 0);
    await assertVisible(editor, ALL, "starts open");
    await vscode.commands.executeCommand("org.cycle");
    await assertVisible(editor, [0, 6, 7], "folded");
    await vscode.commands.executeCommand("org.cycle");
    await assertVisible(editor, [0, 1, 2, 4, 6, 7], "children");
    await vscode.commands.executeCommand("org.cycle");
    await assertVisible(editor, ALL, "subtree");
    await vscode.commands.executeCommand("org.cycle");
    await assertVisible(editor, [0, 6, 7], "folded again");
  });

  test("an open heading folds when the last command was not a cycle", async () => {
    const editor = await openOrg(TEXT);
    at(editor, 0);
    await vscode.commands.executeCommand("org.cycle");
    await vscode.commands.executeCommand("org.cycle");
    await assertVisible(editor, [0, 1, 2, 4, 6, 7], "children");
    editor.selection = new vscode.Selection(0, 2, 0, 2);
    await vscode.commands.executeCommand("org.cycle");
    await assertVisible(editor, [0, 6, 7], "folded, not subtree");
  });

  test("a heading without subheadings goes straight to its subtree", async () => {
    const editor = await openOrg(TEXT);
    at(editor, 6);
    await vscode.commands.executeCommand("org.cycle");
    await assertVisible(editor, [0, 1, 2, 3, 4, 5, 6], "folded");
    await vscode.commands.executeCommand("org.cycle");
    await assertVisible(editor, ALL, "open");
  });

  test("TAB elsewhere reports that it does not apply", async () => {
    const editor = await openOrg(TEXT);
    at(editor, 1);
    assert.strictEqual(await vscode.commands.executeCommand("org.cycle"), false);
    await assertVisible(editor, ALL, "unchanged");
  });

  test("TAB toggles a drawer", async () => {
    const editor = await openOrg("* A\n:LOGBOOK:\nnote\n:END:\ntext");
    at(editor, 1);
    assert.strictEqual(await vscode.commands.executeCommand("org.cycle"), true);
    await assertVisible(editor, [0, 1, 4], "drawer closed");
    await vscode.commands.executeCommand("org.cycle");
    await assertVisible(editor, [0, 1, 2, 3, 4], "drawer open");
  });

  test("S-TAB goes OVERVIEW, CONTENTS, SHOW ALL", async () => {
    const editor = await openOrg(TEXT);
    at(editor, 0);
    await vscode.commands.executeCommand("org.globalCycle");
    await assertVisible(editor, [0, 6], "overview");
    await vscode.commands.executeCommand("org.globalCycle");
    await assertVisible(editor, [0, 1, 2, 4, 6], "contents");
    await vscode.commands.executeCommand("org.globalCycle");
    await assertVisible(editor, ALL, "show all");
    await vscode.commands.executeCommand("org.globalCycle");
    await assertVisible(editor, [0, 6], "overview again");
  });

  test("#+STARTUP: overview folds a file when it is first shown", async () => {
    const editor = await openOrg(`#+STARTUP: overview\n${TEXT}`);
    await assertVisible(editor, [0, 1, 7], "overview");
  });

  test("#+STARTUP: content and a VISIBILITY property", async () => {
    const editor = await openOrg(
      "#+STARTUP: content\n* A\nbody\n** A1\ntext\n* B\n:PROPERTIES:\n:VISIBILITY: folded\n:END:\n** B1\ntext",
    );
    await assertVisible(editor, [0, 1, 2, 3, 5], "content, B folded");
  });
});
