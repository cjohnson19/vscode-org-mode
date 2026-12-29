import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { trackedClock } from "../src/clock-state";
import { formatDayLine } from "../src/core/agenda/calendar";
import {
  addDays,
  dayNumber,
  formatDate,
  localDateTime,
} from "../src/core/timestamp";

const today = localDateTime(new Date());
const stamp = (days: number, time = ""): string =>
  `<${formatDate(addDays(today, days))}${time}>`;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "org-agenda-"));

const FIRST = [
  "#+TODO: TODO NEXT | DONE",
  "* TODO Alpha",
  `SCHEDULED: ${stamp(0)}`,
  "* TODO Beta :work:",
  `* Meeting ${stamp(0, " 23:58")}`,
  "",
].join("\n");

const SECOND = [
  "#+CATEGORY: Home",
  "* TODO Gamma",
  `DEADLINE: ${stamp(2)}`,
  "",
].join("\n");

const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const until = async (test: () => boolean, tries = 100): Promise<void> => {
  if (test() || tries === 0) return;
  await sleep(50);
  return until(test, tries - 1);
};

const setAgendaFiles = (files: string[] | undefined): Thenable<void> =>
  vscode.workspace
    .getConfiguration("org")
    .update("agendaFiles", files, vscode.ConfigurationTarget.Global);

const agendaFilesSetting = (): string[] | undefined =>
  vscode.workspace.getConfiguration("org").get<string[]>("agendaFiles");

const run = <T = unknown>(command: string, argument?: unknown): Thenable<T> =>
  vscode.commands.executeCommand<T>(command, argument);

interface Files {
  directory: string;
  first: string;
  second: string;
}

/**
 * Two agenda files of their own for each test: a file a test before has
 * edited stays open in the editor for a while with the text it had then.
 */
const freshFiles = async (): Promise<Files> => {
  const directory = fs.mkdtempSync(path.join(root, "t"));
  const first = path.join(directory, "a.org");
  const second = path.join(directory, "b.org");
  fs.writeFileSync(first, FIRST);
  fs.writeFileSync(second, SECOND);
  await run("workbench.action.closeAllEditors");
  await setAgendaFiles([first, second]);
  return { directory, first, second };
};

const agenda = (): vscode.TextEditor => {
  const editor = vscode.window.activeTextEditor;
  assert.strictEqual(editor?.document.uri.scheme, "org-agenda");
  return editor!;
};

const lines = (): string[] => agenda().document.getText().split("\n");

const lineWith = (text: string): number => {
  const line = lines().findIndex((found) => found.includes(text));
  assert.notStrictEqual(line, -1, `no agenda line with ${text}`);
  return line;
};

const moveTo = (text: string): void => {
  const position = new vscode.Position(lineWith(text), 0);
  agenda().selection = new vscode.Selection(position, position);
};

const cursorLine = (): number => agenda().selection.active.line;

const read = (file: string): string => fs.readFileSync(file, "utf8");

const withTags = (line: string, tags: string): string =>
  line + " ".repeat(80 - line.length - tags.length) + tags;

