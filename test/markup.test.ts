import * as assert from "assert";
import * as vscode from "vscode";

type Action = (
  editor: vscode.TextEditor,
  document: vscode.TextDocument,
) => Promise<void>;

async function inOrgEditor(content: string, action: Action) {
  const document = await vscode.workspace.openTextDocument({ language: "org", content });
  await vscode.window.showTextDocument(document);
  await action(vscode.window.activeTextEditor!, document);
}

const run = (command: string, ...args: unknown[]) =>
  vscode.commands.executeCommand(command, ...args);

suite("Markup", () => {
  test("org.bold without a selection inserts a pair around the cursor", () =>
    inOrgEditor("Some here", async (editor, document) => {
      editor.selection = new vscode.Selection(0, 5, 0, 5);
      await run("org.bold");
      assert.strictEqual(document.getText(), "Some ** here");
      assert.strictEqual(editor.selection.active.character, 6);
    }));

  test("org.bold on bold text leaves it as it is", () =>
    inOrgEditor("Some *text* here", async (editor, document) => {
      editor.selection = new vscode.Selection(0, 5, 0, 11);
      await run("org.bold");
      assert.strictEqual(document.getText(), "Some *text* here");
    }));

  test("org.italic replaces another marker", () =>
    inOrgEditor("Some *text* here", async (editor, document) => {
      editor.selection = new vscode.Selection(0, 5, 0, 11);
      await run("org.italic");
      assert.strictEqual(document.getText(), "Some /text/ here");
    }));

  test("org.strikeThrough separates the markers from the word around them", () =>
    inOrgEditor("unbreakable", async (editor, document) => {
      editor.selection = new vscode.Selection(0, 2, 0, 7);
      await run("org.strikeThrough");
      assert.strictEqual(document.getText(), "un +break+ able");
    }));

  test("org.emphasize takes the marker as an argument, a space to remove", () =>
    inOrgEditor("Some =text= here", async (editor, document) => {
      editor.selection = new vscode.Selection(0, 5, 0, 11);
      await run("org.emphasize", "~");
      assert.strictEqual(document.getText(), "Some ~text~ here");
      editor.selection = new vscode.Selection(0, 5, 0, 11);
      await run("org.emphasize", " ");
      assert.strictEqual(document.getText(), "Some text here");
    }));
});
