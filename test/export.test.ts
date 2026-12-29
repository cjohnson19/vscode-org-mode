import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

async function showOrgText(content: string): Promise<vscode.TextEditor> {
  await vscode.extensions.getExtension("vscode-org-mode.org-mode")!.activate();
  const document = await vscode.workspace.openTextDocument({ language: "org", content });
  return vscode.window.showTextDocument(document);
}

async function showOrgFile(name: string, content: string): Promise<vscode.TextEditor> {
  await vscode.extensions.getExtension("vscode-org-mode.org-mode")!.activate();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "org-export-test-"));
  const file = path.join(directory, name);
  fs.writeFileSync(file, content);
  return vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
}

const run = (command: string, scope: object = {}): Thenable<string | undefined> =>
  vscode.commands.executeCommand<string | undefined>(command, scope);

const offsetOf = (editor: vscode.TextEditor, needle: string): vscode.Position =>
  editor.document.positionAt(editor.document.getText().indexOf(needle));

suite("Export commands", () => {
  teardown(() => vscode.commands.executeCommand("workbench.action.closeAllEditors"));

  test("the dispatcher and the HTML commands are registered", async () => {
    await showOrgText("Text.\n");
    const commands = await vscode.commands.getCommands(true);
    [
      "org.exportDispatch",
      "org.exportHtmlToBuffer",
      "org.exportHtmlToFile",
      "org.exportHtmlToFileAndOpen",
    ].forEach((id) => assert.ok(commands.includes(id), id));
  });

  test("exports the body to a new HTML editor", async () => {
    await showOrgText("Some *bold* text.\n");
    const html = await run("org.exportHtmlToBuffer", { bodyOnly: true });
    assert.strictEqual(html, "<p>\nSome <b>bold</b> text.\n</p>\n");
    const shown = vscode.window.activeTextEditor!.document;
    assert.strictEqual(shown.languageId, "html");
    assert.strictEqual(shown.getText(), html);
  });

  test("exports a whole page beside the file", async () => {
    const editor = await showOrgFile(
      "notes.org",
      "#+TITLE: My Notes\n\n* First\nBody of {{{input-file}}}.\n",
    );
    const written = await run("org.exportHtmlToFile");
    assert.strictEqual(
      written,
      path.join(path.dirname(editor.document.uri.fsPath), "notes.html"),
    );
    const html = fs.readFileSync(written!, "utf8");
    assert.ok(html.includes("<title>My Notes</title>"), "title");
    assert.ok(html.includes('<h1 class="title">My Notes</h1>'), "heading");
    assert.ok(html.includes("Body of notes.org."), "input file");
    assert.ok(html.trimEnd().endsWith("</html>"), "page");
  });

  test("exports the subtree at the cursor under its own file name", async () => {
    const editor = await showOrgFile(
      "notes.org",
      [
        "* First",
        "Not exported.",
        "* Second",
        ":PROPERTIES:",
        ":EXPORT_FILE_NAME: second-part",
        ":END:",
        "Only this.",
        "",
      ].join("\n"),
    );
    const at = offsetOf(editor, "Only this");
    editor.selection = new vscode.Selection(at, at);
    const written = await run("org.exportHtmlToFile", { subtree: true, bodyOnly: true });
    assert.strictEqual(path.basename(written!), "second-part.html");
    assert.strictEqual(fs.readFileSync(written!, "utf8"), "<p>\nOnly this.\n</p>\n");
  });

  test("visible only leaves out what is folded", async () => {
    const editor = await showOrgText("* One\nFolded away.\n* Two\nShown.\n");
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
    const html = await run("org.exportHtmlToBuffer", { bodyOnly: true, visibleOnly: true });
    assert.ok(!html!.includes("Folded away."), html);
    assert.ok(html!.includes("One") && html!.includes("Shown."), html);
  });

  test("a setup file beside the document is read", async () => {
    const editor = await showOrgFile("main.org", "#+SETUPFILE: setup.org\n{{{greeting}}}\n");
    fs.writeFileSync(
      path.join(path.dirname(editor.document.uri.fsPath), "setup.org"),
      "#+MACRO: greeting Hello\n",
    );
    const html = await run("org.exportHtmlToBuffer", { bodyOnly: true });
    assert.strictEqual(html, "<p>\nHello\n</p>\n");
  });

  test("an export that Org aborts writes nothing", async () => {
    const editor = await showOrgFile("broken.org", "See [[no such target]].\n");
    assert.strictEqual(await run("org.exportHtmlToFile"), undefined);
    assert.ok(
      !fs.existsSync(path.join(path.dirname(editor.document.uri.fsPath), "broken.html")),
    );
  });

  test("the author comes from the settings", async () => {
    const settings = vscode.workspace.getConfiguration("org");
    await settings.update("exportAuthor", "Ada", vscode.ConfigurationTarget.Global);
    try {
      await showOrgText("Text.\n");
      const html = await run("org.exportHtmlToBuffer");
      assert.ok(html!.includes('<meta name="author" content="Ada" />'), "meta");
      assert.ok(html!.includes('<p class="author">Author: Ada</p>'), "postamble");
    } finally {
      await settings.update("exportAuthor", undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
