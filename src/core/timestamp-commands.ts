// Ports of the commands in org.el that insert and change timestamps:
// `org-timestamp', `org-timestamp-change' and what it calls, `org-deadline'
// and `org-schedule'. They work on the stamp's text as Org does, so whatever
// Org keeps of a hand-written stamp is kept here too.

import {
  CommandContext,
  EditResult,
  TextChange,
  applyChanges,
  createContext,
  minimalChange,
  shiftLineStart,
} from "./edit";
import { Headline } from "./element-types";
import { PlanningKind, headlineAt, planningOf, setPlanning } from "./entry";
import { matchAll } from "./iterate";
import { LogNote, settleLog } from "./log-note";
import { logPlanning } from "./log-settings";
import { CLOCK_PREFIX } from "./patterns";
import { PreferFuture, ReadDateResult, describeReadDate, readDate } from "./read-date";
import { lineAt, lineEnd } from "./source";
import {
  DAY_NAMES,
  LocalDateTime,
  TimeOfDay,
  Timestamp,
  dayNumber,
  formatTime,
  formatTimestamp,
  normalizeDateTime,
  weekday,
} from "./timestamp";
import { flattenElements } from "./traverse";

type Span = [number, number];

/** Where the cursor is in a stamp; a number is how far into the range, repeater and warning parts. */
type StampPart =
  | "bracket"
  | "after"
  | "year"
  | "month"
  | "day"
  | "hour"
  | "minute"
  | number;

export type StampField = "year" | "month" | "day" | "hour" | "minute";

/** A match of `org-ts-regexp3' on a line; spans are columns. */
interface StampMatch {
  begin: number;
  end: number;
  text: string;
  year: Span;
  month: Span;
  day: Span;
  dayName: Span | null;
  hour: Span | null;
  minute: Span | null;
}

const DATE_PARTS = String.raw`(\d{4})-(\d{2})-(\d{2})`;
const NAME = String.raw`[^\]+0-9>\r\n -]+`;
/** org-ts-regexp3: groups are year, month, day, day name, hour, minute. */
const STAMP = new RegExp(
  String.raw`[[<]${DATE_PARTS}(?: *(${NAME}))?(?: (\d{1,2}):(\d{2}))?[^\]>\n]{0,16}[\]>]`,
  "g",
);
/** org-ts-regexp0, which reads the date and time out of a stamp. */
const STAMP_FIELDS = new RegExp(
  String.raw`${DATE_PARTS}(?: +${NAME})?(?: +(\d{1,2}):(\d{2}))?`,
);

const stampMatch = (match: RegExpExecArray): StampMatch => {
  const begin = match.index;
  const afterDay = begin + 11;
  const [text, , , , name, hour] = match;
  const nameStart = afterDay + (/^ */.exec(text.slice(11))?.[0].length ?? 0);
  const dayName: Span | null =
    name === undefined ? null : [nameStart, nameStart + name.length];
  const hourStart = (dayName ? dayName[1] : afterDay) + 1;
  const hourSpan: Span | null =
    hour === undefined ? null : [hourStart, hourStart + hour.length];
  return {
    begin,
    end: begin + text.length,
    text,
    year: [begin + 1, begin + 5],
    month: [begin + 6, begin + 8],
    day: [begin + 9, afterDay],
    dayName,
    hour: hourSpan,
    minute: hourSpan ? [hourSpan[1] + 1, hourSpan[1] + 3] : null,
  };
};

const stampsIn = (line: string): StampMatch[] => matchAll(STAMP, line).map(stampMatch);

/** The stamp on `line` that column `at` is in or right after, as `org-at-timestamp-p' finds it. */
const stampAtColumn = (line: string, at: number): StampMatch | null =>
  stampsIn(line).find((stamp) => stamp.begin <= at && at <= stamp.end) ?? null;

const inSpan = (at: number, span: Span | null): boolean =>
  span !== null && span[0] <= at && at <= span[1];

