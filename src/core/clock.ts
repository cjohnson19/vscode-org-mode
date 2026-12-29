// Port of the parts of org-clock.el that read and write CLOCK lines: where a
// new clock goes (`org-clock-find-position'), what stopping and canceling one
// leave behind, and the sums behind the mode line string. The commands built
// on these are in clock-commands.ts.

import { CommandContext, EditResult, TextChange, sequence } from "./edit";
import { lastTextLine } from "./element-lines";
import { Clock, Drawer, Headline, OrgElement, PropertyDrawer } from "./element-types";
import { elementPathAt, headlineAt, propertyValue } from "./entry";
import {
  LogSpot,
  columnBefore,
  entryElements,
  logDrawer,
  logIntoDrawer,
  logStatesOrderReversed,
  metaDataColumn,
  metaDataEnd,
} from "./log-drawer";
import { CLOCK_PREFIX } from "./patterns";
import { entryProperty } from "./properties";
import { linkDisplayFormat } from "./refile";
import { Source, contentEnd, lineAt, lineEnd } from "./source";
import {
  TextBuffer,
  changesBetween,
  deleteRegion,
  insertAt,
  insertBeforePoint,
} from "./text-buffer";
import {
  LocalDateTime,
  Timestamp,
  dayNumber,
  formatTimestamp,
  parseTimestamp,
  timestampOf,
  timestampsIn,
} from "./timestamp";
import { flattenElements } from "./traverse";

const DEFAULT_DRAWER = "LOGBOOK";

/**
 * `org-clock-into-drawer' the function: a drawer name, the number of clock
 * lines from which they go into a drawer, or null for no drawer. An inherited
 * CLOCK_INTO_DRAWER property wins over the `org.clockIntoDrawer` setting.
 */
export const clockIntoDrawer = (
  ctx: CommandContext,
  headline: Headline,
): string | number | null => {
  const property = entryProperty(ctx, headline, "CLOCK_INTO_DRAWER", {
    inherit: true,
    literalNil: true,
  });
  const logDrawerName = (): string => logIntoDrawer(ctx, headline) ?? DEFAULT_DRAWER;
  if (property === "nil") return null;
  if (property === "t") return logDrawerName();
  if (property !== null && property.trim() !== "") {
    return /^[0-9]+$/.test(property) ? Number(property) : property;
  }
  const setting = ctx.config.get<boolean | number | string>("clockIntoDrawer", true);
  if (typeof setting === "string" && setting.trim() !== "") return setting;
  if (typeof setting === "number") return setting;
  return setting === false ? null : logDrawerName();
};

/** `org-clock-drawer-name': the drawer an entry's clock lines go in, when they go in one. */
export const clockDrawerName = (ctx: CommandContext, headline: Headline): string | null => {
  const into = clockIntoDrawer(ctx, headline);
  return typeof into === "number" ? (logIntoDrawer(ctx, headline) ?? DEFAULT_DRAWER) : into;
};

const inactiveStamp = (time: LocalDateTime): string =>
  formatTimestamp(timestampOf(time, { active: false, time }));

const minutesOf = (time: LocalDateTime): number =>
  dayNumber(time) * 1440 + time.hour * 60 + time.minute;

const twoDigits = (value: number): string => (value < 10 ? `0${value}` : `${value}`);

/** `org-duration-from-minutes' with Org's default format: `1:05`, and `1d 2:05` from a day on. */
export const durationFromMinutes = (minutes: number): string => {
  const total = Math.abs(Math.trunc(minutes));
  const days = Math.floor(total / 1440);
  const rest = total - days * 1440;
  return (
    (minutes < 0 ? "-" : "") +
    (days > 0 ? `${days}d ` : "") +
    `${Math.floor(rest / 60)}:${twoDigits(rest % 60)}`
  );
};

type Spot = Pick<LogSpot, "buffer" | "at" | "indent">;

const entryClocks = (headline: Headline): Clock[] =>
  entryElements(headline).filter((element): element is Clock => element.type === "clock");

/**
 * The entry's loose CLOCK lines collected into a new drawer, as
 * `org-clock-find-position' does once there are enough of them. Org takes
 * them from the last up, so the drawer holds them in reverse, and the new
 * clock goes after the first of them, or before the last when the log is
 * kept oldest first.
 */
