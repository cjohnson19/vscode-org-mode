import { stopClock, stopsClock } from "./clock";
import {
  CommandContext,
  EditResult,
  TextChange,
  sequence,
  shiftOffset,
} from "./edit";
import { Headline } from "./element-types";
import {
  headingLineOf,
  planningOf,
  rewriteHeading,
  setPlanning,
  setProperty,
} from "./entry";
import { entryElements } from "./log-drawer";
import { LogNote, settleLog } from "./log-note";
import { LogSettings, logSettings, loggingProperty } from "./log-settings";
import {
  cancelRepeater,
  dropSingleSchedule,
  repeatProblem,
  repeats,
  shiftRepeaters,
  stateAfterRepeat,
} from "./repeaters";
import { hasSelection, sameHeadline, targetHeadlines } from "./selection";
import { lineAt } from "./source";
import {
  headingCookieChanges,
  todoCookieCounts,
  withCookies,
} from "./statistics";
import { tagsColumn } from "./tags";
import { formatTimestamp, timestampOf } from "./timestamp";
import { TodoSettings, todoKeywordsOf } from "./todo-keywords";

/**
 * What `org-todo` can be asked for. `cycle` is the plain command, `right`
 * and `left` are S-RIGHT and S-LEFT, which walk every keyword in order.
 */
export type TodoAction =
  | "cycle"
  | "right"
  | "left"
  | "none"
  | "done"
  | "nextset"
  | "previousset"
  | { keyword: string }
  | { index: number };

export interface TodoOptions {
  /** True when the command just before was this same one, which makes type keywords cycle. */
  repeated?: boolean;
  /** As with C-u: ask for a note on the change, whatever the settings log. */
  note?: boolean;
  /** As with a prefix argument of -1: set the repeater of the entry's date to zero first, so that it stays done. */
  cancelRepeater?: boolean;
}

const sequenceOf = (todo: TodoSettings, keyword: string | null) =>
  todo.sequences.find(({ keywords }) =>
    keywords.some(({ name }) => name === keyword),
  );

const setHead = (
  todo: TodoSettings,
  current: string | null,
  step: 1 | -1,
): string | null => {
  const heads = todo.sequences.flatMap(({ keywords }) =>
    keywords.slice(0, 1).map(({ name }) => name),
  );
  const ordered = step === 1 ? heads : [...heads].reverse();
  const head = sequenceOf(todo, current)?.keywords[0]?.name;
  const at = head === undefined ? -1 : ordered.indexOf(head);
  return (at === -1 ? undefined : ordered[at + 1]) ?? ordered[0] ?? null;
};

/**
 * The state `org-todo` moves to from `current`. Undefined means the action
 * names a keyword the file does not have.
 */
export const nextTodoState = (
  todo: TodoSettings,
  current: string | null,
  action: TodoAction,
  options: TodoOptions = {},
): string | null | undefined => {
  const all = todo.all;
  const at = current === null ? -1 : all.indexOf(current);
  const next = all[at + 1] ?? null;
  const sequence = sequenceOf(todo, current);
  const doneWord = sequence?.done[0] ?? todo.done[0] ?? null;
  if (typeof action === "object") {
    if ("index" in action) return all[action.index - 1] ?? null;
    if (action.keyword === "") return null;
    return all.includes(action.keyword) ? action.keyword : undefined;
  }
  switch (action) {
    case "none":
      return null;
    case "done":
      return doneWord;
    case "right":
      return next;
    case "left":
      return at === 0 ? null : at === -1 ? all[all.length - 1] ?? null : all[at - 1];
    case "nextset":
      return setHead(todo, current, 1);
    case "previousset":
      return setHead(todo, current, -1);
    case "cycle": {
      if (at === -1) return all[0] ?? null;
      const finalDone = sequence?.done[sequence.done.length - 1];
      if (current === finalDone || next === null) return null;
      return sequence?.type === "type" && !options.repeated ? doneWord : next;
    }
  }
};

const nowStamp = (ctx: CommandContext): string =>
  formatTimestamp(timestampOf(ctx.now, { active: false, time: ctx.now }));

