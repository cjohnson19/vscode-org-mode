import * as assert from "assert";
import * as vscode from "vscode";
import { closeEditors } from "./support/temp-files";

const open = async (content: string, line = 0, column = 0): Promise<vscode.TextEditor> => {
  const document = await vscode.workspace.openTextDocument({ language: "org", content });
  const editor = await vscode.window.showTextDocument(document);
  const position = new vscode.Position(line, column);
  editor.selection = new vscode.Selection(position, position);
  return editor;
};

const run = (command: string, ...args: unknown[]) =>
  vscode.commands.executeCommand<boolean>(command, ...args);

const select = (editor: vscode.TextEditor, from: number, to: number) => {
  editor.selection = new vscode.Selection(from, 0, to, 0);
};

suite("Subtree commands", function () {
  this.timeout(10000);
  teardown(closeEditors);

  test("marking selects the subtree", async () => {
    const editor = await open("* A\n** B\ntext\n* C\n", 2);
    await run("org.markSubtree");
    assert.strictEqual(editor.document.getText(editor.selection), "** B\ntext\n");
    await run("org.markSubtree", 1);
    assert.strictEqual(editor.document.getText(editor.selection), "* A\n** B\ntext\n");
  });

  test("a subtree is cut and pasted at the level of its new place", async () => {
    const editor = await open("* A\n** B\ntext\n* C\n", 1);
    assert.strictEqual(await run("org.cutSubtree"), true);
    assert.strictEqual(await vscode.env.clipboard.readText(), "** B\ntext\n");
    assert.strictEqual(editor.document.getText(), "* A\n* C\n");
    assert.strictEqual(await run("org.pasteSubtree"), true);
    assert.strictEqual(editor.document.getText(), "* A\n* B\ntext\n* C\n");
    await run("org.pasteSubtree", "child");
    assert.strictEqual(editor.document.getText(), "* A\n* B\ntext\n** B\ntext\n* C\n");
  });

  test("below a folded heading a subtree is pasted behind what the fold hides", async () => {
    const editor = await open("* A\n** A1\n* B\n", 0, 3);
    await vscode.env.clipboard.writeText("* X\n");
    await run("org.pasteSubtree");
    assert.strictEqual(editor.document.getText(), "* A\n** X\n** A1\n* B\n");
    await vscode.commands.executeCommand("undo");
    editor.selection = new vscode.Selection(0, 3, 0, 3);
    const folded = new Promise<void>((resolve) => {
      const listener = vscode.window.onDidChangeTextEditorVisibleRanges((event) => {
        if (event.textEditor === editor && event.visibleRanges.length > 1) {
          listener.dispose();
          resolve();
        }
      });
    });
    await vscode.commands.executeCommand("editor.fold", { selectionLines: [0] });
    await folded;
    await run("org.pasteSubtree");
    assert.strictEqual(editor.document.getText(), "* A\n** A1\n* X\n* B\n");
  });

  test("copying takes as many subtrees as asked for and leaves the text", async () => {
    const editor = await open("* A\n* B\n* C\n");
    await run("org.copySubtree", 2);
    assert.strictEqual(await vscode.env.clipboard.readText(), "* A\n* B\n");
    assert.strictEqual(editor.document.getText(), "* A\n* B\n* C\n");
  });

  test("other text is not pasted as a subtree", async () => {
    const editor = await open("* A\n");
    await vscode.env.clipboard.writeText("words");
    await run("org.pasteSubtree");
    assert.strictEqual(editor.document.getText(), "* A\n");
  });

  test("sorting takes the entries below a heading, or the list at an item", async () => {
    const editor = await open("* P\n** b\n** a\n- 2. y\n- 1. x\n");
    await run("org.sort", { key: "a" });
    assert.strictEqual(editor.document.getText(), "* P\n** a\n- 2. y\n- 1. x\n** b\n");
    editor.selection = new vscode.Selection(2, 0, 2, 0);
    await run("org.sort", { key: "a" });
    assert.strictEqual(editor.document.getText(), "* P\n** a\n- 1. x\n- 2. y\n** b\n");
  });

  test("sorting takes the rows in a table", async () => {
    const editor = await open("| n |\n|---|\n| 10 |\n| 9 |\n", 2, 2);
    await run("org.sort", { key: "n" });
    assert.strictEqual(editor.document.getText(), "| n |\n|---|\n| 9 |\n| 10 |\n");
  });

  test("lines turn into headings and items and back", async () => {
    const editor = await open("a\n");
    const text = () => editor.document.getText();
    await run("org.ctrlCStar");
    assert.strictEqual(text(), "* a\n");
    await run("org.ctrlCMinus");
    assert.strictEqual(text(), "- a\n");
    await run("org.toggleItem");
    assert.strictEqual(text(), "a\n");
    await run("org.toggleItem");
    assert.strictEqual(text(), "- a\n");
    await run("org.toggleHeading");
    await run("org.toggleHeading");
    await run("org.toggleHeading", 3);
    assert.strictEqual(text(), "*** a\n");
  });

  test("a drawer goes around the selection", async () => {
    const editor = await open("a\nb\nc\n");
    select(editor, 0, 2);
    await run("org.insertDrawer", "NOTE");
    assert.strictEqual(editor.document.getText(), ":NOTE:\na\nb\n:END:\nc\n");
  });

  test("bullets cycle on C-c - and on the shifted arrows", async () => {
    const editor = await open("- a\n- b\n");
    assert.strictEqual(await run("org.ctrlCMinus"), true);
    assert.strictEqual(editor.document.getText(), "+ a\n+ b\n");
    await run("org.shiftRight");
    assert.strictEqual(editor.document.getText(), "1. a\n2. b\n");
    await run("org.shiftLeft");
    await run("org.cycleListBulletBackward");
    assert.strictEqual(editor.document.getText(), "- a\n- b\n");
    await run("org.cycleListBullet");
    assert.strictEqual(editor.document.getText(), "+ a\n+ b\n");
  });
});