const wrapped = (
  ctx: CommandContext,
  headline: Headline,
  clocks: Clock[],
  name: string,
): Spot => {
  const { src } = ctx;
  const taken = [...clocks].reverse().map((clock) => {
    const line = lineAt(src, clock.begin);
    return {
      start: src.starts[contentEnd(src, line, 0)],
      end: src.starts[line + 1],
      text: src.lines[line].trim(),
    };
  });
  const emptied = taken.reduce<TextBuffer>(
    (buffer, { start, end }) => deleteRegion(buffer, start, end),
    { text: src.text, point: ctx.cursor },
  );
  const at = metaDataEnd(src, headline);
  const open = `:${name}:\n`;
  const lines = taken.map(({ text }) => `${text}\n`);
  const buffer = insertBeforePoint(
    insertAt(emptied, at, `${lines.join("")}:END:\n`),
    at,
    open,
  );
  const before = logStatesOrderReversed(ctx) ? lines.slice(0, 1) : lines.slice(0, -1);
  return { buffer, at: at + open.length + before.join("").length, indent: 0 };
};

/** `org-clock-find-position': where the CLOCK line of a new clock in `headline` goes. */
const clockSpot = (ctx: CommandContext, headline: Headline): Spot => {
  const { src } = ctx;
  const into = clockIntoDrawer(ctx, headline);
  const name = clockDrawerName(ctx, headline);
  const existing = name === null ? null : logDrawer(ctx, headline, name);
  if (existing) return existing;
  const clocks = entryClocks(headline);
  const buffer: TextBuffer = { text: src.text, point: ctx.cursor };
  if (clocks.length === 0) {
    if (name !== null && (typeof into !== "number" || into < 2)) {
      return logDrawer(ctx, headline, name, { create: true, clock: true }) as LogSpot;
    }
    const end = metaDataEnd(src, headline);
    const atLineStart = src.text[end - 1] === "\n";
    return {
      buffer: atLineStart ? buffer : insertBeforePoint(buffer, end, "\n"),
      at: atLineStart ? end : end + 1,
      indent: metaDataColumn(src, headline),
    };
  }
  if (name !== null && (typeof into !== "number" || clocks.length + 1 >= into)) {
    return wrapped(ctx, headline, clocks, name);
  }
  const next = logStatesOrderReversed(ctx) ? clocks[0] : clocks[clocks.length - 1];
  return {
    buffer,
    at: src.starts[lineAt(src, next.begin)],
    indent: columnBefore(src, elementPathAt(src, ctx.tree, next.begin)),
  };
};

/**
 * Starts a clock in `headline` at the current time. The result's `clock` is
 * where the new CLOCK line starts. A cursor at the place the line goes ends
 * up after it, as in Org.
 */
export const startClock = (ctx: CommandContext, headline: Headline): EditResult => {
  const spot = clockSpot(ctx, headline);
  const line = `${" ".repeat(spot.indent)}CLOCK: ${inactiveStamp(ctx.now)}\n`;
  const buffer = insertBeforePoint(spot.buffer, spot.at, line);
  return {
    changes: changesBetween(ctx.src.text, buffer.text),
    cursor: buffer.point,
    clock: spot.at,
  };
};

const isEmptyDrawer = (element: OrgElement): element is Drawer | PropertyDrawer =>
  (element.type === "drawer" || element.type === "property-drawer") &&
  element.contentsBegin === null;

/** The deletion `org-remove-empty-drawer-at' makes: the drawer's lines, not the blank ones after it. */
const drawerRemoval = (src: Source, drawer: Drawer | PropertyDrawer): TextChange => ({
  start: drawer.begin,
  end: src.starts[lastTextLine(src, drawer) + 1],
  text: "",
});

/**
 * `org-clock-remove-empty-clock-drawer': removes the clock drawers that hold
 * nothing in the entry that starts at `begin` and in the entries below it.
 */
const removeEmptyClockDrawers = (
  ctx: CommandContext,
  begin: number,
): EditResult | undefined => {
  const headline = headlineAt(ctx.src, ctx.tree, begin);
  if (headline === null) return undefined;
  const entries = flattenElements(headline).filter(
    (element): element is Headline => element.type === "headline",
  );
  const changes = entries.flatMap((entry) => {
    const name = clockDrawerName(ctx, entry);
    return name === null
      ? []
      : entryElements(entry)
          .filter(
            (element): element is Drawer =>
              isEmptyDrawer(element) &&
              element.type === "drawer" &&
              element.name.toUpperCase() === name.toUpperCase(),
          )
          .map((drawer) => drawerRemoval(ctx.src, drawer));
  });
  return { changes };
};

/** `org-keyword-time-regexp' at the start of a line: the keyword and what is inside the stamp's brackets. */
const KEYWORD_TIME =
  /^[ \t]*(SCHEDULED:|DEADLINE:|CLOSED:|CLOCK:) *[[<]([^\]>\n]+)[\]>]/i;

