import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";
import { clockStatusText, restoreClock } from "../src/clock-commands";
import {
  clockHistory,
  dropClock,
  setClockHistory,
  trackedClock,
} from "../src/clock-state";
import { shownClockTotals } from "../src/clock-totals";
import {
  acceptPicker,
  closeEditors,
  openFile,
  removeDir,
  setting,
  tempDir,
  writeFile,
} from "./support/temp-files";

const run = (id: string, argument?: unknown) =>
  vscode.commands.executeCommand(id, argument);

/** Opens `content` as an Org document that has no file, with the cursor at `offset`. */
async function openText(content: string, offset = 0): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument({ language: "org", content });
  const editor = await vscode.window.showTextDocument(document);
  const position = document.positionAt(offset);
  editor.selection = new vscode.Selection(position, position);
  return editor;
}

/** Waits for what an event of the editor brings about, which may arrive a moment after the edit that caused it. */
const eventually = async (holds: () => boolean, tries = 40): Promise<boolean> => {
  if (holds() || tries === 0) return holds();
  await new Promise((resolve) => setTimeout(resolve, 50));
  return eventually(holds, tries - 1);
};

const STAMP = String.raw`\[\d{4}-\d\d-\d\d \w+ \d\d:\d\d\]`;
const OPEN = new RegExp(`CLOCK: ${STAMP}\\n`);
const CLOSED = new RegExp(`CLOCK: ${STAMP}--${STAMP} => +\\d+:\\d\\d\\n`);