const partAt = (stamp: StampMatch, at: number): StampPart => {
  if (at === stamp.begin || at === stamp.end - 1) return "bracket";
  if (at === stamp.end) return "after";
  if (inSpan(at, stamp.year)) return "year";
  if (inSpan(at, stamp.month)) return "month";
  if (inSpan(at, stamp.hour)) return "hour";
  if (inSpan(at, stamp.minute)) return "minute";
  if (inSpan(at, stamp.day) || inSpan(at, stamp.dayName)) return "day";
  const tail = stamp.minute?.[1] ?? stamp.dayName?.[1];
  return tail !== undefined && at > tail ? at - tail : "day";
};

interface CursorLine {
  line: number;
  start: number;
  text: string;
  column: number;
}

const cursorLine = ({ src, cursor }: CommandContext): CursorLine => {
  const line = lineAt(src, cursor);
  const start = src.starts[line];
  // An empty document has no lines at all.
  return { line, start, text: src.lines[line] ?? "", column: cursor - start };
};

const pad = (value: number, width = 2): string =>
  "0".repeat(Math.max(width - String(value).length, 0)) + String(value);

const isoDate = ({ year, month, day }: LocalDateTime): string =>
  `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

/** A stamp as `org-insert-timestamp' writes it; `extra` goes before the closing bracket. */
const stampText = (
  time: LocalDateTime,
  options: { withTime: boolean; inactive: boolean; extra?: string },
): string => {
  const body =
    `${isoDate(time)} ${DAY_NAMES[weekday(time)]}` +
    (options.withTime ? ` ${formatTime(time)}` : "") +
    (options.extra ?? "");
  return options.inactive ? `[${body}]` : `<${body}>`;
};

/** The date and time in a stamp, midnight when it has no time. */
export const stampTime = (text: string): LocalDateTime | null => {
  const match = STAMP_FIELDS.exec(text);
  return match === null
    ? null
    : {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4] ?? 0),
        minute: Number(match[5] ?? 0),
      };
};

const UNIT_STEPS = ["d", "w", "m", "y"];

/** The repeater or warning unit `steps` further along d, w, m, y, as Org's lookup table has it. */
const shiftUnit = (unit: string, steps: number): string => {
  const index = UNIT_STEPS.indexOf(unit) + steps;
  return index === -1 ? "d" : index === 4 ? "y" : (UNIT_STEPS[index] ?? "");
};

const EXTRA_PARTS = /(-([012][0-9]):([0-5][0-9]))?( +\+([0-9]+)([dmwy]))?( +-([0-9]+)([dmwy]))?/;

/**
 * `org-modify-ts-extra': changes the end time, repeater or warning at offset
 * `at` of a stamp's trailing part. `step` is what one change of the minutes
 * amounts to.
 */
const modifyExtra = (extra: string, at: number, amount: number, step: number): string => {
  const match = EXTRA_PARTS.exec(extra);
  if (match === null) return extra;
  const [, range, endHour, endMinute, repeater, repeat, repeatUnit, warning, warn, warnUnit] = match;
  const rangeEnd = range?.length ?? 0;
  const repeaterEnd = rangeEnd + (repeater?.length ?? 0);
  const warningEnd = repeaterEnd + (warning?.length ?? 0);
  const spliced = (span: Span, text: string): string =>
    extra.slice(0, span[0]) + text + extra.slice(span[1]);
  const numberSpan = (end: number, digits: string): Span => [end - 1 - digits.length, end - 1];

  if (range !== undefined && (inSpan(at, [1, 3]) || inSpan(at, [4, 6]))) {
    const onHour = inSpan(at, [1, 3]);
    const minute = Number(endMinute);
    const rest = minute % step;
    const rounded = onHour || rest === 0 ? minute : minute + (amount > 0 ? -rest : step - rest);
    const total = onHour ? minute : rounded + step * amount;
    const carry = total < 0 ? -1 : total > 59 ? 1 : 0;
    const hour = (((Number(endHour) + (onHour ? amount : 0) + carry) % 24) + 24) % 24;
    return spliced([0, rangeEnd], `-${pad(hour)}:${pad(total - 60 * carry)}`);
  }
  if (repeater !== undefined && inSpan(at, [repeaterEnd - 1, repeaterEnd])) {
    return spliced([repeaterEnd - 1, repeaterEnd], shiftUnit(repeatUnit, amount));
  }
  if (repeater !== undefined && inSpan(at, numberSpan(repeaterEnd, repeat))) {
    return spliced(numberSpan(repeaterEnd, repeat), String(Math.max(1, Number(repeat) + amount)));
  }
  if (warning !== undefined && inSpan(at, [warningEnd - 1, warningEnd])) {
    return spliced([warningEnd - 1, warningEnd], shiftUnit(warnUnit, amount));
  }
  if (warning !== undefined && inSpan(at, numberSpan(warningEnd, warn))) {
    return spliced(numberSpan(warningEnd, warn), String(Math.max(0, Number(warn) + amount)));
  }
  return extra;
};