const stampTime = (inside: string): LocalDateTime | null => {
  const stamp = parseTimestamp(`[${inside}]`);
  return stamp === null
    ? null
    : { ...stamp.date, hour: stamp.time?.hour ?? 0, minute: stamp.time?.minute ?? 0 };
};

/** When the open CLOCK line `line` was started; null for any other line. */
export const clockStart = (line: string): LocalDateTime | null => {
  const match = /^[ \t]*CLOCK: *\[([^\]>\n]+)\][ \t]*$/.exec(line);
  return match ? stampTime(match[1]) : null;
};

/**
 * `org-clock-out' without the state change: closes the CLOCK line at
 * `ctx.clock` with the current time and the time spent, removes it when
 * `org.clockOutRemoveZeroTimeClocks` is set and no time was spent, and
 * removes clock drawers left empty. A result with no `clock` means the clock
 * could not be stopped and still runs.
 */
export const stopClock = (ctx: CommandContext): EditResult => {
  if (ctx.clock === undefined) return { changes: [], message: "No active clock" };
  const { src } = ctx;
  const line = lineAt(src, ctx.clock);
  const start = src.starts[line];
  const match = KEYWORD_TIME.exec(src.lines[line] ?? "");
  const began = match?.[1] === "CLOCK:" ? stampTime(match[2]) : null;
  if (!match || began === null) {
    return { changes: [], message: "Clock start time is gone" };
  }
  const minutes = minutesOf(ctx.now) - minutesOf(began);
  const hours = Math.floor(minutes / 60);
  const rest = minutes - 60 * hours;
  const ended = inactiveStamp(ctx.now);
  const stampEnd = start + match[0].length;
  const total = `${String(hours).padStart(2)}:${twoDigits(rest)}`;
  const closed = insertAt(
    deleteRegion({ text: src.text, point: ctx.cursor }, stampEnd, lineEnd(src, line)),
    stampEnd,
    `--${ended} => ${total}`,
  );
  const remove =
    minutes === 0 && ctx.config.get<boolean>("clockOutRemoveZeroTimeClocks", false);
  const newline = closed.text.indexOf("\n", start);
  const buffer = remove
    ? deleteRegion(closed, start, newline === -1 ? closed.text.length : newline + 1)
    : closed;
  const stopped: EditResult = {
    changes: changesBetween(src.text, buffer.text),
    cursor: buffer.point,
    message:
      `Clock stopped at ${ended} after ${durationFromMinutes(minutes)}` +
      (remove ? " => LINE REMOVED" : ""),
    clock: null,
  };
  const headline = headlineAt(src, ctx.tree, start);
  return headline === null
    ? stopped
    : sequence(ctx, stopped, (after) => removeEmptyClockDrawers(after, headline.begin));
};

/**
 * `org-clock-cancel': removes the CLOCK line at `ctx.clock`, and the drawer
 * around it when that leaves it empty.
 */
export const cancelClock = (ctx: CommandContext): EditResult => {
  if (ctx.clock === undefined) return { changes: [], message: "No active clock" };
  const { src } = ctx;
  const line = lineAt(src, ctx.clock);
  const canceled = { message: "Clock canceled", clock: null };
  if (!CLOCK_PREFIX.test(src.lines[line] ?? "")) return { changes: [], ...canceled };
  const removed = {
    start: Math.max(src.starts[line] - 1, 0),
    end: lineEnd(src, line),
    text: "",
  };
  return sequence(ctx, { changes: [removed], ...canceled }, (after) => {
    const path = elementPathAt(after.src, after.tree, removed.start);
    const element = path[path.length - 1];
    return {
      changes: isEmptyDrawer(element) ? [drawerRemoval(after.src, element)] : [],
    };
  });
};

/** True when the running clock is in the entry of `headline` itself, not in one below it. */
export const isClockedEntry = (ctx: CommandContext, headline: Headline): boolean =>
  ctx.clock !== undefined &&
  headline.begin < ctx.clock &&
  headlineAt(ctx.src, ctx.tree, ctx.clock) === headline;

/**
 * `org-clock-out-if-current': true when moving `headline` to `state` stops
 * the clock, which `org.clockOutWhenDone` decides: any done state, or the
 * states it lists.
 */
export const stopsClock = (
  ctx: CommandContext,
  headline: Headline,
  state: string | null,
): boolean => {
  const when = ctx.config.get<boolean | string[]>("clockOutWhenDone", true);
  const states = Array.isArray(when) ? when : when ? ctx.settings.todo.done : [];
  return state !== null && states.includes(state) && isClockedEntry(ctx, headline);
};

