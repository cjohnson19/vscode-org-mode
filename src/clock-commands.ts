import * as path from "path";
import * as vscode from "vscode";
import {
  ClockedTask,
  TrackedClock,
  clockHistory,
  documentContext,
  dropClock,
  onDidChangeClock,
  reportClock,
  setClockHistory,
  taskOffset,
  trackClockEdits,
  trackedClock,
} from "./clock-state";
import { registerClockTotals } from "./clock-totals";
import { applyResult, commandContext } from "./core-command";
import { clockStart, clockString } from "./core/clock";
import {
  clockCancel,
  clockIn,
  clockOut,
  updateClockTotal,
} from "./core/clock-commands";
import { CommandContext, CoreCommand, EditResult } from "./core/edit";
import { headlineAt } from "./core/entry";
import { entryAtCursor } from "./core/selection";
import { localDateTime } from "./core/timestamp";
import { clockTimestampsDown, clockTimestampsUp } from "./core/timestamp-commands";
import { askForNote } from "./log-notes";
import { editFile } from "./org-workspace";

const MESSAGE_TIME = 5000;
const STATE_KEY = "org.clock";
const HISTORY_KEY = "org.clockHistory";
const NO_CLOCK = "No active clock";
const NO_ENTRY = "Before first headline";

const say = (text: string): void => {
  vscode.window.setStatusBarMessage(text, MESSAGE_TIME);
};

/** What is kept of the running clock between sessions: enough to find its line again. */
export type SavedClock = Pick<TrackedClock, "uri" | "offset" | "stamp">;

const openClockDocument = async (uri: string): Promise<vscode.TextDocument | undefined> =>
  Promise.resolve(vscode.workspace.openTextDocument(vscode.Uri.parse(uri))).catch(
    () => undefined,
  );

type ClockEnd = (ctx: CommandContext) => EditResult;

/**
 * Runs `command`, which stops or cancels the clock, on the file the clock
 * runs in, whichever editor is active. The result says what was done;
 * undefined means the clock's line is no longer there. A note it waits for
 * is left to the caller, who may have more to do first.
 */
async function endClock(command: ClockEnd): Promise<EditResult | undefined> {
  const running = trackedClock();
  if (running === undefined) return { changes: [], message: NO_CLOCK };
  const editor = vscode.window.activeTextEditor;
  if (editor?.document.uri.toString() === running.uri) {
    const ctx = commandContext(editor);
    if (ctx.clock === undefined) return undefined;
    const result = command(ctx);
    await applyResult(editor, { ...result, message: undefined, note: undefined });
    return result;
  }
  const document = await openClockDocument(running.uri);
  const ctx = document && documentContext(document);
  if (document === undefined || ctx?.clock === undefined) return undefined;
  const result = command(ctx);
  const applied = await editFile(document.uri, result.changes);
  if (applied && result.clock !== undefined) reportClock(document, result.clock);
  return result;
}

/**
 * `org-clock-out' from anywhere: stops the running clock in its file and
 * returns what Org would say.
 */
export async function clockOutRunning(): Promise<string> {
  const uri = trackedClock()?.uri;
  const result = await endClock(clockOut);
  if (uri && result?.note) await askForNote(vscode.Uri.parse(uri), result.note);
  return result?.message ?? "Clock start time is gone";
}

/** `org-clock-cancel' from anywhere. A clock whose line is gone is forgotten. */
export async function cancelRunningClock(): Promise<string> {
  const result = await endClock(clockCancel);
  if (result === undefined) dropClock();
  return result?.message ?? "Clock canceled";
}

/**
 * Org stops a clock that runs in another file before it starts one here, and
 * says nothing of it. Returns what asks for the note on that clock, to be
 * run once the new one runs.
 */
async function stopClockOutside(uri: vscode.Uri): Promise<() => Promise<void>> {
  const nothing = () => Promise.resolve();
  const running = trackedClock();
  if (running === undefined || running.uri === uri.toString()) return nothing;
  const result = await endClock(clockOut);
  if (result === undefined) dropClock();
  const note = result?.note;
  return note ? () => askForNote(vscode.Uri.parse(running.uri), note) : nothing;
}

/**
 * `org-clock-in' on the entry at `offset` of the file at `uri`, which need
 * not be in an editor, as the agenda does it. Returns what Org would say,
 * or undefined when there is no entry there.
 */
export async function clockInEntry(
  uri: vscode.Uri,
  offset: number,
): Promise<string | undefined> {
  const document = await vscode.workspace.openTextDocument(uri);
  if (entryAtCursor(documentContext(document, offset)) === null) return undefined;
  const askForOther = await stopClockOutside(uri);
  const result = clockIn(documentContext(document, offset));
  if (result === undefined) return undefined;
  const applied = await editFile(uri, result.changes);
  if (applied && result.clock !== undefined) reportClock(document, result.clock);
  if (applied && result.note) await askForNote(uri, result.note);
  else await askForOther();
  return result.message;
}