/** True for the actions Org logs nothing for: those that only pick another keyword set. */
const picksSet = (action: TodoAction): boolean =>
  action === "nextset" || action === "previousset";

const NO_LOGGING: LogSettings = { done: null, repeat: null, states: new Map() };

/** A log line on its way. Org has room for one at a time, and a later one replaces it. */
type PendingLog = Omit<LogNote, "at" | "time"> & { headline: Headline };

/** What moving `headline` from one state to another does besides changing the keyword. */
interface Transition {
  headline: Headline;
  from: string | null;
  to: string | null;
  /** True when a task that was not done is now. */
  nowDone: boolean;
  logs: LogSettings;
  log: PendingLog | null;
  /** Set for a task that repeats: the state it goes back to. */
  back?: string | null;
}

/** The part of `org-todo` that decides what to record. */
const transition = (
  ctx: CommandContext,
  headline: Headline,
  from: string | null,
  to: string | null,
  logs: LogSettings,
  options: TodoOptions = {},
): Transition => {
  const { done } = ctx.settings.todo;
  const nowDone =
    to !== null && done.includes(to) && !(from !== null && done.includes(from));
  const how = options.note
    ? "note"
    : (logs.states.get(to ?? "")?.enter ?? logs.states.get(from ?? "")?.leave ?? null);
  const log: PendingLog | null =
    to !== null && how !== null
      ? { purpose: "state", state: to, previous: from, how, headline }
      : nowDone && logs.done === "note"
        ? { purpose: "done", state: to, previous: from, how: "note", headline }
        : null;
  return { headline, from, to, nowDone, logs, log };
};

const withoutClosed = (ctx: CommandContext, headline: Headline): TextChange[] =>
  planningOf(headline)?.closed ? setPlanning(ctx.src, headline, "CLOSED", null) : [];

/** The CLOSED bookkeeping `org-todo` does, which it skips where nothing is logged. */
const closedChanges = (
  ctx: CommandContext,
  { headline, from, to, nowDone, logs }: Transition,
  options: TodoOptions,
): TextChange[] => {
  const { active } = ctx.settings.todo;
  if (logs.done === null && logs.states.size === 0 && !options.note) return [];
  if (nowDone && logs.done !== null) {
    return setPlanning(ctx.src, headline, "CLOSED", nowStamp(ctx));
  }
  const reopened =
    to === null || (active.includes(to) && !(from !== null && active.includes(from)));
  return reopened ? withoutClosed(ctx, headline) : [];
};

/**
 * The columns of a heading line that `org-todo` replaces: the keyword with
 * the spaces around it, or just the spaces after the stars.
 */
const keywordRegion = (
  line: string,
  keyword: string | null,
): { start: number; end: number } => {
  const start = /^\*+/.exec(line)?.[0].length ?? 0;
  const rest = line.slice(start);
  const spaces = /^ */.exec(rest)?.[0].length ?? 0;
  if (keyword === null) return { start, end: start + spaces };
  const after = rest.slice(spaces + keyword.length);
  const trailing = /^(?: +|[ \t]*$)/.exec(after)?.[0].length ?? 0;
  return { start, end: start + spaces + keyword.length + trailing };
};

