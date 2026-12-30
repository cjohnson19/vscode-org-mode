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

  test("the dispatcher and the export commands are registered", async () => {
    await showOrgText("Text.\n");
    const commands = await vscode.commands.getCommands(true);
    [
      "org.exportDispatch",
      "org.exportHtmlToBuffer",
      "org.exportHtmlToFile",
      "org.exportHtmlToFileAndOpen",
      "org.exportMarkdownToBuffer",
      "org.exportMarkdownToFile",
      "org.exportMarkdownToFileAndOpen",
      "org.exportAsciiToBuffer",
      "org.exportAsciiToFile",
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

  test("exports the body to a new Markdown editor", async () => {
    await showOrgText("#+OPTIONS: toc:nil\n* Heading\nSome *bold* text.\n");
    const markdown = await run("org.exportMarkdownToBuffer", { bodyOnly: true });
    assert.strictEqual(markdown, "\n\n# Heading\n\nSome **bold** text.\n\n");
    const shown = vscode.window.activeTextEditor!.document;
    assert.strictEqual(shown.languageId, "markdown");
    assert.strictEqual(shown.getText(), markdown);
  });

  test("exports a Markdown file beside the document", async () => {
    const editor = await showOrgFile("notes.org", "#+TITLE: My Notes\n\n* First\nBody text.\n");
    const written = await run("org.exportMarkdownToFile");
    assert.strictEqual(
      written,
      path.join(path.dirname(editor.document.uri.fsPath), "notes.md"),
    );
    assert.strictEqual(
      fs.readFileSync(written!, "utf8"),
      [
        "",
        "# Table of Contents",
        "",
        "1.  [First](#org0000001)",
        "",
        "",
        "",
        '<a id="org0000001"></a>',
        "",
        "# First",
        "",
        "Body text.",
        "",
        "",
      ].join("\n"),
    );
  });

  test("exports a Markdown file and opens it in an editor", async () => {
    await showOrgFile("notes.org", "#+OPTIONS: toc:nil\nSome /text/.\n");
    const written = await run("org.exportMarkdownToFileAndOpen");
    assert.strictEqual(path.basename(written!), "notes.md");
    const shown = vscode.window.activeTextEditor!.document;
    assert.strictEqual(shown.uri.fsPath, vscode.Uri.file(written!).fsPath);
    assert.strictEqual(shown.getText(), "Some *text*.\n\n");
  });

  test("the Markdown heading style comes from the settings", async () => {
    const settings = vscode.workspace.getConfiguration("org");
    await settings.update("exportMarkdownHeadlineStyle", "setext", vscode.ConfigurationTarget.Global);
    await settings.update("exportMarkdownToplevelHlevel", 2, vscode.ConfigurationTarget.Global);
    try {
      await showOrgText("#+OPTIONS: toc:nil\n* Heading\nSome *bold* text.\n");
      assert.strictEqual(
        await run("org.exportMarkdownToBuffer", { bodyOnly: true }),
        "\n\nHeading\n-------\n\nSome **bold** text.\n\n",
      );
    } finally {
      await settings.update("exportMarkdownHeadlineStyle", undefined, vscode.ConfigurationTarget.Global);
      await settings.update("exportMarkdownToplevelHlevel", undefined, vscode.ConfigurationTarget.Global);
    }
  });

  const TEXT_SOURCE = "* Heading :tag:\nSome *bold* text and \\alpha.\n\n| a | b |\n|---+---|\n| c | d |\n";
  const TAGGED = `1 Heading${" ".repeat(58)}:tag:`;
  const ASCII_TEXT = [
    TAGGED,
    "=========",
    "",
    "  Some *bold* text and alpha.",
    "",
    "   a  b ",
    "  ------",
    "   c  d ",
    "",
  ].join("\n");
  const UTF8_TEXT = [
    TAGGED,
    "═════════",
    "",
    "  Some *bold* text and α.",
    "",
    "  ━━━━━━",
    "   a  b ",
    "  ──────",
    "   c  d ",
    "  ━━━━━━",
    "",
  ].join("\n");

  test("exports the body to a new plain text editor", async () => {
    await showOrgText(TEXT_SOURCE);
    const text = await run("org.exportAsciiToBuffer", { bodyOnly: true });
    assert.strictEqual(text, ASCII_TEXT);
    const shown = vscode.window.activeTextEditor!.document;
    assert.strictEqual(shown.languageId, "plaintext");
    assert.strictEqual(shown.getText(), text);
  });

  test("plain text export takes the charset it is called with", async () => {
    await showOrgText(TEXT_SOURCE);
    assert.strictEqual(
      await run("org.exportAsciiToBuffer", { bodyOnly: true, charset: "utf-8" }),
      UTF8_TEXT,
    );
  });

  test("exports a plain text file with a title block beside the document", async () => {
    const editor = await showOrgFile("notes.org", "#+TITLE: My Notes\n#+AUTHOR: Ada\n\n* First\nBody text.\n");
    const written = await run("org.exportAsciiToFile");
    assert.strictEqual(
      written,
      path.join(path.dirname(editor.document.uri.fsPath), "notes.txt"),
    );
    assert.strictEqual(
      fs.readFileSync(written!, "utf8"),
      [
        `${" ".repeat(31)}__________`,
        "",
        `${" ".repeat(32)}MY NOTES`,
        "",
        `${" ".repeat(34)}Ada`,
        `${" ".repeat(31)}__________`,
        "",
        "",
        "Table of Contents",
        "_________________",
        "",
        "1. First",
        "",
        "",
        "1 First",
        "=======",
        "",
        "  Body text.",
        "",
      ].join("\n"),
    );
  });

  test("the plain text charset, width and link notes come from the settings", async () => {
    const settings = vscode.workspace.getConfiguration("org");
    const set = (key: string, value: unknown) =>
      settings.update(key, value, vscode.ConfigurationTarget.Global);
    await set("exportAsciiCharset", "utf-8");
    await set("exportAsciiTextWidth", 20);
    await set("exportAsciiLinksToNotes", false);
    try {
      await showOrgText("One two three -- four five six seven. See [[https://orgmode.org][Org]].\n");
      assert.strictEqual(
        await run("org.exportAsciiToBuffer", { bodyOnly: true }),
        "One two three – four\nfive six seven. See\n[Org]\n(<https://orgmode.org>).\n",
      );
    } finally {
      await set("exportAsciiCharset", undefined);
      await set("exportAsciiTextWidth", undefined);
      await set("exportAsciiLinksToNotes", undefined);
    }
  });

  test("an export does not replace the file it comes from", async () => {
    const source = "#+OPTIONS: toc:nil\nSome /text/.\n";
    const editor = await showOrgFile("notes.txt", source);
    await vscode.languages.setTextDocumentLanguage(editor.document, "org");
    const written = await run("org.exportAsciiToFile", { bodyOnly: true });
    assert.strictEqual(path.basename(written!), "notes.txt.txt");
    assert.strictEqual(fs.readFileSync(editor.document.uri.fsPath, "utf8"), source);
  });

  test("exports the subtree at the cursor to Markdown and plain text", async () => {
    const editor = await showOrgFile(
      "notes.org",
      "#+OPTIONS: toc:nil\n* One\nNot this.\n* Two\nOnly *this*.\n",
    );
    const select = async () => {
      const shown = await vscode.window.showTextDocument(editor.document);
      const at = offsetOf(shown, "Only");
      shown.selection = new vscode.Selection(at, at);
    };
    await select();
    assert.strictEqual(
      await run("org.exportMarkdownToBuffer", { subtree: true }),
      "Only **this**.\n\n",
    );
    await select();
    assert.strictEqual(
      await run("org.exportAsciiToBuffer", { subtree: true, bodyOnly: true }),
      "Only *this*.\n",
    );
  });

  test("the dispatcher runs an entry by its keys", async () => {
    const dispatch = (keys: string) => run("org.exportDispatch", { keys, bodyOnly: true });
    await showOrgText("#+OPTIONS: toc:nil\n* Heading\nSome *bold* text.\n");
    assert.strictEqual(await dispatch("mM"), "\n\n# Heading\n\nSome **bold** text.\n\n");
    assert.strictEqual(vscode.window.activeTextEditor!.document.languageId, "markdown");
    await showOrgText(TEXT_SOURCE);
    assert.strictEqual(await dispatch("tA"), ASCII_TEXT);
    await showOrgText(TEXT_SOURCE);
    assert.strictEqual(await dispatch("tL"), ASCII_TEXT);
    await showOrgText(TEXT_SOURCE);
    assert.strictEqual(await dispatch("tU"), UTF8_TEXT);
    await showOrgText(TEXT_SOURCE);
    assert.strictEqual(await dispatch("no such keys"), undefined);
  });

  test("the dispatcher writes Markdown and plain text files", async () => {
    const editor = await showOrgFile("notes.org", "#+OPTIONS: toc:nil\nSome /text/ and \\alpha.\n");
    const directory = path.dirname(editor.document.uri.fsPath);
    const dispatch = async (keys: string) => {
      await vscode.window.showTextDocument(editor.document);
      const written = await run("org.exportDispatch", { keys, bodyOnly: true });
      return [path.relative(directory, written!), fs.readFileSync(written!, "utf8")];
    };
    assert.deepStrictEqual(await dispatch("mm"), ["notes.md", "Some *text* and &alpha;.\n\n"]);
    assert.deepStrictEqual(await dispatch("mo"), ["notes.md", "Some *text* and &alpha;.\n\n"]);
    assert.deepStrictEqual(await dispatch("ta"), ["notes.txt", "Some /text/ and alpha.\n"]);
    assert.deepStrictEqual(await dispatch("tl"), ["notes.txt", "Some /text/ and alpha.\n"]);
    assert.deepStrictEqual(await dispatch("tu"), ["notes.txt", "Some /text/ and α.\n"]);
  });
});
