import * as vscode from "vscode";
import { RunningClock, clockHeading, clockStart, runningClock } from "./core/clock";
import { CommandContext, TextChange, shiftLineStart } from "./core/edit";
import { headlineAt } from "./core/entry";
import { allHeadlines } from "./core/selection";
import { Source, createSource, lineAt } from "./core/source";
import { localDateTime } from "./core/timestamp";
import { editorConfig, parsedDocument } from "./org-document";

/** The one clock that runs, as Org has it: its open CLOCK line and what the status bar shows of it. */
export interface TrackedClock extends RunningClock {
  /** The file the CLOCK line is in. */
  uri: string;
}

/** A task the clock ran on, as `org-clock-history' keeps it. */
export interface ClockedTask {
  uri: string;
  /** Where the heading starts. */
  offset: number;
  /** The heading as the status bar shows it, to find the task again when its place is lost. */
  heading: string;
}

let tracked: TrackedClock | undefined;
let history: ClockedTask[] = [];
const changed = new vscode.EventEmitter<void>();

/** Fires when a clock starts or stops, the running one gets another start time, or the history changes. */
export const onDidChangeClock = changed.event;

export const trackedClock = (): TrackedClock | undefined => tracked;

/** The tasks clocked lately, the latest first. */
export const clockHistory = (): ClockedTask[] => history;

export const setClockHistory = (tasks: ClockedTask[]): void => {
  history = tasks;
};

const set = (clock: TrackedClock | undefined): void => {
  tracked = clock;
  changed.fire();
};

/** The first stamp of a CLOCK line, brackets included, which is all `org-clock-out' looks at. */
const stampOf = (line: string): string | null =>
  /^[ \t]*CLOCK: *(\[[^\]>\n]+\])/.exec(line)?.[1] ?? null;

const isOpen = (line: string): boolean => clockStart(line) !== null;

const nearest = (offsets: number[], to: number): number | undefined =>
  [...offsets].sort((a, b) => Math.abs(a - to) - Math.abs(b - to))[0];

/**
 * Where the running clock's line starts in `src`, the text of the file at
 * `uri` as it is now. The line is looked for where edits left it, then by its
 * start stamp, and a line still open in its place with another stamp is the
 * clock with its start changed. Undefined when the clock runs in another
 * file, or when its line is gone: the clock then still counts as running, as
 * in Org, but nothing can be done to its line.
 */
export function clockOffset(uri: vscode.Uri | string, src: Source): number | undefined {
  const file = typeof uri === "string" ? vscode.Uri.parse(uri) : uri;
  if (tracked === undefined || tracked.uri !== file.toString()) return undefined;
  const { offset, stamp } = tracked;
  const line = lineAt(src, Math.min(offset, src.text.length));
  const text = src.lines[line] ?? "";
  if (stampOf(text) === stamp) {
    tracked = { ...tracked, offset: src.starts[line] };
    return tracked.offset;
  }
  const moved = nearest(
    src.lines.flatMap((other, index) =>
      isOpen(other) && stampOf(other) === stamp ? [src.starts[index]] : [],
    ),
    offset,
  );
  if (moved !== undefined) {
    tracked = { ...tracked, offset: moved };
    return moved;
  }
  const start = clockStart(text);
  const restamped = stampOf(text);
  if (start === null || restamped === null) return undefined;
  set({ ...tracked, offset: src.starts[line], stamp: restamped, start });
  return src.starts[line];
}

/** What a core command sees of `document` when it is not run from an editor: the cursor at `cursor`, nothing selected. */
export function documentContext(document: vscode.TextDocument, cursor = 0): CommandContext {
  const parsed = parsedDocument(document);
  return {
    ...parsed,
    config: editorConfig(document.uri),
    cursor,
    selection: { start: cursor, end: cursor },
    now: localDateTime(new Date()),
    clock: clockOffset(document.uri, parsed.src),
  };
}

/**
 * Takes in what an edit of `document` said of the clock: the offset of the
 * CLOCK line of the clock that runs now, or null when the clock that ran in
 * the document was stopped.
 */
export function reportClock(document: vscode.TextDocument, clock: number | null): void {
  const uri = document.uri.toString();
  if (clock === null) {
    if (tracked?.uri === uri) set(undefined);
    return;
  }
  const ctx = documentContext(document);
  const running = runningClock(ctx, clock);
  const headline = running && headlineAt(ctx.src, ctx.tree, running.offset);
  if (headline) {
    const length = Math.max(ctx.config.get<number>("clockHistoryLength", 5), 1);
    const task = { uri, offset: headline.begin, heading: running.heading };
    history = [
      task,
      ...history.filter((other) => other.uri !== uri || other.offset !== task.offset),
    ].slice(0, length);
  }
  set(running === null ? undefined : { ...running, uri });
}

/**
 * Where the heading of `task` starts in `ctx`, the text of its file as it is
 * now: where edits left it, or else at the nearest heading of that name.
 */
export function taskOffset(task: ClockedTask, ctx: CommandContext): number | undefined {
  return nearest(
    allHeadlines(ctx.tree)
      .filter((headline) => clockHeading(headline) === task.heading)
      .map((headline) => headline.begin),
    task.offset,
  );
}

/** Forgets the running clock without touching its file. */
export const dropClock = (): void => set(undefined);

/** Keeps the clock on its line while its file is edited, and with its file when that is renamed. */
export const trackClockEdits = (): vscode.Disposable =>
  vscode.Disposable.from(
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      const uri = document.uri.toString();
      const changes = contentChanges.map(
        (change): TextChange => ({
          start: change.rangeOffset,
          end: change.rangeOffset + change.rangeLength,
          text: change.text,
        }),
      );
      history = history.map((task) =>
        task.uri === uri ? { ...task, offset: shiftLineStart(changes, task.offset) } : task,
      );
      if (tracked === undefined || tracked.uri !== uri) return;
      tracked = { ...tracked, offset: shiftLineStart(changes, tracked.offset) };
      const line = document.lineAt(document.positionAt(tracked.offset)).text;
      if (stampOf(line) !== tracked.stamp) {
        clockOffset(document.uri, createSource(document.getText()));
      }
    }),
    vscode.workspace.onDidRenameFiles(({ files }) => {
      const renamedTo = (uri: string): string =>
        files.find(({ oldUri }) => oldUri.toString() === uri)?.newUri.toString() ?? uri;
      history = history.map((task) => ({ ...task, uri: renamedTo(task.uri) }));
      set(tracked && { ...tracked, uri: renamedTo(tracked.uri) });
    }),
  );
