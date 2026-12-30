import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";
import { askForNote } from "../src/log-notes";
import {
  closeEditors,
  openFile,
  readFile,
  removeDir,
  setting,
  tempDir,
  writeFile,
} from "./support/temp-files";

const run = (command: string, ...args: unknown[]) =>
  vscode.commands.executeCommand(command, ...args);

const active = (): vscode.TextEditor => {
  const editor = vscode.window.activeTextEditor;
  assert.ok(editor, "no active editor");
  return editor;
};

const inNoteEditor = (): boolean =>
  active().document.isUntitled &&
  active().document.getText().startsWith("# Insert note for ");

const type = async (text: string): Promise<void> => {
  const editor = active();
  assert.ok(inNoteEditor(), "no note editor");
  await editor.edit((builder) => builder.insert(editor.selection.active, text));
};

const STAMP = /\[\d{4}-\d\d-\d\d \w{3} \d\d:\d\d\]/g;

const withoutTimes = (text: string): string => text.replace(STAMP, "[now]");

suite("Notes and repeating tasks", function () {
  this.timeout(30000);
  const dir = tempDir();
  let count = 0;

  const open = (content: string, offset = 0): Promise<vscode.TextEditor> => {
    count += 1;
    return openFile(writeFile(dir, `note-${count}.org`, content), offset);
  };

  suiteSetup(async () => {
    await vscode.extensions.getExtension("vscode-org-mode.org-mode")!.activate();
  });

  teardown(closeEditors);

  suiteTeardown(() => removeDir(dir));

  test("org.addNote takes a note in an editor and org.noteFinish stores it", async () => {
    const { document } = await open("* Task\nbody\n", 8);
    await run("org.addNote");
    await type("first\nsecond");
    assert.strictEqual(document.getText(), "* Task\nbody\n");
    await run("org.noteFinish");
    assert.strictEqual(active().document, document);
    assert.strictEqual(
      withoutTimes(document.getText()),
      "* Task\n- Note taken on [now] \\\\\n  first\n  second\nbody\n",
    );
  });

  test("a note goes to its entry when the file was edited meanwhile", async () => {
    const { document } = await open("* A\n* B\n", 4);
    await run("org.addNote");
    await type("late");
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), "* New\ntext\n");
    await vscode.workspace.applyEdit(edit);
    await run("org.noteFinish");
    assert.strictEqual(
      withoutTimes(document.getText()),
      "* New\ntext\n* A\n* B\n- Note taken on [now] \\\\\n  late\n",
    );
  });

  test("org.noteAbort stores nothing", async () => {
    const { document } = await open("* Task\n");
    await run("org.addNote");
    await type("unwanted");
    await run("org.noteAbort");
    assert.strictEqual(active().document, document);
    assert.strictEqual(document.getText(), "* Task\n");
  });

  test("a note goes to its file when that was renamed meanwhile", async () => {
    const { document } = await open("* Task\n");
    await run("org.addNote");
    await type("moved");
    const renamed = vscode.Uri.file(path.join(dir, "note-renamed.org"));
    const rename = new vscode.WorkspaceEdit();
    rename.renameFile(document.uri, renamed);
    assert.ok(await vscode.workspace.applyEdit(rename));
    await vscode.window.showTextDocument(
      vscode.workspace.textDocuments.find((other) => other.isUntitled)!,
    );
    await run("org.noteFinish");
    assert.strictEqual(
      withoutTimes(readFile(renamed.fsPath)),
      "* Task\n- Note taken on [now] \\\\\n  moved\n",
    );
  });

  test("a note whose file is gone stays in its editor", async () => {
    await askForNote(vscode.Uri.file(path.join(dir, "never-there.org")), {
      purpose: "note",
      state: null,
      previous: null,
      time: { year: 2027, month: 1, day: 5, hour: 9, minute: 5 },
      how: "note",
      at: 0,
    });
    await type("kept");
    assert.strictEqual(await run("org.noteFinish"), true);
    assert.ok(inNoteEditor());
    assert.ok(active().document.getText().endsWith("kept"));
    await run("org.noteAbort");
  });

  test("org.todoWithNote asks for a note on the state change, and C-c C-c stores it", async () => {
    const { document } = await open("* TODO Task\n");
    await run("org.todoWithNote");
    assert.strictEqual(document.getText(), "* DONE Task\n");
    await type("why");
    await run("org.ctrlCCtrlC");
    assert.strictEqual(
      withoutTimes(document.getText()),
      '* DONE Task\n- State "DONE"       from "TODO"       [now] \\\\\n  why\n',
    );
  });

  test("org.todo logs a state change with the time only without asking", async () => {
    const { document } = await open("#+TODO: TODO | DONE(!)\n* TODO Task\n", 25);
    await run("org.todo");
    assert.strictEqual(active().document, document);
    assert.strictEqual(
      withoutTimes(document.getText()),
      '#+TODO: TODO | DONE(!)\n* DONE Task\n- State "DONE"       from "TODO"       [now]\n',
    );
  });

  test("org.todo starts a repeating task over", async () => {
    const { document } = await open("* TODO Task\nSCHEDULED: <2020-01-06 Mon +1w>\n");
    await run("org.todo");
    assert.strictEqual(
      withoutTimes(document.getText()),
      "* TODO Task\nSCHEDULED: <2020-01-13 Mon +1w>\n" +
        ":PROPERTIES:\n:LAST_REPEAT: [now]\n:END:\n" +
        '- State "DONE"       from "TODO"       [now]\n',
    );
  });

  test("org.todoCancelRepeater ends a repeating task", async () => {
    const { document } = await open("* TODO Task\nSCHEDULED: <2020-01-06 Mon +1w>\n");
    await run("org.todoCancelRepeater");
    assert.strictEqual(
      document.getText(),
      "* DONE Task\nSCHEDULED: <2020-01-06 Mon +0w>\n",
    );
  });

  test("org.schedule asks for a note under org.logReschedule", async () => {
    await setting("logReschedule", "note");
    try {
      const { document } = await open("* Task\nSCHEDULED: <2020-01-06 Mon>\n");
      await run("org.schedule", { input: "2020-01-08" });
      await type("busy");
      await run("org.noteFinish");
      assert.strictEqual(
        withoutTimes(document.getText()),
        "* Task\nSCHEDULED: <2020-01-08 Wed>\n" +
          '- Rescheduled from "[2020-01-06 Mon]" on [now] \\\\\n  busy\n',
      );
    } finally {
      await setting("logReschedule", undefined);
    }
  });

  test("clocking in elsewhere asks for the note on the clock that stops", async () => {
    await setting("logNoteClockOut", true);
    try {
      const first = await open("* First\n");
      await run("org.clockin");
      const second = await open("* Second\n");
      await run("org.clockin");
      assert.match(second.document.getText(), /^\* Second\n:LOGBOOK:\nCLOCK: \[[^\]]*\]\n/);
      await type("work");
      await run("org.noteFinish");
      assert.match(first.document.getText(), /=> +0:00\n- work\n:END:\n$/);
      await vscode.window.showTextDocument(second.document);
      await run("org.clockCancel");
    } finally {
      await setting("logNoteClockOut", undefined);
    }
  });

  test("org.agendaTodo repeats a task and asks for its note", async () => {
    const file = writeFile(
      dir,
      "agenda.org",
      "#+STARTUP: lognoterepeat\n* TODO Water plants\nDEADLINE: <2020-01-06 Mon +1m>\n",
    );
    await setting("agendaFiles", [file]);
    try {
      await run("org.todoList");
      const editor = active();
      const line = editor.document
        .getText()
        .split("\n")
        .findIndex((text) => text.includes("Water plants"));
      editor.selection = new vscode.Selection(line, 0, line, 0);
      await run("org.agendaTodo");
      const repeated =
        "#+STARTUP: lognoterepeat\n* TODO Water plants\nDEADLINE: <2020-02-06 Thu +1m>\n" +
        ":PROPERTIES:\n:LAST_REPEAT: [now]\n:END:\n";
      assert.strictEqual(withoutTimes(readFile(file)), repeated);
      await type("done");
      await run("org.noteFinish");
      assert.strictEqual(active().document.uri.scheme, "org-agenda");
      assert.strictEqual(
        withoutTimes(readFile(file)),
        repeated + '- State "DONE"       from "TODO"       [now] \\\\\n  done\n',
      );
    } finally {
      await setting("agendaFiles", undefined);
    }
  });
});