/** C-c C-x C-i: starts the clock on the entry at the cursor. */
async function clockInAtCursor(editor: vscode.TextEditor): Promise<boolean> {
  if (entryAtCursor(commandContext(editor)) === null) {
    say(NO_ENTRY);
    return false;
  }
  const askForOther = await stopClockOutside(editor.document.uri);
  const result = clockIn(commandContext(editor));
  const applied = result !== undefined && (await applyResult(editor, result));
  if (!result?.note) await askForOther();
  return applied;
}

async function showHeading(document: vscode.TextDocument, offset: number): Promise<void> {
  const position = document.positionAt(offset);
  const editor = await vscode.window.showTextDocument(document, {
    selection: new vscode.Range(position, position),
  });
  editor.revealRange(
    new vscode.Range(position, position),
    vscode.TextEditorRevealType.InCenterIfOutsideViewport,
  );
}

interface FoundTask {
  task: ClockedTask;
  document: vscode.TextDocument;
  /** Where the task's heading starts now. */
  offset: number;
}

/** The tasks of the clock history that are still where a heading of their name is. */
async function recentTasks(): Promise<FoundTask[]> {
  const found = await Promise.all(
    clockHistory().map(async (task): Promise<FoundTask | undefined> => {
      const document = await openClockDocument(task.uri);
      const offset = document && taskOffset(task, documentContext(document));
      return document === undefined || offset === undefined
        ? undefined
        : { task, document, offset };
    }),
  );
  return found.filter((task): task is FoundTask => task !== undefined);
}

/**
 * C-c C-x C-j, `org-clock-goto': shows the heading of the task the clock
 * runs on, or without a running clock the task clocked last.
 */
async function gotoClock(): Promise<boolean> {
  const running = trackedClock();
  const document = running && (await openClockDocument(running.uri));
  if (running !== undefined && document !== undefined) {
    const ctx = documentContext(document);
    const headline =
      ctx.clock === undefined ? null : headlineAt(ctx.src, ctx.tree, ctx.clock);
    await showHeading(document, headline?.begin ?? ctx.clock ?? running.offset);
    return true;
  }
  const [recent] = await recentTasks();
  if (recent === undefined) {
    say("No active or recent clock task");
    return false;
  }
  await showHeading(recent.document, recent.offset);
  say("No running clock, this is the most recently clocked task");
  return true;
}

interface TaskEntry extends vscode.QuickPickItem {
  found: FoundTask;
}

/** `org-clock-select-task': asks for one of the tasks clocked lately. */
async function selectTask(prompt: string): Promise<FoundTask | undefined> {
  const tasks = await recentTasks();
  if (tasks.length === 0) {
    say("No recent clock");
    return undefined;
  }
  const running = trackedClock();
  const entries = tasks.map(
    (found): TaskEntry => ({
      label: found.task.heading,
      description: vscode.workspace.asRelativePath(found.document.uri),
      detail:
        running?.uri === found.task.uri && running.heading === found.task.heading
          ? "Current clocking task"
          : undefined,
      found,
    }),
  );
  return (await vscode.window.showQuickPick(entries, { title: prompt }))?.found;
}

/** C-u C-c C-x C-j: goes to a task picked from the clock history. */
async function gotoRecentTask(): Promise<boolean> {
  const picked = await selectTask("Select task to go to");
  if (picked) await showHeading(picked.document, picked.offset);
  return picked !== undefined;
}

/** C-u C-c C-x C-i: starts the clock on a task picked from the clock history. */
async function clockInRecentTask(): Promise<boolean> {
  const picked = await selectTask("Select task for clocking");
  const message = picked && (await clockInEntry(picked.document.uri, picked.offset));
  if (message) say(message);
  return picked !== undefined;
}

/** C-c C-x C-x, `org-clock-in-last': starts the clock again on the task clocked last. */
async function clockInLast(): Promise<boolean> {
  const [last] = await recentTasks();
  if (last === undefined) {
    say("No last clock");
    return false;
  }
  const alreadyClocking = trackedClock() !== undefined;
  const message = await clockInEntry(last.document.uri, last.offset);
  const file = path.basename(last.document.uri.path);
  say(alreadyClocking && message ? message : `Clocking back: ${last.task.heading} (in ${file})`);
  return true;
}

interface MenuEntry extends vscode.QuickPickItem {
  command: string;
}

