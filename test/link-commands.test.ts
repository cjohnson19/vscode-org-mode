import * as assert from "assert";
import * as vscode from "vscode";
import { abbreviatePath } from "../src/link-commands";
import { openLink } from "../src/link-functions";
import { concealedLinks } from "../src/link-display";
import {
  acceptPicker,
  closeEditors,
  openFile,
  removeDir,
  setting,
  tempDir,
  writeFile,
} from "./support/temp-files";

suite("Link commands", () => {
  const state = { dir: "" };
  setup(() => {
    state.dir = tempDir();
  });
  teardown(async () => {
    await closeEditors();
    await setting("storeLinkUseId", undefined);
    removeDir(state.dir);
  });

  const insertLast = (): Thenable<unknown> =>
    vscode.commands.executeCommand("org.insertLastStoredLink");

  test("a stored link to a heading is inserted in another file", async () => {
    const source = writeFile(state.dir, "source.org", "* TODO Heading [1/2] :tag:\nbody\n");
    const other = writeFile(state.dir, "other.org", "see \n");
    await openFile(source, 30);
    assert.deepStrictEqual(await vscode.commands.executeCommand("org.storeLink"), {
      link: `file:${abbreviatePath(source)}::*Heading`,
      description: "Heading",
    });
    const editor = await openFile(other, "see ".length);
    assert.strictEqual(await insertLast(), true);
    assert.strictEqual(
      editor.document.getText(),
      "see [[file:source.org::*Heading][Heading]]\n\n",
    );
    assert.strictEqual(await insertLast(), false);
  });

  test("a stored link into the same file keeps only its search", async () => {
    const file = writeFile(state.dir, "notes.org", "* Heading\nbody\n* Other\n");
    const editor = await openFile(file);
    await vscode.commands.executeCommand("org.storeLink");
    const end = editor.document.positionAt(editor.document.getText().length);
    editor.selection = new vscode.Selection(end, end);
    await insertLast();
    assert.strictEqual(
      editor.document.getText(),
      "* Heading\nbody\n* Other\n[[*Heading][Heading]]\n",
    );
  });

  test("a link is stored from a file that is not Org", async () => {
    const source = writeFile(state.dir, "code.js", "function f() {\n  return 1;\n}\n");
    await openFile(source, "function f() {\n  ret".length);
    assert.deepStrictEqual(await vscode.commands.executeCommand("org.storeLink"), {
      link: `file:${abbreviatePath(source)}::return 1;`,
      description: null,
    });
    const editor = await openFile(writeFile(state.dir, "notes.org", ""));
    await insertLast();
    assert.strictEqual(editor.document.getText(), "[[file:code.js::return 1;]]\n");
  });

  test("an entry with an ID is stored by it, and the link leads back", async () => {
    const source = writeFile(
      state.dir,
      "source.org",
      "* First\n* Second\n:PROPERTIES:\n:ID: 7c1f-test-id\n:END:\nbody\n",
    );
    await openFile(source, "* First\n* Sec".length);
    assert.deepStrictEqual(await vscode.commands.executeCommand("org.storeLink"), {
      link: "id:7c1f-test-id",
      description: "Second",
    });
    const editor = await openFile(writeFile(state.dir, "other.org", ""));
    await insertLast();
    assert.strictEqual(editor.document.getText(), "[[id:7c1f-test-id][Second]]\n");
    await openLink(editor, undefined as unknown as vscode.TextEditorEdit, "id:7c1f-test-id");
    const active = vscode.window.activeTextEditor;
    assert.strictEqual(active?.document.uri.fsPath, source);
    assert.strictEqual(active?.selection.active.line, 1);
  });

  test("an entry gets an ID when links are to be made by ID", async () => {
    await setting("storeLinkUseId", "create");
    const editor = await openFile(writeFile(state.dir, "notes.org", "* Heading\n"));
    const stored = await vscode.commands.executeCommand<{ link: string }>("org.storeLink");
    const id = /^id:(.+)$/.exec(stored.link)?.[1];
    assert.ok(id);
    assert.strictEqual(
      editor.document.getText(),
      `* Heading\n:PROPERTIES:\n:ID:       ${id}\n:END:\n`,
    );
    await insertLast();
  });

  test("inserting a link replaces the one under the cursor", async () => {
    const file = writeFile(state.dir, "notes.org", "see [[old][text]] now\n");
    const editor = await openFile(file, "see [[ol".length);
    await vscode.commands.executeCommand("org.insertLink", "https://example.com/a[1]", "site");
    assert.strictEqual(
      editor.document.getText(),
      "see [[https://example.com/a\\[1\\]][site]] now\n",
    );
  });

  test("a stored link is picked and described when inserting", async () => {
    const source = writeFile(state.dir, "source.org", "* Heading\n");
    await openFile(source);
    await vscode.commands.executeCommand("org.storeLink");
    const editor = await openFile(writeFile(state.dir, "notes.org", "see \n"), "see ".length);
    const inserted = vscode.commands.executeCommand("org.insertLink");
    await acceptPicker();
    await acceptPicker();
    assert.strictEqual(await inserted, true);
    assert.strictEqual(editor.document.getText(), "see [[file:source.org::*Heading][Heading]]\n");
    assert.strictEqual(await insertLast(), false);
  });

  test("inserting a link wraps the selection", async () => {
    const editor = await openFile(writeFile(state.dir, "notes.org", "see this now\n"));
    editor.selection = new vscode.Selection(0, 4, 0, 8);
    await vscode.commands.executeCommand("org.insertLink", `file:${state.dir}/b.org`, "this");
    assert.strictEqual(editor.document.getText(), "see [[file:b.org][this]] now\n");
  });

  test("links show by description except under the cursor", async () => {
    const text = "a [[target][shown]] b [[plain]] c\n";
    const editor = await openFile(writeFile(state.dir, "notes.org", text));
    const shown = (): string[] =>
      concealedLinks(editor, true).map((link) => text.slice(link.shownStart, link.shownEnd));
    assert.deepStrictEqual(shown(), ["shown", "plain"]);
    editor.selection = new vscode.Selection(0, 5, 0, 5);
    assert.deepStrictEqual(shown(), ["plain"]);
    assert.deepStrictEqual(concealedLinks(editor, false), []);
    assert.strictEqual(await vscode.commands.executeCommand("org.toggleLinkDisplay"), false);
    assert.strictEqual(await vscode.commands.executeCommand("org.toggleLinkDisplay"), true);
  });
});