/** `org-clock--mode-line-heading': the heading without keyword, priority and tags, links shown as their descriptions. */
export const clockHeading = (headline: Headline): string =>
  linkDisplayFormat(headline.rawValue);

const stampMinutes = ({ date, time }: Timestamp): number =>
  minutesOf({ ...date, hour: time?.hour ?? 0, minute: time?.minute ?? 0 });

/** The minutes one CLOCK line counts for in `org-clock-sum', between `since` and `until`. */
const clockedMinutes = (clock: Clock, since: number | null, until: number | null): number => {
  const [range] = timestampsIn(clock.value ?? "");
  if (range?.rangeEnd) {
    const from = stampMinutes(range.stamp);
    const to = stampMinutes(range.rangeEnd);
    return Math.max(
      (until === null ? to : Math.min(to, until)) -
        (since === null ? from : Math.max(from, since)),
      0,
    );
  }
  const naked = clock.value === null ? /^(\d+):(\d+)$/.exec(clock.duration ?? "") : null;
  return naked ? Number(naked[1]) * 60 + Number(naked[2]) : 0;
};

/**
 * `org-clock-sum' for one subtree: the minutes clocked in `headline` and the
 * entries below it, counting only time from `since` on and up to `until`
 * when those are given. Clocks that still run count for nothing.
 */
export const clockSum = (
  headline: Headline,
  since: LocalDateTime | null = null,
  until: LocalDateTime | null = null,
): number =>
  flattenElements(headline)
    .filter((element): element is Clock => element.type === "clock")
    .reduce(
      (sum, clock) =>
        sum +
        clockedMinutes(
          clock,
          since === null ? null : minutesOf(since),
          until === null ? null : minutesOf(until),
        ),
      0,
    );

export interface SumStart {
  /** The time from which clocked time counts; null for all of it. */
  since: LocalDateTime | null;
  /** What Org adds to its message when the clock starts. */
  note: string;
}

/**
 * `org-clock-get-sum-start': which earlier clock time the running total of
 * an entry includes, from its CLOCK_MODELINE_TOTAL property or the
 * `org.clockModeLineTotal` setting.
 */
export const clockSumStart = (ctx: CommandContext, headline: Headline): SumStart => {
  const total =
    entryProperty(ctx, headline, "CLOCK_MODELINE_TOTAL") ??
    ctx.config.get<string>("clockModeLineTotal", "auto");
  const repeat = propertyValue(headline, "LAST_REPEAT");
  const lastRepeat = repeat === null ? null : (timestampsIn(repeat)[0]?.stamp ?? null);
  if (total === "current") {
    return { since: ctx.now, note: "showing time in current clock instance" };
  }
  if (total === "today") {
    return { since: { ...ctx.now, hour: 0, minute: 0 }, note: "showing today's task time." };
  }
  if (total === "all" || (total === "auto" && repeat === null)) {
    return { since: null, note: "showing entire task time." };
  }
  if (total === "repeat" || total === "auto") {
    return {
      since: lastRepeat && {
        ...lastRepeat.date,
        hour: lastRepeat.time?.hour ?? 0,
        minute: lastRepeat.time?.minute ?? 0,
      },
      note: "showing task time since last repeat.",
    };
  }
  return { since: null, note: "" };
};

export interface RunningClock {
  /** Where the CLOCK line starts. */
  offset: number;
  /** The start stamp as written, brackets included. */
  stamp: string;
  start: LocalDateTime;
  /** The heading as Org shows it in the mode line. */
  heading: string;
  /** Minutes clocked on the task before this clock, as far as the mode line total counts them. */
  total: number;
}

/** What the mode line needs to know of the clock whose open CLOCK line is at `offset`; null when no such line is there. */
export const runningClock = (ctx: CommandContext, offset: number): RunningClock | null => {
  const { src } = ctx;
  const line = lineAt(src, offset);
  const text = src.lines[line] ?? "";
  const start = clockStart(text);
  if (start === null) return null;
  const headline = headlineAt(src, ctx.tree, src.starts[line]);
  return {
    offset: src.starts[line],
    stamp: text.slice(text.indexOf("["), text.indexOf("]") + 1),
    start,
    heading: headline ? clockHeading(headline) : "???",
    total: headline ? clockSum(headline, clockSumStart(ctx, headline).since) : 0,
  };
};

/** `org-clock-get-clock-string' without an effort estimate: `[1:05] (Heading)`. */
export const clockString = (clock: RunningClock, now: LocalDateTime): string => {
  const elapsed = minutesOf(now) - minutesOf(clock.start);
  return `[${durationFromMinutes(elapsed + clock.total)}] (${clock.heading})`;
};