const EXTRA = /((-[012][0-9]:[0-5][0-9])?( +[.+]?-?[-+][0-9]+[hdwmy](\/[0-9]+[hdwmy])?)*)[\]>]/;

interface StampChange {
  amount: number;
  /** The field to change; null takes the one at `part`. */
  field: StampField | null;
  /** Where the cursor is in the stamp. */
  part: StampPart;
  /**
   * Set for S-up and S-down: minutes snap to a multiple of this and move one
   * such step. Null moves them by exactly `amount`.
   */
  minuteStep: number | null;
}

/** A stamp's text after `org-timestamp-change', which also rewrites it in Org's standard form. */
const changedStamp = (text: string, change: StampChange): string => {
  const target = change.field ?? change.part;
  const extra = EXTRA.exec(text)?.[1] ?? "";
  const time = stampTime(text) as LocalDateTime;
  const step = target === "minute" ? (change.minuteStep ?? 1) : 1;
  const rest = time.minute % step;
  const snapped =
    rest === 0 ? time.minute : time.minute + (change.amount > 0 ? -rest : step - rest);
  const minuteMove =
    change.minuteStep === null ? change.amount : step * Math.sign(change.amount);
  const by = (field: StampField): number =>
    target !== field ? 0 : field === "minute" ? minuteMove : change.amount;
  const moved = normalizeDateTime({
    year: time.year + by("year"),
    month: time.month + by("month"),
    day: time.day + by("day"),
    hour: time.hour + by("hour"),
    minute: snapped + by("minute"),
  });
  const hasRange = /-[012][0-9]:[0-5][0-9]/.test(extra);
  const newExtra =
    (target === "hour" || target === "minute") && hasRange
      ? modifyExtra(extra, target === "hour" ? 2 : 5, change.amount, step)
      : typeof target === "number"
        ? modifyExtra(extra, target, change.amount, 1)
        : extra;
  return stampText(moved, {
    withTime: /^.{10}.*?[0-9]+:[0-9][0-9]/.test(text),
    inactive: text.startsWith("["),
    extra: newExtra,
  });
};

const CLOCK_LINE =
  /^([ \t]*CLOCK: *)([[<][^\]>]+[\]>])(-+)([[<][^\]>]+[\]>])([ \t]*=>.*)?/i;

/** Minutes since 1970, for comparing and subtracting wall-clock times. */
export const minutesOf = (time: LocalDateTime): number =>
  dayNumber(time) * 1440 + time.hour * 60 + time.minute;

/** The stamp `text` with `field` moved by exactly `amount`, in Org's standard form. */
export const movedStamp = (text: string, amount: number, field: StampField): string =>
  changedStamp(text, { amount, field, part: field, minuteStep: null });

const unchanged: StampChange = { amount: 0, field: "day", part: "day", minuteStep: null };

/**
 * `org-clock-update-time-maybe': a closed CLOCK line with both stamps in
 * standard form and its duration worked out again; any other line as it is.
 */
export const clockLineUpdated = (line: string): string => {
  const match = CLOCK_LINE.exec(line);
  if (match === null) return line;
  const [whole, head, first, dashes, second, total] = match;
  if (stampTime(first) === null || stampTime(second) === null) return line;
  const [from, to] = [first, second].map((stamp) => changedStamp(stamp, unchanged));
  const minutes =
    minutesOf(stampTime(to) as LocalDateTime) - minutesOf(stampTime(from) as LocalDateTime);
  const hours = Math.floor(Math.abs(minutes) / 60);
  const duration =
    minutes < 0
      ? `-${hours}:${pad(-minutes % 60)}`
      : `${hours < 10 ? " " : ""}${hours}:${pad(minutes % 60)}`;
  const rest = total === undefined ? line.slice(whole.length) : "";
  return `${head}${from}${dashes}${to}${rest} => ${duration}`;
};