suite("Clock", function () {
  this.timeout(30000);

  const directory = tempDir();

  suiteSetup(async () => {
    await vscode.extensions.getExtension("vscode-org-mode.org-mode")!.activate();
  });

  setup(() => {
    dropClock();
    setClockHistory([]);
  });

  teardown(async () => {
    dropClock();
    await Promise.all(
      ["clockIntoDrawer", "clockOutWhenDone", "clockInSwitchToState"].map((key) =>
        setting(key, undefined),
      ),
    );
  });

  suiteTeardown(async () => {
    await closeEditors();
    removeDir(directory);
  });

  test("org.clockin starts the clock in the entry's LOGBOOK and the status bar shows it", async () => {
    const editor = await openText("* TODO [#A] Task :tag:\nbody\n", 25);
    await run("org.clockin");
    assert.match(
      editor.document.getText(),
      new RegExp(`^\\* TODO \\[#A\\] Task :tag:\\n:LOGBOOK:\\nCLOCK: ${STAMP}\\n:END:\\nbody\\n$`),
    );
    assert.strictEqual(trackedClock()?.heading, "Task");
    assert.strictEqual(clockStatusText(), "[0:00] (Task)");
  });

  test("org.clockout closes the clock from another entry after the file was edited", async () => {
    const editor = await openText("* Task\nbody\n* Other\n", 2);
    await run("org.clockin");
    await editor.edit((edit) => {
      edit.insert(new vscode.Position(0, 0), "#+TITLE: Notes\n\n");
      edit.insert(new vscode.Position(1, 0), ":PROPERTIES:\n:Effort: 1:00\n:END:\n");
    });
    const end = editor.document.positionAt(editor.document.getText().length);
    editor.selection = new vscode.Selection(end, end);
    await run("org.clockout");
    assert.match(
      editor.document.getText(),
      new RegExp(
        `^#\\+TITLE: Notes\\n\\n\\* Task\\n:PROPERTIES:\\n:Effort: 1:00\\n:END:\\n:LOGBOOK:\\n` +
          `CLOCK: ${STAMP}--${STAMP} =>  0:00\\n:END:\\nbody\\n\\* Other\\n$`,
      ),
    );
    assert.strictEqual(trackedClock(), undefined);
    assert.strictEqual(clockStatusText(), "");
  });

  test("the clock follows its start time when that is changed in the file", async () => {
    const editor = await openText("* Task\n", 2);
    await run("org.clockin");
    const { document } = editor;
    const from = document.getText().indexOf("[");
    const to = document.getText().indexOf("]") + 1;
    await editor.edit((edit) =>
      edit.replace(
        new vscode.Range(document.positionAt(from), document.positionAt(to)),
        "[2020-01-01 Wed 10:00]",
      ),
    );
    assert.strictEqual(trackedClock()?.stamp, "[2020-01-01 Wed 10:00]");
    assert.match(clockStatusText(), /^\[\d+d \d+:\d\d\] \(Task\)$/);
    await run("org.clockout");
    assert.match(
      document.getText(),
      new RegExp(`CLOCK: \\[2020-01-01 Wed 10:00\\]--${STAMP} => \\d+:\\d\\d\n`),
    );
  });

  test("a clock whose line was deleted stays until it is canceled", async () => {
    const editor = await openText("* Task\n", 2);
    await run("org.clockin");
    const { document } = editor;
    await editor.edit((edit) =>
      edit.delete(new vscode.Range(new vscode.Position(1, 0), new vscode.Position(4, 0))),
    );
    assert.strictEqual(document.getText(), "* Task\n");
    await run("org.clockout");
    assert.strictEqual(trackedClock()?.heading, "Task");
    await run("org.clockCancel");
    assert.strictEqual(trackedClock(), undefined);
    assert.strictEqual(document.getText(), "* Task\n");
  });

  test("org.clockout says so when no clock runs", async () => {
    const editor = await openText("* Task\nCLOCK: [2027-01-05 Tue 09:05]\n");
    await run("org.clockout");
    assert.strictEqual(editor.document.getText(), "* Task\nCLOCK: [2027-01-05 Tue 09:05]\n");
  });

  test("org.clockCancel takes the clock line and its drawer out again", async () => {
    const editor = await openText("* Task\nbody\n", 8);
    await run("org.clockin");
    await run("org.clockCancel");
    assert.strictEqual(editor.document.getText(), "* Task\nbody\n");
    assert.strictEqual(trackedClock(), undefined);
  });

  test("org.clockin puts the clock where org.clockIntoDrawer says", async () => {
    await setting("clockIntoDrawer", false);
    const editor = await openText("* Task\nbody\n", 2);
    await run("org.clockin");
    assert.match(editor.document.getText(), new RegExp(`^\\* Task\\nCLOCK: ${STAMP}\\nbody\\n$`));
  });

  test("org.clockin moves the entry to the state of org.clockInSwitchToState", async () => {
    await setting("clockInSwitchToState", "DONE");
    await setting("clockOutWhenDone", false);
    const editor = await openText("* TODO Task\n", 2);
    await run("org.clockin");
    assert.match(editor.document.getText(), /^\* DONE Task\n:LOGBOOK:\nCLOCK: [^\n]+\]\n:END:\n$/);
    assert.strictEqual(trackedClock()?.heading, "Task");
  });

  test("clocking in stops the clock that runs in another file", async () => {
    const first = writeFile(directory, "first.org", "* One\n");
    const second = writeFile(directory, "second.org", "* Two\n* Three\n");
    const one = await openFile(first);
    await run("org.clockin");
    assert.match(one.document.getText(), OPEN);
    const two = await openFile(second, 8);
    await run("org.clockin");
    assert.match(one.document.getText(), CLOSED);
    assert.match(two.document.getText(), new RegExp(`^\\* Two\\n\\* Three\\n:LOGBOOK:\\nCLOCK: ${STAMP}\\n:END:\\n$`));
    assert.strictEqual(trackedClock()?.heading, "Three");
    await openFile(first);
    await run("org.clockout");
    assert.match(two.document.getText(), CLOSED);
    assert.strictEqual(trackedClock(), undefined);
  });

  test("org.clockGoto shows the clocked task from another file", async () => {
    const clocked = writeFile(directory, "clocked.org", "* Above\n* Clocked\nbody\n");
    await openFile(clocked, 18);
    await run("org.clockin");
    await openText("* Elsewhere\n");
    await run("org.clockGoto");
    const editor = vscode.window.activeTextEditor;
    assert.strictEqual(editor?.document.uri.fsPath, clocked);
    assert.strictEqual(editor?.selection.active.line, 1);
    assert.strictEqual(editor?.selection.active.character, 0);
  });

  test("org.clockGoto shows the task clocked last when no clock runs", async () => {
    const recent = writeFile(directory, "recent.org", "* One\n* Recent\n");
    await openFile(recent, 8);
    await run("org.clockin");
    await run("org.clockout");
    await openText("* Elsewhere\n");
    await run("org.clockGoto");
    const editor = vscode.window.activeTextEditor;
    assert.strictEqual(editor?.document.uri.fsPath, recent);
    assert.strictEqual(editor?.selection.active.line, 1);
  });

  test("org.clockInLast starts the clock again on the task clocked last", async () => {
    const last = writeFile(directory, "last.org", "* First\n* Last\n");
    const editor = await openFile(last, 10);
    await run("org.clockInLast");
    assert.strictEqual(trackedClock(), undefined);
    await run("org.clockin");
    await run("org.clockout");
    await openText("* Elsewhere\n");
    await run("org.clockInLast");
    assert.strictEqual(trackedClock()?.heading, "Last");
    assert.match(
      editor.document.getText(),
      new RegExp(
        `^\\* First\\n\\* Last\\n:LOGBOOK:\\nCLOCK: ${STAMP}\\n` +
          `CLOCK: ${STAMP}--${STAMP} =>  0:00\\n:END:\\n$`,
      ),
    );
  });

  test("the clock history offers its tasks to go to and to clock in on", async () => {
    const file = writeFile(directory, "history.org", "* Older\n* Newer\n");
    const editor = await openFile(file);
    await run("org.clockin");
    const newer = editor.document.positionAt(editor.document.getText().indexOf("* Newer"));
    editor.selection = new vscode.Selection(newer, newer);
    await run("org.clockin");
    await run("org.clockout");
    assert.deepStrictEqual(
      clockHistory().map((task) => task.heading),
      ["Newer", "Older"],
    );
    await openText("* Elsewhere\n");
    const shown = acceptPicker();
    await run("org.clockGotoRecent");
    await shown;
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, file);
    assert.strictEqual(vscode.window.activeTextEditor?.selection.active.line, newer.line);
    const started = acceptPicker();
    await run("org.clockInRecent");
    await started;
    assert.strictEqual(trackedClock()?.heading, "Newer");
  });

  test("the clock history keeps as many tasks as org.clockHistoryLength says", async () => {
    await setting("clockHistoryLength", 2);
    try {
      const editor = await openText("* One\n* Two\n* Three\n");
      const clockInOn = async (heading: string): Promise<void> => {
        const at = editor.document.positionAt(editor.document.getText().indexOf(heading));
        editor.selection = new vscode.Selection(at, at);
        await run("org.clockin");
      };
      await clockInOn("* One");
      await clockInOn("* Two");
      await clockInOn("* Three");
      assert.deepStrictEqual(
        clockHistory().map((task) => task.heading),
        ["Three", "Two"],
      );
    } finally {
      await setting("clockHistoryLength", undefined);
    }
  });

  test("the clock stays with its file when that is renamed", async () => {
    const file = writeFile(directory, "before.org", "* Moved\n");
    await openFile(file);
    await run("org.clockin");
    const renamed = vscode.Uri.file(path.join(directory, "after.org"));
    const rename = new vscode.WorkspaceEdit();
    rename.renameFile(vscode.Uri.file(file), renamed);
    assert.ok(await vscode.workspace.applyEdit(rename));
    assert.ok(await eventually(() => trackedClock()?.uri === renamed.toString()));
    await run("org.clockout");
    assert.strictEqual(trackedClock(), undefined);
    const document = await vscode.workspace.openTextDocument(renamed);
    assert.match(document.getText(), CLOSED);
  });

  test("org.clockMenu offers clocking out first", async () => {
    const editor = await openText("* Task\n", 2);
    await run("org.clockin");
    const accepted = acceptPicker();
    await run("org.clockMenu");
    await accepted;
    assert.match(editor.document.getText(), CLOSED);
    assert.strictEqual(trackedClock(), undefined);
  });

  test("marking the clocked entry done stops the clock", async () => {
    const editor = await openText("* TODO Task\n* TODO Other\n", 2);
    await run("org.clockin");
    const other = editor.document.positionAt(editor.document.getText().indexOf("Other"));
    editor.selection = new vscode.Selection(other, other);
    await run("org.todo");
    assert.match(editor.document.getText(), OPEN);
    assert.strictEqual(trackedClock()?.heading, "Task");
    editor.selection = new vscode.Selection(0, 2, 0, 2);
    await run("org.todo");
    assert.match(editor.document.getText(), /^\* DONE Task\n/);
    assert.match(editor.document.getText(), CLOSED);
    assert.strictEqual(trackedClock(), undefined);
  });

  test("a clock comes back when its open CLOCK line is still in the file", async () => {
    const file = writeFile(directory, "kept.org", "* Kept\n");
    const editor = await openFile(file);
    await run("org.clockin");
    const running = trackedClock();
    assert.ok(running);
    const saved = { uri: running.uri, offset: 0, stamp: running.stamp };
    dropClock();
    await restoreClock(saved);
    assert.deepStrictEqual(trackedClock(), running);
    await run("org.clockout");
    assert.match(editor.document.getText(), CLOSED);
    await restoreClock(saved);
    assert.strictEqual(trackedClock(), undefined);
  });

  test("org.clockDisplay shows clocked totals until the file is edited", async () => {
    const editor = await openText(
      "* Project :work:\n" +
        "CLOCK: [2020-03-02 Mon 10:00]--[2020-03-02 Mon 11:30] =>  1:30\n" +
        "** Part\n" +
        "CLOCK: [2020-03-03 Tue 10:00]--[2020-03-03 Tue 10:45] =>  0:45\n" +
        "* Idle\n",
    );
    await run("org.clockDisplay", "all");
    assert.deepStrictEqual(shownClockTotals()?.lines, [
      { line: 0, text: "·".repeat(44) + "      2:15 " },
      { line: 2, text: "·".repeat(53) + "      0:45 " },
    ]);
    await run("org.clockDisplay");
    assert.deepStrictEqual(shownClockTotals()?.lines, []);
    await run("org.clockDisplay", "all");
    await run("org.clockRemoveOverlays");
    assert.strictEqual(shownClockTotals(), undefined);
    await run("org.clockDisplay", "all");
    await editor.edit((edit) => edit.insert(new vscode.Position(4, 6), "!"));
    assert.strictEqual(shownClockTotals(), undefined);
  });

  test("org.clockTimestampsUp and Down move both stamps of a clock line", async () => {
    const editor = await openText(
      "* Task\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:30] =>  1:30\n",
      31,
    );
    await run("org.clockTimestampsUp");
    assert.strictEqual(
      editor.document.getText(),
      "* Task\nCLOCK: [2027-01-04 Mon 11:00]--[2027-01-04 Mon 12:30] =>  1:30\n",
    );
    await run("org.clockTimestampsDown");
    await run("org.clockTimestampsDown");
    assert.strictEqual(
      editor.document.getText(),
      "* Task\nCLOCK: [2027-01-04 Mon 09:00]--[2027-01-04 Mon 10:30] =>  1:30\n",
    );
    assert.strictEqual(editor.document.offsetAt(editor.selection.active), 31);
  });

  test("org.updateclock works the total out again from both stamps", async () => {
    const editor = await openText(
      "* Task\nCLOCK: [2027-01-04 Mon 22:00]--[2027-01-05 Tue 01:30] =>  0:00\n",
      10,
    );
    await run("org.updateclock");
    assert.strictEqual(
      editor.document.getText(),
      "* Task\nCLOCK: [2027-01-04 Mon 22:00]--[2027-01-05 Tue 01:30] =>  3:30\n",
    );
  });
});