/** Puts headings in the states `states` gives them, keeps the parents' statistics cookies in step, and makes the `extra` changes. */
const setStates = (
  ctx: CommandContext,
  states: Map<Headline, string | null>,
  extra: TextChange[],
): EditResult => {
  const headlines = [...states.keys()];
  const stateOf = (headline: Headline): string | null =>
    states.has(headline) ? (states.get(headline) ?? null) : headline.todoKeyword;
  const counts = todoCookieCounts(ctx, headlines, stateOf);
  const changes = [
    ...headlines.flatMap((headline) => {
      const count = counts.get(headline);
      return rewriteHeading(
        ctx.src,
        headline,
        todoKeywordsOf(ctx.settings.todo),
        {
          todoKeyword: stateOf(headline),
          ...(count ? { title: withCookies(headline.rawValue, count) } : {}),
        },
        tagsColumn(ctx),
      );
    }),
    ...[...counts]
      .filter(([headline]) => !states.has(headline))
      .flatMap(([headline, count]) => headingCookieChanges(ctx, headline, count)),
    ...extra,
  ];
  const [only] = headlines;
  const line = headingLineOf(ctx.src, only);
  if (hasSelection(ctx) || lineAt(ctx.src, ctx.cursor) !== line) return { changes };
  const state = stateOf(only);
  const message =
    state !== null && state === only.todoKeyword
      ? { message: `TODO state was already ${state}` }
      : {};
  // Org deletes the keyword region and inserts the new one in front of the
  // cursor, so a cursor anywhere in the region ends up right behind it.
  const region = keywordRegion(ctx.src.lines[line], only.todoKeyword);
  const column = ctx.cursor - ctx.src.starts[line];
  if (column < region.start || column > region.end) return { changes, ...message };
  const behind = region.start + 1 + (state === null ? 0 : state.length + 1);
  return {
    changes,
    cursor: shiftOffset(changes, ctx.src.starts[line]) + behind,
    ...message,
  };
};

const hasClock = (headline: Headline): boolean =>
  entryElements(headline).some(({ type }) => type === "clock");

/** Runs `step` on the entry of `headline`, in the text as `before` leaves it. */
const onEntry = (
  ctx: CommandContext,
  before: EditResult,
  headline: Headline,
  step: (after: CommandContext, entry: Headline) => EditResult,
): EditResult =>
  sequence(ctx, before, (after) => {
    const entry = sameHeadline(ctx, headline, after);
    return entry === null ? undefined : step(after, entry);
  });

/**
 * `org-auto-repeat-maybe` for an entry that was just marked done, in the text
 * as that left it: returns it to `back`, records the repeat in LAST_REPEAT
 * and moves its repeating dates on.
 */
const repeatEntry = (
  ctx: CommandContext,
  headline: Headline,
  back: string | null,
  logs: LogSettings,
): EditResult => {
  const steps: ((after: CommandContext, entry: Headline) => EditResult)[] = [
    (after, entry) => ({
      changes:
        logs.repeat !== null || hasClock(entry)
          ? setProperty(after.src, entry, "LAST_REPEAT", nowStamp(after))
          : [],
    }),
    (after, entry) => ({ changes: dropSingleSchedule(after, entry) }),
    shiftRepeaters,
  ];
  return steps.reduce(
    (before, step) => onEntry(ctx, before, headline, step),
    setStates(ctx, new Map([[headline, back]]), withoutClosed(ctx, headline)),
  );
};

/** The log line of a repeating task, given the one its done state or an entry before it left waiting. */
const repeatLog = (
  ctx: CommandContext,
  { headline, from, to, logs }: Transition,
  back: string | null,
  waiting: PendingLog | null,
): PendingLog | null => {
  // Going back is a state change of its own, which only a LOGGING property has logged.
  const local = loggingProperty(ctx, headline);
  const returned = local && transition(ctx, headline, to, back, local).log;
  const log = returned ?? waiting;
  if (logs.repeat === null) return log;
  if (log !== null) return logs.repeat === "note" ? { ...log, how: "note" } : log;
  return { purpose: "state", state: to, previous: from ?? "", how: logs.repeat, headline };
};

const pendingLog = (ctx: CommandContext, changed: Transition[]): PendingLog | null =>
  changed.reduce<PendingLog | null>((earlier, change) => {
    const waiting = change.log ?? earlier;
    return change.back === undefined
      ? waiting
      : repeatLog(ctx, change, change.back, waiting);
  }, null);