const BRACKET_PAIRS: Record<string, string> = { "[": "<", "]": ">", "<": "[", ">": "]" };

/** `org-toggle-timestamp-type': makes the stamp at the cursor inactive, or active again. */
export const toggleTimestampType = (ctx: CommandContext): EditResult | undefined => {
  const { start, text, column } = cursorLine(ctx);
  const stamp = stampAtColumn(text, column);
  if (stamp === null) return undefined;
  const changes = matchAll(/[\][<>]/g, stamp.text).map(
    (match): TextChange => ({
      start: start + stamp.begin + match.index,
      end: start + stamp.begin + match.index + 1,
      text: BRACKET_PAIRS[match[0]],
    }),
  );
  return {
    changes,
    cursor: ctx.cursor,
    message: `Timestamp is now ${stamp.text.startsWith("[") ? "" : "in"}active`,
  };
};

interface ChangeOptions {
  /** As Org's S-up and S-down: minutes move by the rounding step of `org.timestampRoundingMinutes`. */
  rounded?: boolean;
}

/** Where Org leaves the cursor in the rewritten stamp: in the part it was in before. */
const cursorAfterChange = (stamp: StampMatch, part: StampPart, origin: number): number => {
  if (part === "day") {
    return Math.min(stamp.hour?.[0] ?? (stamp.dayName ? stamp.dayName[1] - 1 : origin), origin);
  }
  if (part === "hour") return Math.min(stamp.hour?.[1] ?? origin, origin);
  if (part === "minute") return Math.min(stamp.minute ? stamp.minute[1] - 1 : origin, origin);
  if (part === "after") return stamp.end;
  return typeof part === "number" ? Math.min(stamp.end - 1, origin) : origin;
};

/**
 * `org-timestamp-change': moves `field` of the stamp at the cursor by
 * `amount`, or the field the cursor is on when `field` is null. On a bracket
 * with no field named it toggles the stamp between active and inactive. On a
 * CLOCK line the duration follows.
 */
export const changeTimestamp = (
  ctx: CommandContext,
  amount: number,
  field: StampField | null,
  options: ChangeOptions = {},
): EditResult | undefined => {
  const { start, text, column } = cursorLine(ctx);
  const stamp = stampAtColumn(text, column);
  if (stamp === null) return undefined;
  const part = partAt(stamp, column);
  if (field === null && part === "bracket") return toggleTimestampType(ctx);
  const rounding = ctx.config.get<number[]>("timestampRoundingMinutes", [0, 5]);
  const changed = changedStamp(stamp.text, {
    amount,
    field,
    part,
    minuteStep: options.rounded ? Math.max(rounding[1] ?? 5, 1) : null,
  });
  const replaced = text.slice(0, stamp.begin) + changed + text.slice(stamp.end);
  const updated = clockLineUpdated(replaced);
  const rewritten = stampsIn(replaced).find((candidate) => candidate.begin === stamp.begin);
  const landed = rewritten ? cursorAfterChange(rewritten, part, column) : column;
  return {
    changes: text === updated ? [] : [minimalChange(start, text, updated)],
    cursor: start + Math.min(landed, updated.length),
  };
};

/** S-UP on a timestamp. A `count` moves the field by exactly that much, as a prefix argument does. */
export const timestampUp = (ctx: CommandContext, count?: number): EditResult | undefined =>
  changeTimestamp(ctx, count ?? 1, null, { rounded: count === undefined });

/** S-DOWN on a timestamp. */
export const timestampDown = (ctx: CommandContext, count?: number): EditResult | undefined =>
  changeTimestamp(ctx, -(count ?? 1), null, { rounded: count === undefined });

/** S-RIGHT on a timestamp: a day later, wherever the cursor is in it. */
export const timestampUpDay = (ctx: CommandContext, count = 1): EditResult | undefined =>
  changeTimestamp(ctx, count, "day");