/** What the status bar item opens: the things Org's mode line string offers on a click. */
async function clockMenu(): Promise<void> {
  const running = trackedClock();
  if (running === undefined) {
    say(NO_CLOCK);
    return;
  }
  const entries: MenuEntry[] = [
    { label: "Clock Out", description: "C-c C-x C-o", command: "org.clockout" },
    { label: "Cancel Clock", description: "C-c C-x C-q", command: "org.clockCancel" },
    { label: "Go to Clocked Task", description: "C-c C-x C-j", command: "org.clockGoto" },
  ];
  const picked = await vscode.window.showQuickPick(entries, {
    title: clockStatusText(),
    placeHolder: "Clock",
  });
  if (picked) await vscode.commands.executeCommand(picked.command);
}

/** The status bar text for the running clock, Org's mode line string; empty when no clock runs. */
export const clockStatusText = (): string => {
  const running = trackedClock();
  return running ? clockString(running, localDateTime(new Date())) : "";
};

/**
 * Picks the clock up again that ran when the window was closed, if the
 * file still has its open CLOCK line.
 */
export async function restoreClock(saved: SavedClock | undefined): Promise<void> {
  const document = saved && (await openClockDocument(saved.uri));
  if (saved === undefined || document === undefined || trackedClock() !== undefined) return;
  const { lines, starts } = documentContext(document).src;
  const [nearest] = lines
    .flatMap((line, index) =>
      clockStart(line) !== null && line.includes(saved.stamp) ? [starts[index]] : [],
    )
    .sort((a, b) => Math.abs(a - saved.offset) - Math.abs(b - saved.offset));
  if (nearest !== undefined && trackedClock() === undefined) reportClock(document, nearest);
}

const MINUTE = 60000;

export function registerClock(context: vscode.ExtensionContext): void {
  const item = vscode.window.createStatusBarItem(
    "org.clock",
    vscode.StatusBarAlignment.Left,
  );
  item.name = "Org Clock";
  item.command = "org.clockMenu";
  item.tooltip = "Org clock: clock out, cancel or go to the task";
  const show = (): void => {
    item.text = clockStatusText();
    if (item.text === "") item.hide();
    else item.show();
  };
  // Elapsed time changes when the minute does, so that is when to look again.
  const timer: { handle?: ReturnType<typeof setTimeout> } = {};
  const tick = (): void => {
    show();
    timer.handle = setTimeout(tick, MINUTE - (Date.now() % MINUTE) + 20);
  };
  const save = (): void => {
    const running = trackedClock();
    void context.workspaceState.update(
      STATE_KEY,
      running && { uri: running.uri, offset: running.offset, stamp: running.stamp },
    );
    void context.workspaceState.update(HISTORY_KEY, clockHistory());
  };
  const withEditor =
    (handler: (editor: vscode.TextEditor) => Promise<boolean>) =>
    async (): Promise<boolean> => {
      const editor = vscode.window.activeTextEditor;
      return editor ? handler(editor) : false;
    };
  const saying = (command: () => Promise<string>) => async (): Promise<void> =>
    say(await command());
  const onClockLine = (command: CoreCommand, elsewhere: string) =>
    withEditor(async (editor) => {
      const result = command(commandContext(editor));
      if (result === undefined) say(elsewhere);
      return result === undefined ? false : applyResult(editor, result);
    });
  context.subscriptions.push(
    item,
    trackClockEdits(),
    onDidChangeClock(() => {
      show();
      save();
    }),
    { dispose: () => clearTimeout(timer.handle) },
    vscode.commands.registerCommand("org.clockin", withEditor(clockInAtCursor)),
    vscode.commands.registerCommand("org.clockout", saying(clockOutRunning)),
    vscode.commands.registerCommand("org.clockCancel", saying(cancelRunningClock)),
    vscode.commands.registerCommand("org.clockGoto", gotoClock),
    vscode.commands.registerCommand("org.clockGotoRecent", gotoRecentTask),
    vscode.commands.registerCommand("org.clockInRecent", clockInRecentTask),
    vscode.commands.registerCommand("org.clockInLast", clockInLast),
    vscode.commands.registerCommand("org.clockMenu", clockMenu),
    vscode.commands.registerCommand(
      "org.updateclock",
      onClockLine(updateClockTotal, "Not on a CLOCK line"),
    ),
    vscode.commands.registerCommand(
      "org.clockTimestampsUp",
      onClockLine(clockTimestampsUp, "Not at a clock log"),
    ),
    vscode.commands.registerCommand(
      "org.clockTimestampsDown",
      onClockLine(clockTimestampsDown, "Not at a clock log"),
    ),
  );
  registerClockTotals(context);
  tick();
  setClockHistory(context.workspaceState.get<ClockedTask[]>(HISTORY_KEY, []));
  void restoreClock(context.workspaceState.get<SavedClock>(STATE_KEY)).then(save);
}