const changeStates = (
  ctx: CommandContext,
  action: TodoAction,
  options: TodoOptions,
): EditResult | undefined => {
  const headlines = targetHeadlines(ctx);
  if (headlines.length === 0) return undefined;
  const states = headlines.map(({ todoKeyword }) =>
    nextTodoState(ctx.settings.todo, todoKeyword, action, options),
  );
  if (states.includes(undefined)) {
    const name = typeof action === "object" && "keyword" in action ? action.keyword : "";
    return { changes: [], message: `State "${name}" not valid in this file` };
  }
  const changed = headlines.map((headline, index): Transition => {
    const from = headline.todoKeyword;
    const logs = logSettings(ctx, headline);
    const recorded = picksSet(action) ? NO_LOGGING : logs;
    const change = transition(ctx, headline, from, states[index] ?? null, recorded, options);
    return change.nowDone && repeats(ctx, headline)
      ? { ...change, back: stateAfterRepeat(ctx, headline, from) }
      : change;
  });
  const problem = changed
    .filter(({ back }) => back !== undefined)
    .map(({ headline }) => repeatProblem(ctx, headline))
    .find((found) => found !== null);
  if (problem) return { changes: [], message: problem };

  const moved = setStates(
    ctx,
    new Map(changed.map(({ headline, to }) => [headline, to])),
    changed.flatMap((change) => closedChanges(ctx, change, options)),
  );
  const stopped = changed.some(({ headline, to }) => stopsClock(ctx, headline, to))
    ? sequence(ctx, moved, stopClock)
    : moved;
  const repeated = changed.reduce(
    (before, { headline, back }) =>
      back === undefined
        ? before
        : onEntry(ctx, before, headline, (after, entry) =>
            repeatEntry(after, entry, back, logSettings(ctx, headline)),
          ),
    stopped,
  );
  const pending = pendingLog(ctx, changed);
  if (pending === null) return repeated;
  const { headline, ...line } = pending;
  return onEntry(ctx, repeated, headline, (_after, entry) => ({
    changes: [],
    note: { ...line, time: ctx.now, at: entry.begin },
  }));
};

/** `todo` with the log line it makes left in the result's `note`, for a command that has more to do before it is stored. */
export const todoUnlogged = (
  ctx: CommandContext,
  action: TodoAction = "cycle",
  options: TodoOptions = {},
): EditResult | undefined => {
  const headlines = targetHeadlines(ctx);
  if (!options.cancelRepeater || headlines.length === 0) {
    return changeStates(ctx, action, options);
  }
  const changes = headlines.flatMap((headline) => cancelRepeater(ctx, headline));
  return sequence(ctx, { changes }, (after) => changeStates(after, action, options));
};

/**
 * `org-todo`: changes the TODO state of the entry the cursor is in, or with a
 * selection of every heading in it. Keeps the CLOSED stamp and the parents'
 * statistics cookies in step, stops the clock that runs in an entry it marks
 * done, starts a repeating task over, and logs the change. A log line that
 * takes a note comes back as the result's `note`. As in Org one call logs one
 * line, also with several headings selected. Undefined before the first
 * heading.
 */
export const todo = (
  ctx: CommandContext,
  action: TodoAction = "cycle",
  options: TodoOptions = {},
): EditResult | undefined => {
  const result = todoUnlogged(ctx, action, options);
  return result && settleLog(ctx, result);
};

const onHeadingLine = (ctx: CommandContext): boolean =>
  /^\*+ /.test(ctx.src.lines[lineAt(ctx.src, ctx.cursor)] ?? "");

/** S-RIGHT on a heading line: the next keyword, through every sequence. */
export const todoRight = (ctx: CommandContext): EditResult | undefined =>
  onHeadingLine(ctx) ? todo(ctx, "right") : undefined;

/** S-LEFT on a heading line: the previous keyword. */
export const todoLeft = (ctx: CommandContext): EditResult | undefined =>
  onHeadingLine(ctx) ? todo(ctx, "left") : undefined;

/** One choice of the fast TODO selection: a keyword and the key that picks it. */
export interface TodoChoice {
  keyword: string;
  fastKey: string | null;
  done: boolean;
}

/** The states to offer for fast selection, in file order. */
export const todoChoices = (ctx: CommandContext): TodoChoice[] =>
  ctx.settings.todo.sequences.flatMap(({ keywords }) =>
    keywords.map(({ name, fastKey }) => ({
      keyword: name,
      fastKey,
      done: ctx.settings.todo.done.includes(name),
    })),
  );

/** True when some keyword declares a selection key, which is when Org offers fast selection. */
export const hasFastKeys = (ctx: CommandContext): boolean =>
  todoChoices(ctx).some(({ fastKey }) => fastKey !== null);
