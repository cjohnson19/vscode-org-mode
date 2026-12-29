import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { CaptureTemplate } from "../src/capture-commands";
import { abbreviatePath } from "../src/link-commands";
import {
  acceptPicker,
  closeEditors,
  openFile,
  readFile,
  removeDir,
  setting,
  tempDir,
  writeFile,
} from "./support/temp-files";

suite("Capture", () => {
  const state = { dir: "" };
  const useTemplates = (templates: CaptureTemplate[]): Thenable<void> =>
    setting("captureTemplates", templates);
  const capture = (key: string): Thenable<unknown> =>
    vscode.commands.executeCommand("org.capture", key);

  setup(async () => {
    state.dir = tempDir();
    await setting("directory", state.dir);
  });
  teardown(async () => {
    await closeEditors();
    await setting("captureTemplates", undefined);
    await setting("directory", undefined);
    await setting("defaultNotesFile", undefined);
    removeDir(state.dir);
  });

  test("an immediate capture files under a headline of a new file", async () => {
    await useTemplates([
      {
        key: "t",
        type: "entry",
        target: { type: "file+headline", file: "inbox.org", headline: "Tasks" },
        template: "* TODO Buy milk",
        immediateFinish: true,
      },
    ]);
    await closeEditors();
    assert.strictEqual(await capture("t"), true);
    assert.strictEqual(await capture("t"), true);
    assert.strictEqual(
      readFile(path.join(state.dir, "inbox.org")),
      "* Tasks\n** TODO Buy milk\n** TODO Buy milk\n",
    );
  });

  test("the template is picked from the list of templates", async () => {
    const immediate = (key: string, text: string): CaptureTemplate => ({
      key,
      description: text,
      target: { type: "file", file: "inbox.org" },
      template: `* ${text}`,
      immediateFinish: true,
    });
    await useTemplates([immediate("a", "First"), immediate("b", "Second")]);
    const captured = vscode.commands.executeCommand("org.capture");
    await acceptPicker();
    assert.strictEqual(await captured, true);
    assert.strictEqual(readFile(path.join(state.dir, "inbox.org")), "* First\n");
  });

  test("the template takes its link and text from where capture starts", async () => {
    const source = writeFile(state.dir, "source.org", "* Heading\nsome words here\n");
    const inbox = writeFile(state.dir, "inbox.org", "* Old\n");
    await useTemplates([
      {
        key: "n",
        target: { type: "file", file: inbox },
        template: "* Note on %f\n%i\n%a",
        immediateFinish: true,
        prepend: true,
      },
    ]);
    const editor = await openFile(source);
    const { document } = editor;
    editor.selection = new vscode.Selection(document.positionAt(15), document.positionAt(20));
    await capture("n");
    assert.strictEqual(
      readFile(inbox),
      `* Note on source.org\nwords\n[[file:${abbreviatePath(source)}::words]]\n* Old\n`,
    );
  });

  test("other types go where Org puts them", async () => {
    const log = writeFile(state.dir, "log.org", "* Log\n| a | b |\n|---+---|\n* List\n- one\n");
    await setting("defaultNotesFile", "log.org");
    await useTemplates([
      {
        key: "r",
        type: "table-line",
        target: { type: "file+headline", headline: "Log" },
        template: "| new row | 1 |",
        immediateFinish: true,
      },
      {
        key: "i",
        type: "checkitem",
        target: { type: "file+olp", olp: ["List"] },
        template: "- [ ] two",
        immediateFinish: true,
      },
    ]);
    await capture("r");
    await capture("i");
    assert.strictEqual(
      readFile(log),
      "* Log\n| a       | b |\n|---------+---|\n| new row | 1 |\n* List\n- one\n- [ ] two\n",
    );
  });

  test("a capture is edited, then finalized", async () => {
    const inbox = writeFile(state.dir, "inbox.org", "* Tasks\n");
    await useTemplates([
      {
        key: "t",
        target: { type: "file+headline", file: "inbox.org", headline: "Tasks" },
        template: "* TODO %?\n  body",
      },
    ]);
    assert.strictEqual(await capture("t"), true);
    const editor = vscode.window.activeTextEditor;
    assert.ok(editor);
    assert.strictEqual(editor.document.isUntitled, true);
    assert.strictEqual(editor.document.languageId, "org");
    assert.strictEqual(editor.document.getText(), "* TODO \n  body\n");
    assert.strictEqual(editor.document.offsetAt(editor.selection.active), "* TODO ".length);
    await editor.edit((builder) => builder.insert(editor.selection.active, "Call back"));
    assert.strictEqual(await vscode.commands.executeCommand("org.captureFinalize"), true);
    assert.strictEqual(readFile(inbox), "* Tasks\n** TODO Call back\n  body\n");
    assert.ok(!vscode.workspace.textDocuments.some((document) => document === editor.document && !document.isClosed));
  });

  test("an aborted capture files nothing", async () => {
    await useTemplates([
      { key: "t", target: { type: "file", file: "inbox.org" }, template: "* Draft %?" },
    ]);
    await capture("t");
    assert.strictEqual(await vscode.commands.executeCommand("org.captureAbort"), true);
    assert.strictEqual(fs.existsSync(path.join(state.dir, "inbox.org")), false);
    assert.strictEqual(await vscode.commands.executeCommand("org.captureFinalize"), false);
  });

  test("a capture that cannot be filed stays open", async () => {
    await useTemplates([
      { key: "t", target: { type: "file", file: "inbox.org" }, template: "not an entry %?" },
    ]);
    await capture("t");
    assert.strictEqual(await vscode.commands.executeCommand("org.captureFinalize"), false);
    assert.strictEqual(vscode.window.activeTextEditor?.document.getText(), "not an entry \n");
    await vscode.commands.executeCommand("org.captureAbort");
  });

  test("with no templates set there is Org's task template", async () => {
    await setting("defaultNotesFile", "notes.org");
    await closeEditors();
    await capture("t");
    const text = vscode.window.activeTextEditor?.document.getText() ?? "";
    assert.ok(/^\* TODO \n {2}\[\d{4}-\d\d-\d\d \w{3}\]\n$/.test(text), text);
    await vscode.commands.executeCommand("org.captureFinalize");
    assert.ok(
      /^\* Tasks\n\*\* TODO \n {2}\[\d{4}-\d\d-\d\d \w{3}\]\n$/.test(
        readFile(path.join(state.dir, "notes.org")),
      ),
    );
  });
});