suite("Agenda", function () {
  this.timeout(30000);

  suiteSetup(async () => {
    await vscode.extensions.getExtension("vscode-org-mode.org-mode")!.activate();
  });

  suiteTeardown(async () => {
    await run("workbench.action.closeAllEditors");
    await setAgendaFiles(undefined);
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("the TODO list is a read-only agenda document", async () => {
    await freshFiles();
    await run("org.todoList");
    assert.strictEqual(agenda().document.languageId, "org-agenda");
    assert.deepStrictEqual(lines(), [
      "Global list of TODO items of type: ALL",
      "  a:          TODO Alpha",
      withTags("  a:          TODO Beta", ":work:"),
      "  Home:       TODO Gamma",
      "",
    ]);
  });

  test("a keyword narrows the TODO list and a match selects by tag", async () => {
    await freshFiles();
    await run("org.todoList", "NEXT");
    assert.deepStrictEqual(lines(), [
      "Global list of TODO items of type: NEXT",
      "",
    ]);
    await run("org.tagsView", "+work");
    assert.deepStrictEqual(lines(), [
      "Headlines with TAGS match: +work",
      withTags("  a:          TODO Beta", ":work:"),
      "",
    ]);
    await run("org.tagsViewTodoOnly", "CATEGORY=\"Home\"");
    assert.deepStrictEqual(lines().slice(1, 2), ["  Home:       TODO Gamma"]);
  });

  test("the day agenda opens on today with what is planned", async () => {
    await freshFiles();
    await run("org.agendaList", { span: "day" });
    const shown = lines();
    assert.match(shown[0], /^Day-agenda \(W\d\d\):$/);
    assert.strictEqual(shown[1], formatDayLine(dayNumber(today)));
    assert.strictEqual(cursorLine(), 1);
    assert.ok(shown.includes("  a:          Scheduled:  TODO Alpha"));
    assert.ok(shown.includes("  a:          23:58...... Meeting "));
    assert.ok(shown.includes("  Home:       In   2 d.:  TODO Gamma"));
    assert.ok(shown.some((line) => line.includes("now - - -")));
  });

  test("moving through time changes the days shown", async () => {
    await freshFiles();
    await run("org.agendaList", { span: 3 });
    assert.match(lines()[0], /^3 days-agenda/);
    await run("org.agendaLater");
    assert.strictEqual(lines()[1], formatDayLine(dayNumber(today) + 3));
    await run("org.agendaEarlier");
    await run("org.agendaEarlier");
    assert.strictEqual(lines()[1], formatDayLine(dayNumber(today) - 3));
    await run("org.agendaGotoToday");
    assert.strictEqual(lines()[1], formatDayLine(dayNumber(today)));
    assert.strictEqual(cursorLine(), 1);
    await run("org.agendaWeekView");
    assert.match(lines()[0], /^Week-agenda/);
    assert.strictEqual(lines().filter((line) => /^\S.* \d{4}/.test(line)).length, 7);
    await run("org.agendaDayView");
    assert.match(lines()[0], /^Day-agenda/);
    assert.strictEqual(lines()[1], formatDayLine(dayNumber(today)));
    await run("org.agendaGotoDate", "2027-03-15");
    assert.strictEqual(lines()[1], "Monday     15 March 2027 W11");
    await run("org.todoList");
    await run("org.agendaLater");
    assert.strictEqual(lines()[0], "Global list of TODO items of type: ALL");
  });

  test("an item opens its entry here, beside, or beside without focus", async () => {
    const { second } = await freshFiles();
    await run("org.todoList");
    moveTo("Gamma");
    await run("org.agendaShow");
    assert.strictEqual(agenda().document.languageId, "org-agenda");
    assert.ok(
      vscode.window.visibleTextEditors.some(
        (editor) => editor.document.uri.fsPath === second,
      ),
    );
    await run("org.agendaGoto");
    const beside = vscode.window.activeTextEditor!;
    assert.strictEqual(beside.document.uri.fsPath, second);
    assert.strictEqual(beside.selection.active.line, 1);
    assert.notStrictEqual(beside.viewColumn, vscode.ViewColumn.One);
    await run("workbench.action.closeAllEditors");
    await run("org.agendaList", { span: "day" });
    moveTo("Gamma");
    await run("org.agendaSwitchTo");
    const here = vscode.window.activeTextEditor!;
    assert.strictEqual(here.document.uri.fsPath, second);
    assert.strictEqual(
      here.document.offsetAt(here.selection.active),
      SECOND.indexOf("<"),
    );
  });

  test("TODO, priority and tags change the entry and keep the cursor on it", async () => {
    const { first, second } = await freshFiles();
    await run("org.todoList");
    moveTo("Gamma");
    await run("org.agendaTodo");
    assert.ok(read(second).includes("* DONE Gamma"));
    assert.strictEqual(lines().some((line) => line.includes("Gamma")), false);
    moveTo("Beta");
    await run("org.agendaTodo");
    assert.ok(read(first).includes("* NEXT Beta"));
    assert.strictEqual(cursorLine(), lineWith("NEXT Beta"));
    await run("org.agendaPriorityUp");
    assert.ok(read(first).includes("* NEXT [#B] Beta"));
    await run("org.agendaPriorityUp");
    assert.ok(read(first).includes("* NEXT [#A] Beta"));
    assert.strictEqual(lineWith("NEXT [#A] Beta"), 1);
    assert.strictEqual(cursorLine(), 1);
    await run("org.agendaPriorityDown");
    await run("org.agendaPriorityDown");
    assert.ok(read(first).includes("* NEXT [#C] Beta"));
    assert.strictEqual(cursorLine(), lineWith("[#C] Beta"));
    await run("org.agendaSetTags", ":deep:focus:");
    assert.match(read(first), /\* NEXT \[#C\] Beta +:deep:focus:\n/);
    assert.ok(lines()[cursorLine()].endsWith(":deep:focus:"));
  });

  test("dates move, get set and go away from the agenda", async () => {
    const { first } = await freshFiles();
    await run("org.agendaList", { span: 3 });
    moveTo("TODO Alpha");
    await run("org.agendaDateLater");
    assert.ok(read(first).includes(`SCHEDULED: ${stamp(1)}`));
    assert.strictEqual(cursorLine(), lineWith("Scheduled:  TODO Alpha"));
    assert.ok(cursorLine() > lineWith(formatDayLine(dayNumber(today) + 1)));
    await run("org.agendaDateEarlier");
    assert.ok(read(first).includes(`SCHEDULED: ${stamp(0)}`));
    await run("org.agendaDeadline", "2031-05-06 17:00");
    assert.ok(
      read(first).includes(
        `DEADLINE: <2031-05-06 Tue 17:00> SCHEDULED: ${stamp(0)}`,
      ),
    );
    await run("org.agendaSchedule", "");
    assert.ok(read(first).includes("* TODO Alpha\nDEADLINE: <2031-05-06 Tue 17:00>\n"));
    await run("org.todoList");
    moveTo("Beta");
    await run("org.agendaSchedule", formatDate(addDays(today, 1)).slice(0, 10));
    assert.ok(read(first).includes(`* TODO Beta :work:\nSCHEDULED: ${stamp(1)}\n`));
    await run("org.agendaDateLater");
    assert.ok(read(first).includes(`SCHEDULED: ${stamp(1)}\n`));
  });

  test("clocking in and out writes the entry's LOGBOOK", async () => {
    const { first, second } = await freshFiles();
    await run("org.todoList");
    moveTo("Gamma");
    await run("org.agendaClockIn");
    assert.match(
      read(second),
      /\* TODO Gamma\nDEADLINE: <[^>]+>\n:LOGBOOK:\nCLOCK: \[[^\]]+\]\n:END:\n/,
    );
    moveTo("Alpha");
    await run("org.agendaClockIn");
    assert.match(read(second), /CLOCK: \[[^\]]+\]--\[[^\]]+\] => +\d+:\d\d\n/);
    assert.match(read(first), /:LOGBOOK:\nCLOCK: \[[^\]]+\]\n:END:\n/);
    await run("org.agendaClockOut");
    assert.match(read(first), /CLOCK: \[[^\]]+\]--\[[^\]]+\] => +\d+:\d\d\n/);
  });

  test("marking the clocked entry done from the agenda stops its clock", async () => {
    const { first } = await freshFiles();
    await run("org.todoList");
    moveTo("Alpha");
    await run("org.agendaClockIn");
    await run("org.agendaTodo");
    assert.match(read(first), /\* NEXT Alpha\n[^*]*CLOCK: \[[^\]]+\]\n/);
    moveTo("Alpha");
    await run("org.agendaTodo");
    assert.match(
      read(first),
      /\* DONE Alpha\n[^*]*CLOCK: \[[^\]]+\]--\[[^\]]+\] => +\d+:\d\d\n/,
    );
    assert.strictEqual(trackedClock(), undefined);
  });

  test("clocking out stops the clock that runs, not an open CLOCK line left behind", async () => {
    const { first, second } = await freshFiles();
    const stale = "* Stale\nCLOCK: [2020-01-01 Wed 10:00]\n";
    fs.appendFileSync(first, stale);
    await run("org.todoList");
    moveTo("Gamma");
    await run("org.agendaClockIn");
    await run("org.agendaClockOut");
    assert.match(read(second), /CLOCK: \[[^\]]+\]--\[[^\]]+\] => +\d+:\d\d\n/);
    assert.ok(read(first).endsWith(stale));
  });

  test("the view follows edits made in the files", async () => {
    const { first } = await freshFiles();
    await run("org.todoList");
    moveTo("Gamma");
    const document = await vscode.workspace.openTextDocument(first);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(1, 0), "* TODO Before\n");
    await vscode.workspace.applyEdit(edit);
    await until(() => lines().some((line) => line.includes("Before")));
    assert.strictEqual(lineWith("TODO Before"), 1);
    await until(() => cursorLine() === lineWith("Gamma"));
    assert.strictEqual(cursorLine(), lineWith("Gamma"));
    await document.save();
  });

  test("files join, leave and cycle through the agenda file list", async () => {
    const { directory, first, second } = await freshFiles();
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument(second),
    );
    await run("org.removeFile");
    assert.deepStrictEqual(agendaFilesSetting(), [first]);
    await run("org.agendaFileToFront");
    assert.deepStrictEqual(agendaFilesSetting(), [second, first]);
    await run("org.cycleAgendaFiles");
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, first);
    await run("org.cycleAgendaFiles");
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, second);
    await run("org.todoList");
    assert.deepStrictEqual(lines().slice(1, 3), [
      "  Home:       TODO Gamma",
      "  a:          TODO Alpha",
    ]);
    await setAgendaFiles([second, first, `!${second}`]);
    await run("org.todoList");
    assert.deepStrictEqual(lines().slice(1), ["  a:          TODO Alpha", withTags("  a:          TODO Beta", ":work:"), ""]);
    await setAgendaFiles([directory]);
    await run("org.todoList");
    assert.strictEqual(lineWith("TODO Gamma"), 3);
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument(second),
    );
    await run("org.removeFile");
    assert.deepStrictEqual(agendaFilesSetting(), [directory, `!${second}`]);
    await run("org.todoList");
    assert.strictEqual(lines().some((line) => line.includes("Gamma")), false);
    await vscode.window.showTextDocument(
      await vscode.workspace.openTextDocument(second),
    );
    await run("org.agendaFileToFront");
    assert.deepStrictEqual(agendaFilesSetting(), [second, directory]);
  });
});
