import { Config, configOf } from "./config";
import { OrgData } from "./element-types";
import { FileSettings, configuredTodo, fileSettings } from "./file-settings";
import { LogNote } from "./log-note";
import { parseOrg } from "./parse";
import { Source, createSource } from "./source";
import { LocalDateTime } from "./timestamp";
import { todoKeywordsOf } from "./todo-keywords";

export { Config, configOf };

/** Replaces [start, end) of the text a command was given with `text`. */
export interface TextChange {
  start: number;
  end: number;
  text: string;
}

export interface EditResult {
  /** Changes that do not overlap; their offsets refer to the text before any of them. */
  changes: TextChange[];
  /** Cursor offset in the text after the changes. Left out, the cursor stays with its text. */
  cursor?: number;
  /** With `cursor`, the other end of a selection to leave. */
  anchor?: number;
  /** Something to tell the user, as Org does in the echo area. */
  message?: string;
  /**
   * Where the CLOCK line of the running clock starts in the text after the
   * changes, or null when the command stopped the clock. Left out by commands
   * that leave the clock as it is.
   */
  clock?: number | null;
  /** A log line that waits for the user to write its note. Its entry is given in the text after the changes. */
  note?: LogNote;
}

export interface CommandContext {
  src: Source;
  tree: OrgData;
  settings: FileSettings;
  config: Config;
  cursor: number;
  /** The selected range; `start === end` without a selection. */
  selection: { start: number; end: number };
  now: LocalDateTime;
  /** Where the CLOCK line of the running clock starts, when the clock runs in this text. */
  clock?: number;
}

/**
 * An editing command as a function of the document. Returning undefined means
 * the command does not apply at the cursor, so a dispatcher can try the next.
 */
export type CoreCommand = (ctx: CommandContext) => EditResult | undefined;

const ordered = (changes: TextChange[]): TextChange[] =>
  [...changes].sort((a, b) => a.start - b.start || a.end - b.end);

export const applyChanges = (text: string, changes: TextChange[]): string => {
  const { out, at } = ordered(changes).reduce(
    (acc, change) => ({
      out: acc.out + text.slice(acc.at, change.start) + change.text,
      at: change.end,
    }),
    { out: "", at: 0 },
  );
  return out + text.slice(at);
};

/**
 * Where `offset` of the old text ends up after `changes`. Text inserted at
 * the offset lands after it, and an offset inside replaced text keeps its
 * distance from the start as far as the new text reaches.
 */
export const shiftOffset = (changes: TextChange[], offset: number): number =>
  ordered(changes).reduce((shifted, change) => {
    if (change.start >= offset) return shifted;
    const inserted = change.start === change.end;
    if (change.end < offset || inserted) {
      return shifted + change.text.length - (change.end - change.start);
    }
    const into = offset - change.start;
    return shifted - into + Math.min(into, change.text.length);
  }, offset);

/**
 * The change that turns `before`, which starts at `start`, into `after`,
 * narrowed to the part that differs so a cursor elsewhere in it stays put.
 */
export const minimalChange = (
  start: number,
  before: string,
  after: string,
): TextChange => {
  const shorter = Math.min(before.length, after.length);
  const prefix = Array.from({ length: shorter }).findIndex(
    (_, index) => before[index] !== after[index],
  );
  const head = prefix === -1 ? shorter : prefix;
  const suffix = Array.from({ length: shorter - head }).findIndex(
    (_, index) =>
      before[before.length - 1 - index] !== after[after.length - 1 - index],
  );
  const tail = suffix === -1 ? shorter - head : suffix;
  return {
    start: start + head,
    end: start + before.length - tail,
    text: after.slice(head, after.length - tail),
  };
};

export interface ContextOptions {
  cursor?: number;
  selection?: { start: number; end: number };
  config?: Config;
  now?: LocalDateTime;
  clock?: number;
}

const EPOCH: LocalDateTime = { year: 1970, month: 1, day: 1, hour: 0, minute: 0 };

export function createContext(text: string, options: ContextOptions = {}): CommandContext {
  const config = options.config ?? configOf();
  const tree = parseOrg(text, { todoKeywords: todoKeywordsOf(configuredTodo(config)) });
  const cursor = options.cursor ?? options.selection?.end ?? 0;
  return {
    src: createSource(text),
    tree,
    settings: fileSettings(tree, config),
    config,
    cursor,
    selection: options.selection ?? { start: cursor, end: cursor },
    now: options.now ?? EPOCH,
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  };
}

/** A command that is the first of `commands` to apply at the cursor. */
export const firstOf =
  (...commands: CoreCommand[]): CoreCommand =>
  (ctx) =>
    commands.reduce<EditResult | undefined>(
      (result, command) => result ?? command(ctx),
      undefined,
    );

/**
 * Runs `follow` on the document as `command` leaves it and reports both as
 * one edit. Org commands often end by calling another, such as the one that
 * refreshes statistics cookies.
 */