/** S-LEFT on a timestamp. */
export const timestampDownDay = (ctx: CommandContext, count = 1): EditResult | undefined =>
  changeTimestamp(ctx, -count, "day");

/** C-c C-c on a timestamp: rewrites it in standard form, fixing the day name and a CLOCK line's total. */
export const normalizeTimestamp = (ctx: CommandContext): EditResult | undefined =>
  changeTimestamp(ctx, 0, "day");

/** What Org takes a step of each field to last, in minutes, when it turns a change into steps. */
const FIELD_MINUTES: Record<StampField, number> = {
  minute: 1,
  hour: 60,
  day: 1440,
  month: 1440 * 31,
  year: 1440 * 365.2,
};

const isField = (part: StampPart): part is StampField =>
  typeof part === "string" && part in FIELD_MINUTES;

/**
 * `org-clock-timestamps-change': on a CLOCK line moves the stamp at the
 * cursor as S-up and S-down do and the line's other stamp by as much, so the
 * time clocked stays what it was. Undefined off a CLOCK line or its stamps.
 */
const changeClockTimestamps = (
  ctx: CommandContext,
  direction: 1 | -1,
): EditResult | undefined => {
  const { start, text, column } = cursorLine(ctx);
  const stamp = CLOCK_PREFIX.test(text) ? stampAtColumn(text, column) : null;
  if (stamp === null) return undefined;
  const one = changeTimestamp(ctx, direction, null, { rounded: true });
  const stamps = stampsIn(text);
  const part = partAt(stamp, column);
  if (one === undefined || stamps.length < 2 || !isField(part)) return one;
  const [moved] = applyChanges(ctx.src.text, one.changes).slice(start).split("\n", 1);
  const onSecond = stamps[1].begin <= column;
  const [first, second] = stampsIn(moved);
  const [changed, other] = onSecond ? [second, first] : [first, second];
  const minutes =
    minutesOf(stampTime(changed.text) as LocalDateTime) -
    minutesOf(stampTime(stamp.text) as LocalDateTime);
  const follower = changedStamp(other.text, {
    amount: Math.round(minutes / FIELD_MINUTES[part]),
    field: part,
    part,
    minuteStep: null,
  });
  const updated = clockLineUpdated(
    moved.slice(0, other.begin) + follower + moved.slice(other.end),
  );
  const cursor = (one.cursor ?? ctx.cursor) - start;
  return {
    changes: text === updated ? [] : [minimalChange(start, text, updated)],
    cursor:
      start + (onSecond ? cursor + follower.length - other.text.length : cursor),
  };
};

/** C-S-UP on a CLOCK line. */
export const clockTimestampsUp = (ctx: CommandContext): EditResult | undefined =>
  changeClockTimestamps(ctx, 1);

/** C-S-DOWN on a CLOCK line. */
export const clockTimestampsDown = (ctx: CommandContext): EditResult | undefined =>
  changeClockTimestamps(ctx, -1);

/** What the date prompt starts from. */
export interface TimestampPrompt {
  /** The date and time that stand in for whatever the answer leaves out. */
  default: LocalDateTime;
  /** Text to start the answer with: the time of the stamp being changed. */
  initialInput: string;
}

const BOTH = String.raw`[[<](\d{4}-\d{2}-\d{2}(?: .*?)?)[\]>]`;
/** org-tr-regexp-both, anchored: a range of two stamps. */
const RANGE = new RegExp(`^${BOTH}--?-?${BOTH}`);

