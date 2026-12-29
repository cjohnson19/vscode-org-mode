import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

/** A directory of its own for a test's files, by its real path, as VS Code reports it. */
export const tempDir = (): string =>
  fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "org-test-")));

export const removeDir = (dir: string): void =>
  fs.rmSync(dir, { recursive: true, force: true });

export const writeFile = (dir: string, name: string, content: string): string => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
};

export const readFile = (file: string): string => fs.readFileSync(file, "utf8");

/** Opens `file` in a tab of its own, which stays open, with the cursor at `offset`. */
export async function openFile(file: string, offset = 0): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  const position = document.positionAt(offset);
  editor.selection = new vscode.Selection(position, position);
  return editor;
}

/** Sets an `org.*` setting for the test host; undefined puts the default back. */
export const setting = (key: string, value: unknown): Thenable<void> =>
  vscode.workspace
    .getConfiguration("org")
    .update(key, value, vscode.ConfigurationTarget.Global);

/** Saves what the tests changed and closes every editor, so nothing asks to be saved. */
export async function closeEditors(): Promise<void> {
  await Promise.all(
    vscode.workspace.textDocuments
      .filter((document) => document.isDirty && !document.isUntitled)
      .map((document) => document.save()),
  );
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
}

/** Accepts the quick pick or input box that a command started just before is about to show. */
export const acceptPicker = (delay = 500): Promise<unknown> =>
  new Promise((resolve) => setTimeout(resolve, delay)).then(() =>
    vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem"),
  );
