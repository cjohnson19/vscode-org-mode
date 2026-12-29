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
} from "./entry";
import { hasSelection, targetHeadlines } from "./selection";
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

/** `org-log-done`: the `org.logDone` setting unless a `#+STARTUP:` word overrides it. */
export const logDone = (ctx: CommandContext): "time" | "note" | null => {
  const words: Record<string, "time" | "note" | null> = {
    logdone: "time",
    lognotedone: "note",
    nologdone: null,
  };
  const startup = ctx.settings.startup.filter((word) => word in words);
  if (startup.length > 0) return words[startup[startup.length - 1]];
  const configured = ctx.config.get<string>("logDone", "none");
  return configured === "time" || configured === "note" ? configured : null;
};

const logsStates = (todo: TodoSettings): boolean =>
  todo.sequences.some(({ keywords }) =>
    keywords.some(({ logging }) => logging !== null),
  );

const closedStamp = (ctx: CommandContext): string =>
  formatTimestamp(timestampOf(ctx.now, { active: false, time: ctx.now }));

/** The CLOSED bookkeeping `org-todo` does when a heading goes from `from` to `to`. */
const closedChanges = (
  ctx: CommandContext,
  headline: Headline,
  from: string | null,
  to: string | null,
): TextChange[] => {
  const { todo } = ctx.settings;
  const log = logDone(ctx);
  if (log === null && !logsStates(todo)) return [];
  const nowDone =
    to !== null && todo.done.includes(to) && !(from !== null && todo.done.includes(from));
  if (nowDone && log !== null) {
    return setPlanning(ctx.src, headline, "CLOSED", closedStamp(ctx));
  }
  const reopened =
    to === null ||
    (todo.active.includes(to) && !(from !== null && todo.active.includes(from)));
  return reopened && planningOf(headline)?.closed
    ? setPlanning(ctx.src, headline, "CLOSED", null)
    : [];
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

/**
 * `org-todo`: changes the TODO state of the entry the cursor is in, or with a
 * selection of every heading in it. Keeps the CLOSED stamp and the parents'
 * statistics cookies in step, and stops the clock that runs in an entry it
 * marks done. Undefined before the first heading.
 */
export const todo = (
  ctx: CommandContext,
  action: TodoAction = "cycle",
  options: TodoOptions = {},
): EditResult | undefined => {
  const changed = changeState(ctx, action, options);
  return changed?.stopsClock
    ? sequence(ctx, changed.result, stopClock)
    : changed?.result;
};

interface StateChange {
  result: EditResult;
  /** `org-clock-out-if-current': the entry the clock runs in reached a state that stops it. */
  stopsClock: boolean;
}

const changeState = (
  ctx: CommandContext,
  action: TodoAction,
  options: TodoOptions,
): StateChange | undefined => {
  const headlines = targetHeadlines(ctx);
  if (headlines.length === 0) return undefined;
  const settings = ctx.settings.todo;
  const keywords = todoKeywordsOf(settings);
  const states = new Map(
    headlines.map((headline): [Headline, string | null | undefined] => [
      headline,
      nextTodoState(settings, headline.todoKeyword, action, options),
    ]),
  );
  if ([...states.values()].includes(undefined)) {
    const name = typeof action === "object" && "keyword" in action ? action.keyword : "";
    return {
      result: { changes: [], message: `State "${name}" not valid in this file` },
      stopsClock: false,
    };
  }
  const stateOf = (headline: Headline): string | null =>
    states.has(headline) ? (states.get(headline) ?? null) : headline.todoKeyword;
  const counts = todoCookieCounts(ctx, headlines, stateOf);
  const changes = [
    ...headlines.flatMap((headline) => {
      const count = counts.get(headline);
      return rewriteHeading(
        ctx.src,
        headline,
        keywords,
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
    ...headlines.flatMap((headline) =>
      closedChanges(ctx, headline, headline.todoKeyword, stateOf(headline)),
    ),
  ];
  const stops = headlines.some((headline) => stopsClock(ctx, headline, stateOf(headline)));
  const done = (result: EditResult): StateChange => ({ result, stopsClock: stops });
  const [only] = headlines;
  const line = headingLineOf(ctx.src, only);
  if (hasSelection(ctx) || lineAt(ctx.src, ctx.cursor) !== line) return done({ changes });
  const state = stateOf(only);
  const message =
    state !== null && state === only.todoKeyword
      ? { message: `TODO state was already ${state}` }
      : {};
  // Org deletes the keyword region and inserts the new one in front of the
  // cursor, so a cursor anywhere in the region ends up right behind it.
  const region = keywordRegion(ctx.src.lines[line], only.todoKeyword);
  const column = ctx.cursor - ctx.src.starts[line];
  if (column < region.start || column > region.end) {
    return done({ changes, ...message });
  }
  const behind = region.start + 1 + (state === null ? 0 : state.length + 1);
  return done({
    changes,
    cursor: shiftOffset(changes, ctx.src.starts[line]) + behind,
    ...message,
  });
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