export const andThen =
  (command: CoreCommand, follow: CoreCommand): CoreCommand =>
  (ctx) => {
    const first = command(ctx);
    if (first === undefined) return undefined;
    const text = applyChanges(ctx.src.text, first.changes);
    const cursor = first.cursor ?? shiftOffset(first.changes, ctx.cursor);
    const second = follow(createContext(text, { config: ctx.config, now: ctx.now, cursor }));
    if (second === undefined || second.changes.length === 0) return first;
    const otherEnd =
      ctx.selection.start === ctx.cursor ? ctx.selection.end : ctx.selection.start;
    const anchor =
      first.cursor === undefined
        ? shiftOffset(first.changes, otherEnd)
        : (first.anchor ?? cursor);
    return {
      changes: [minimalChange(0, ctx.src.text, applyChanges(text, second.changes))],
      cursor: second.cursor ?? shiftOffset(second.changes, cursor),
      anchor: shiftOffset(second.changes, anchor),
      message: first.message ?? second.message,
    };
  };

/**
 * `first` followed by `second`, whose offsets refer to the text `first`
 * leaves, as changes to `text`. Changes that stay clear of each other are
 * kept apart, so the text between them is not replaced; otherwise the two
 * become one change.
 */
export const composeChanges = (
  text: string,
  first: TextChange[],
  second: TextChange[],
): TextChange[] => {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  const made = ordered(first).reduce<{ start: number; end: number; delta: number }[]>(
    (acc, change) => {
      const delta = acc[acc.length - 1]?.delta ?? 0;
      const start = change.start + delta;
      return [
        ...acc,
        {
          start,
          end: start + change.text.length,
          delta: delta + change.text.length - (change.end - change.start),
        },
      ];
    },
    [],
  );
  const clear = second.every((change) =>
    made.every(({ start, end }) => change.end < start || change.start > end),
  );
  if (!clear) {
    const after = applyChanges(applyChanges(text, first), second);
    return text === after ? [] : [minimalChange(0, text, after)];
  }
  const back = (offset: number): number =>
    offset - (made.filter(({ end }) => end < offset).slice(-1)[0]?.delta ?? 0);
  return [
    ...first,
    ...second.map((change) => ({
      start: back(change.start),
      end: back(change.end),
      text: change.text,
    })),
  ];
};

/** What a command that follows another gets: the context its edits left and where offsets of the first text went. */
export type Follow = (
  after: CommandContext,
  shift: (offset: number) => number,
) => EditResult | undefined;

/**
 * Where `offset`, the start of a line, is after `changes`. Unlike a cursor
 * it moves with its line when whole lines are put in right in front of it.
 */
export const shiftLineStart = (changes: TextChange[], offset: number): number => {
  const before = changes.filter(
    (change) =>
      change.start === offset && change.end === offset && change.text.endsWith("\n"),
  );
  return (
    shiftOffset(changes, offset) +
    before.reduce((length, change) => length + change.text.length, 0)
  );
};

/**
 * Runs `follow` on the text as `first` leaves it and reports both as one
 * edit of the text `ctx` has. The parse is redone, the file's settings are
 * kept, and the cursor, the selection and the running clock are carried over.
 */
export const sequence = (
  ctx: CommandContext,
  first: EditResult,
  follow: Follow,
): EditResult => {
  const text = applyChanges(ctx.src.text, first.changes);
  const cursor = first.cursor ?? shiftOffset(first.changes, ctx.cursor);
  const otherEnd =
    ctx.selection.start === ctx.cursor ? ctx.selection.end : ctx.selection.start;
  const anchor =
    first.cursor === undefined
      ? shiftOffset(first.changes, otherEnd)
      : (first.anchor ?? cursor);
  const clock =
    first.clock !== undefined
      ? first.clock
      : ctx.clock === undefined
        ? null
        : shiftLineStart(first.changes, ctx.clock);
  const after: CommandContext = {
    ...ctx,
    src: createSource(text),
    tree: parseOrg(text, { todoKeywords: todoKeywordsOf(ctx.settings.todo) }),
    cursor,
    selection: { start: Math.min(cursor, anchor), end: Math.max(cursor, anchor) },
    clock: clock ?? undefined,
  };
  const second = follow(after, (offset) => shiftOffset(first.changes, offset));
  if (second === undefined) return first;
  const note =
    second.note ??
    (first.note && { ...first.note, at: shiftLineStart(second.changes, first.note.at) });
  const settled =
    second.clock !== undefined
      ? second.clock
      : typeof first.clock === "number"
        ? shiftLineStart(second.changes, first.clock)
        : first.clock;
  return {
    changes: composeChanges(ctx.src.text, first.changes, second.changes),
    cursor: second.cursor ?? shiftOffset(second.changes, cursor),
    anchor:
      second.cursor === undefined
        ? shiftOffset(second.changes, anchor)
        : (second.anchor ?? second.cursor),
    ...(second.message ?? first.message
      ? { message: second.message ?? first.message }
      : {}),
    ...(settled === undefined ? {} : { clock: settled }),
    ...(note === undefined ? {} : { note }),
  };
};
