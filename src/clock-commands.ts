import * as vscode from "vscode";
import {
  TrackedClock,
  documentContext,
  dropClock,
  onDidChangeClock,
  reportClock,
  trackClockEdits,
  trackedClock,
} from "./clock-state";
import { applyResult, commandContext } from "./core-command";
import { clockStart, clockString } from "./core/clock";
import {
  clockCancel,
  clockIn,
  clockOut,
  updateClockTotal,
} from "./core/clock-commands";
import { CommandContext, EditResult } from "./core/edit";
import { headlineAt } from "./core/entry";
import { entryAtCursor } from "./core/selection";
import { localDateTime } from "./core/timestamp";
import { editFile } from "./org-workspace";

const MESSAGE_TIME = 5000;
const STATE_KEY = "org.clock";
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
 * undefined means the clock's line is no longer there.
 */
async function endClock(command: ClockEnd): Promise<EditResult | undefined> {
  const running = trackedClock();
  if (running === undefined) return { changes: [], message: NO_CLOCK };
  const editor = vscode.window.activeTextEditor;
  if (editor?.document.uri.toString() === running.uri) {
    const ctx = commandContext(editor);
    if (ctx.clock === undefined) return undefined;
    const result = command(ctx);
    await applyResult(editor, { ...result, message: undefined });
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
  const result = await endClock(clockOut);
  return result?.message ?? "Clock start time is gone";
}

/** `org-clock-cancel' from anywhere. A clock whose line is gone is forgotten. */
export async function cancelRunningClock(): Promise<string> {
  const result = await endClock(clockCancel);
  if (result === undefined) dropClock();
  return result?.message ?? "Clock canceled";
}

/** Org stops a clock that runs in another file before it starts one here, and says nothing of it. */
async function stopClockOutside(uri: vscode.Uri): Promise<void> {
  const running = trackedClock();
  if (running === undefined || running.uri === uri.toString()) return;
  if ((await endClock(clockOut)) === undefined) dropClock();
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
  await stopClockOutside(uri);
  const result = clockIn(documentContext(document, offset));
  if (result === undefined) return undefined;
  const applied = await editFile(uri, result.changes);
  if (applied && result.clock !== undefined) reportClock(document, result.clock);
  return result.message;
}

/** C-c C-x C-i: starts the clock on the entry at the cursor. */
async function clockInAtCursor(editor: vscode.TextEditor): Promise<boolean> {
  if (entryAtCursor(commandContext(editor)) === null) {
    say(NO_ENTRY);
    return false;
  }
  await stopClockOutside(editor.document.uri);
  const result = clockIn(commandContext(editor));
  return result === undefined ? false : applyResult(editor, result);
}

/** C-c C-x C-j, `org-clock-goto': shows the heading of the task the clock runs on. */
async function gotoClock(): Promise<boolean> {
  const running = trackedClock();
  const document = running && (await openClockDocument(running.uri));
  if (running === undefined || document === undefined) {
    say(NO_CLOCK);
    return false;
  }
  const ctx = documentContext(document);
  const headline =
    ctx.clock === undefined ? null : headlineAt(ctx.src, ctx.tree, ctx.clock);
  const position = document.positionAt(headline?.begin ?? ctx.clock ?? running.offset);
  const editor = await vscode.window.showTextDocument(document, {
    selection: new vscode.Range(position, position),
  });
  editor.revealRange(
    new vscode.Range(position, position),
    vscode.TextEditorRevealType.InCenterIfOutsideViewport,
  );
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
  };
  const withEditor =
    (handler: (editor: vscode.TextEditor) => Promise<boolean>) =>
    async (): Promise<boolean> => {
      const editor = vscode.window.activeTextEditor;
      return editor ? handler(editor) : false;
    };
  const saying = (command: () => Promise<string>) => async (): Promise<void> =>
    say(await command());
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
    vscode.commands.registerCommand("org.clockMenu", clockMenu),
    vscode.commands.registerCommand(
      "org.updateclock",
      withEditor(async (editor) => {
        const result = updateClockTotal(commandContext(editor));
        if (result === undefined) say("Not on a CLOCK line");
        return result === undefined ? false : applyResult(editor, result);
      }),
    ),
  );
  tick();
  void restoreClock(context.workspaceState.get<SavedClock>(STATE_KEY)).then(save);
}