/** Where the brackets nearest before column `from` begin, or the start of the line. */
const beforeBrackets = (line: string, from: number): number =>
  line.slice(0, from).search(/[[<]*[^[<]*$/);

/** `org-at-date-range-p': the inner text of the stamp of a range that column `at` belongs to. */
const rangeStampAt = (line: string, at: number): string | null => {
  const first = beforeBrackets(line, at);
  const second = beforeBrackets(line, first);
  const found = [first, second]
    .map((start) => ({ start, match: RANGE.exec(line.slice(start)) }))
    .find(({ start, match }) => match !== null && start + match[0].length >= at);
  if (!found || found.match === null) return null;
  const { start, match } = found;
  const secondInner = start + match[0].length - 1 - match[2].length;
  return at < secondInner - 2 ? match[1] : match[2];
};

/** The stamp `org-timestamp' edits at the cursor: its text, with brackets unless it is half of a range. */
const editedStamp = (ctx: CommandContext): string | null => {
  const { text, column } = cursorLine(ctx);
  return rangeStampAt(text, column) ?? stampAtColumn(text, column)?.text ?? null;
};

/** `org-get-compact-tod': `10:00`, or `10:00+1:30` for a time range. */
const compactTime = (stamp: string): string => {
  const match = /(([012]?[0-9]):([0-5][0-9]))(-(([012]?[0-9]):([0-5][0-9])))?/.exec(stamp);
  if (match === null) return "";
  if (match[4] === undefined) return match[1];
  const minutes = Number(match[7]) - Number(match[3]);
  const hours = Number(match[6]) - Number(match[2]) - (minutes < 0 ? 1 : 0);
  const rest = minutes < 0 ? minutes + 60 : minutes;
  return `${match[1]}+${hours}${rest === 0 ? "" : `:${pad(rest)}`}`;
};

const roundHalfEven = (value: number): number => {
  const floor = Math.floor(value);
  const rest = value - floor;
  return rest > 0.5 || (rest === 0.5 && floor % 2 === 1) ? floor + 1 : floor;
};

/** `org-current-time': now, with the minutes rounded to the first of `org.timestampRoundingMinutes`. */
const currentTime = (ctx: CommandContext): LocalDateTime => {
  const step = ctx.config.get<number[]>("timestampRoundingMinutes", [0, 5])[0] ?? 0;
  return step < 1
    ? ctx.now
    : normalizeDateTime({ ...ctx.now, minute: step * roundHalfEven(ctx.now.minute / step) });
};

const promptFor = (ctx: CommandContext, stamp: string | null): TimestampPrompt => ({
  default: (stamp === null ? null : stampTime(stamp)) ?? currentTime(ctx),
  initialInput: stamp === null ? "" : compactTime(stamp),
});

/** What C-c . and C-c ! prompt with at the cursor: the stamp there is the default when there is one. */
export const timestampPrompt = (ctx: CommandContext): TimestampPrompt =>
  promptFor(ctx, editedStamp(ctx));

const reading = (ctx: CommandContext, answer: string, prompt: TimestampPrompt): ReadDateResult =>
  readDate(answer, ctx.now, {
    default: prompt.default,
    preferFuture: ctx.config.get<PreferFuture>("readDatePreferFuture", true),
    forceCompatibleDates: ctx.config.get("readDateForceCompatibleDates", true),
  });

/**
 * What Org's prompt shows while `answer` is typed: the default it starts
 * from and the stamp the answer makes so far.
 */
export const promptPreview = (
  ctx: CommandContext,
  answer: string,
  prompt: TimestampPrompt,
  options: { inactive?: boolean; withTime?: boolean } = {},
): string => {
  const shown =
    isoDate(prompt.default) + (options.withTime ? ` ${formatTime(prompt.default)}` : "");
  return `Date+time [${shown}]: ${describeReadDate(reading(ctx, answer, prompt), options)}`;
};

const endTimeExtra = (endTime: TimeOfDay | null): string =>
  endTime === null ? "" : `-${formatTime(endTime)}`;

export interface TimestampOptions {
  /** C-c ! instead of C-c .: square brackets. */
  inactive?: boolean;
  /** As with a prefix argument: write a time even when the answer has none. */
  withTime?: boolean;
  /** As with two prefix arguments: the current date and time, whatever the answer. */
  current?: boolean;
  /** The command was just used here: add `--` and a second stamp, making a range. */
  range?: boolean;
}

const REPEATER = /([.+-]+[0-9]+[hdwmy] ?)+/;

/**
 * `org-timestamp' once the prompt is answered with `answer`: inserts a stamp
 * at the cursor, or rewrites the one there, keeping its repeater.
 */
export const insertTimestamp = (
  ctx: CommandContext,
  answer: string,
  options: TimestampOptions = {},
): EditResult => {
  const inactive = options.inactive ?? false;
  const edited = editedStamp(ctx);
  const read = options.current ? null : reading(ctx, answer, promptFor(ctx, edited));
  const time = read?.dateTime ?? ctx.now;
  const withTime = read === null || read.time !== null || !!options.withTime;
  const inserted = (text: string): EditResult => ({
    changes: [{ start: ctx.cursor, end: ctx.cursor, text }],
    cursor: ctx.cursor + text.length,
  });
  if (edited !== null && options.range) {
    return inserted(`--${stampText(time, { withTime, inactive })}`);
  }
  const { start, text, column } = cursorLine(ctx);
  const stamp =
    stampAtColumn(text, column) ??
    stampAtColumn(text, column + (/^-*/.exec(text.slice(column))?.[0].length ?? 0));
  const extra = endTimeExtra(read?.endTime ?? null);
  if (edited === null || stamp === null) {
    return inserted(stampText(time, { withTime, inactive, extra }));
  }
  const repeater = REPEATER.exec(edited)?.[0];
  const written = stampText(time, {
    withTime,
    inactive,
    extra: extra + (repeater ? ` ${repeater}` : ""),
  });
  return {
    changes: [{ start: start + stamp.begin, end: start + stamp.end, text: written }],
    cursor: start + stamp.begin + written.length - (repeater ? 1 : 0),
    message: "Timestamp updated",
  };
};

export type PlanningDateKind = Exclude<PlanningKind, "CLOSED">;

/**
 * The entries a planning command acts on: every heading that starts inside
 * the selection, as Org loops over an active region, and otherwise the entry
 * at the cursor. Org does nothing for a region with no heading in it; a
 * selection is too easily left behind in an editor for that, so the entry at
 * the cursor stands in.
 */
const plannedEntries = (ctx: CommandContext): Headline[] => {
  const { start, end } = ctx.selection;
  const selected = flattenElements(ctx.tree).filter(
    (element): element is Headline =>
      element.type === "headline" && start <= element.begin && element.begin < end,
  );
  const atCursor = headlineAt(ctx.src, ctx.tree, ctx.cursor);
  return selected.length > 0 ? selected : atCursor ? [atCursor] : [];
};

const plannedStamp = (headline: Headline, kind: PlanningDateKind): string | null => {
  const planning = planningOf(headline);
  return (kind === "DEADLINE" ? planning?.deadline : planning?.scheduled) ?? null;
};

/**
 * What C-c C-d and C-c C-s prompt with: the entry's current date is the
 * default. With several entries selected each one's own date is its default,
 * so the prompt itself starts from now. Undefined when there is no entry.
 */
export const planningPrompt = (
  ctx: CommandContext,
  kind: PlanningDateKind,
): TimestampPrompt | undefined => {
  const entries = plannedEntries(ctx);
  if (entries.length === 0) return undefined;
  return promptFor(ctx, entries.length === 1 ? plannedStamp(entries[0], kind) : null);
};

const PLANNING_REPEATER = /[.+-]+[0-9]+[hdwmy](?:[/ ][-+]?[0-9]+[hdwmy])?/;

interface Planned {
  change: TextChange;
  message: string;
  log: PlanningLog | null;
}

type PlanningLog = Omit<LogNote, "at" | "time"> & { headline: Headline };

/**
 * What `org-log-reschedule' and `org-log-redeadline' have recorded when the
 * entry's date gives way to `stamp`, or with null is removed. A first date
 * and one that stays the same are not logged.
 */
const planningLog = (
  ctx: CommandContext,
  headline: Headline,
  kind: PlanningDateKind,
  stamp: string | null,
): PlanningLog | null => {
  const previous = plannedStamp(headline, kind);
  const how = logPlanning(ctx, kind);
  if (previous === null || how === null || previous === stamp) return null;
  const subject = kind === "DEADLINE" ? "deadline" : "schedule";
  const purpose = stamp === null ? (`del${subject}` as const) : (`re${subject}` as const);
  return { purpose, state: stamp, previous, how, headline };
};

/** `result` with the last of `logs`, which is all Org has room for, written or asked for. */
const withPlanningLog = (
  ctx: CommandContext,
  result: EditResult,
  logs: (PlanningLog | null)[],
): EditResult => {
  const [last] = logs.filter((log) => log !== null).slice(-1);
  if (!last) return result;
  const { headline, ...log } = last;
  const at = shiftLineStart(result.changes, headline.begin);
  return settleLog(ctx, { ...result, note: { ...log, time: ctx.now, at } });
};

/** The changes `changes` that give `headline` another date from elsewhere, with what Org logs of it. */
export const loggedPlanning = (
  ctx: CommandContext,
  headline: Headline,
  kind: PlanningDateKind,
  stamp: Timestamp | null,
  changes: TextChange[],
): EditResult => {
  const bare = stamp && formatTimestamp({ ...stamp, repeater: null, warning: null });
  return withPlanningLog(ctx, { changes }, [planningLog(ctx, headline, kind, bare)]);
};

const planEntry = (
  ctx: CommandContext,
  headline: Headline,
  kind: PlanningDateKind,
  answer: string,
): Planned => {
  const old = plannedStamp(headline, kind);
  const read = reading(ctx, answer, promptFor(ctx, old));
  const repeater = old === null ? undefined : PLANNING_REPEATER.exec(old)?.[0];
  const stampWith = (cookie: string): string =>
    stampText(read.dateTime, {
      withTime: read.time !== null,
      inactive: false,
      extra: endTimeExtra(read.endTime) + cookie,
    });
  const stamp = stampWith(repeater ? ` ${repeater}` : "");
  const before = ctx.src.text;
  const unclosed = applyChanges(before, setPlanning(ctx.src, headline, "CLOSED", null));
  const reparsed = createContext(unclosed, { config: ctx.config });
  const entry = headlineAt(reparsed.src, reparsed.tree, headline.begin);
  const after =
    entry === null
      ? unclosed
      : applyChanges(unclosed, setPlanning(reparsed.src, entry, kind, stamp));
  const planning = planningOf(headline);
  const regionEnd = lineEnd(ctx.src, lineAt(ctx.src, (planning ?? headline).begin));
  return {
    change: minimalChange(
      headline.begin,
      before.slice(headline.begin, regionEnd),
      after.slice(headline.begin, regionEnd + after.length - before.length),
    ),
    message: `${kind === "DEADLINE" ? "Deadline on" : "Scheduled to"} ${stamp}`,
    log: planningLog(ctx, headline, kind, stampWith("")),
  };
};

/**
 * `org-deadline' and `org-schedule' once the prompt is answered: writes the
 * date on the planning line of each entry, drops CLOSED and keeps a repeater
 * the old date had.
 */
export const setPlanningDate = (
  ctx: CommandContext,
  kind: PlanningDateKind,
  answer: string,
): EditResult | undefined => {
  const planned = plannedEntries(ctx).map((headline) =>
    planEntry(ctx, headline, kind, answer),
  );
  return planned.length === 0
    ? undefined
    : withPlanningLog(
        ctx,
        {
          changes: planned.map(({ change }) => change),
          message: planned[planned.length - 1].message,
        },
        planned.map(({ log }) => log),
      );
};

/**
 * C-u C-c C-d and C-u C-c C-s: takes the deadline or the scheduled date off
 * each entry. As in Org the message is about the last entry, and outside any
 * entry it says there was nothing to remove.
 */
export const removePlanningDate = (ctx: CommandContext, kind: PlanningDateKind): EditResult => {
  const deadline = kind === "DEADLINE";
  const dated = (headline: Headline) => plannedStamp(headline, kind) !== null;
  const entries = plannedEntries(ctx);
  const last = entries[entries.length - 1];
  const removed = deadline ? "Entry no longer has a deadline." : "Entry is no longer scheduled.";
  const absent = deadline ? "Entry had no deadline to remove" : "Entry was not scheduled";
  return withPlanningLog(
    ctx,
    {
      changes: entries
        .filter(dated)
        .flatMap((headline) => setPlanning(ctx.src, headline, kind, null)),
      message: last !== undefined && dated(last) ? removed : absent,
    },
    entries.map((headline) => planningLog(ctx, headline, kind, null)),
  );
};
