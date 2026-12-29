import { TextChange } from "../edit";
import { Headline, OrgData } from "../element-types";
import {
  headlineAt,
  planningOf,
  propertyDrawerOf,
  rewriteHeading,
  setPlanning,
} from "../entry";
import { FileSettings } from "../file-settings";
import { findIndexFrom, matchAll } from "../iterate";
import { Source, lineAt, lineEnd } from "../source";
import {
  LocalDateTime,
  Timestamp,
  addDays,
  dayNumber,
  formatTimestamp,
  parseTimestamp,
  timestampOf,
} from "../timestamp";

/** The entry a remote action changes, in the file as it stands now. */
export interface EntryTarget {
  src: Source;
  tree: OrgData;
  settings: FileSettings;
  headline: Headline;
}

export type PlanKind = "SCHEDULED" | "DEADLINE";
export type Direction = "up" | "down";

/**
 * What the agenda can do to the entry behind a line. Each action returns the
 * changes to make in the entry's file; null means the action does not apply.
 */
export interface EntryActions {
  /** `org-todo`: moves the entry to its next TODO state. */
  todo: (target: EntryTarget, now: LocalDateTime) => TextChange[];
  /** `org-priority-up` and `org-priority-down`. */
  priority: (target: EntryTarget, direction: Direction) => TextChange[];
  /** `org-set-tags`: replaces the entry's own tags. */
  tags: (target: EntryTarget, tags: string[]) => TextChange[];
  /** `org-schedule` and `org-deadline`; a null stamp removes the date. */
  plan: (
    target: EntryTarget,
    kind: PlanKind,
    stamp: Timestamp | null,
  ) => TextChange[];
  /** `org-agenda-date-later`: moves the timestamp at `pos` by `days`. */
  shiftDate: (
    target: EntryTarget,
    pos: number,
    days: number,
    now: LocalDateTime,
  ) => TextChange[] | null;
  /** `org-clock-in`. */
  clockIn: (target: EntryTarget, now: LocalDateTime) => TextChange[];
  /** `org-clock-out` for the clock running in this entry. */
  clockOut: (target: EntryTarget, now: LocalDateTime) => TextChange[] | null;
}

/** Turns what was typed at a date prompt into a timestamp, or null when it is no date. */
export type DateParser = (input: string, now: LocalDateTime) => Timestamp | null;

/** Reads `2027-01-05` and `2027-01-05 14:30`, and nothing else. */
export const parseIsoDate: DateParser = (input) => {
  const match =
    /^\s*(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?\s*$/.exec(input);
  if (match === null) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const date = { year, month, day };
  const real = addDays(date, 0);
  const valid =
    real.month === month &&
    real.day === day &&
    (match[4] === undefined || (hour < 24 && minute < 60));
  return valid
    ? timestampOf(date, {
        time: match[4] === undefined ? null : { hour, minute },
      })
    : null;
};

const nextKeyword = (all: string[], current: string | null): string | null =>
  (current === null ? all[0] : all[all.indexOf(current) + 1]) ?? null;

const cycleTodo = ({ src, headline, settings }: EntryTarget): TextChange[] =>
  rewriteHeading(src, headline, settings.todo, {
    todoKeyword: nextKeyword(settings.todo.all, headline.todoKeyword),
  });

const rank = (priority: string): number =>
  /^\d+$/.test(priority) ? Number(priority) : priority.charCodeAt(0);

/**
 * `org-priority` going up or down: an entry without a priority gets the
 * default one, and a step past the highest or lowest removes the priority.
 */
const shiftedPriority = (
  current: string | null,
  direction: Direction,
  { highest, lowest, default: standard }: FileSettings["priorities"],
): string | null => {
  if (current === null) return standard;
  const next = rank(current) + (direction === "up" ? -1 : 1);
  if (next < rank(highest) || next > rank(lowest)) return null;
  return /^\d+$/.test(current) ? String(next) : String.fromCharCode(next);
};

const shiftPriority = (
  { src, headline, settings }: EntryTarget,
  direction: Direction,
): TextChange[] =>
  rewriteHeading(src, headline, settings.todo, {
    priority: shiftedPriority(headline.priority, direction, settings.priorities),
  });

const setTags = (
  { src, headline, settings }: EntryTarget,
  tags: string[],
): TextChange[] => rewriteHeading(src, headline, settings.todo, { tags });

const plan = (
  { src, headline }: EntryTarget,
  kind: PlanKind,
  stamp: Timestamp | null,
): TextChange[] =>
  setPlanning(src, headline, kind, stamp === null ? null : formatTimestamp(stamp));

/** The entry's SCHEDULED or DEADLINE stamp. */
export const plannedStamp = (
  headline: Headline,
  kind: PlanKind,
): Timestamp | null => {
  const planning = planningOf(headline);
  const raw = kind === "SCHEDULED" ? planning?.scheduled : planning?.deadline;
  return raw ? parseTimestamp(raw) : null;
};

/** A new date for a planning stamp, which keeps its repeater and warning as Org does. */
export const replanned = (
  current: Timestamp | null,
  date: Timestamp,
): Timestamp => ({
  ...date,
  repeater: date.repeater ?? current?.repeater ?? null,
  warning: date.warning ?? current?.warning ?? null,
});

const STAMP = String.raw`[<[]\d{4}-\d{2}-\d{2}[^\]>\n]*[\]>]`;
const STAMP_OR_RANGE = new RegExp(`(${STAMP})(?:(--?-?)(${STAMP}))?`, "g");

/**
 * Both ends of a range move together. A single date in the past moved one
 * day later goes straight to today, Org's
 * `org-agenda-move-date-from-past-immediately-to-today`.
 */
const shiftDate = (
  { src }: EntryTarget,
  pos: number,
  days: number,
  now: LocalDateTime,
): TextChange[] | null => {
  const line = lineAt(src, pos);
  const column = pos - src.starts[line];
  const match = matchAll(STAMP_OR_RANGE, src.lines[line]).find(
    (found) =>
      found.index <= column && column <= found.index + found[0].length,
  );
  const first = match ? parseTimestamp(match[1]) : null;
  if (!match || first === null) return null;
  const second = match[3] ? parseTimestamp(match[3]) : null;
  const behind = dayNumber(now) - dayNumber(first.date);
  const by = days === 1 && second === null && behind > 0 ? behind : days;
  const moved = (stamp: Timestamp): string =>
    formatTimestamp({ ...stamp, date: addDays(stamp.date, by) });
  const start = src.starts[line] + match.index;
  return [
    {
      start,
      end: start + match[0].length,
      text: moved(first) + (second ? match[2] + moved(second) : ""),
    },
  ];
};

const HEADING = /^\*+ /;
const DRAWER_END = /^[ \t]*:END:[ \t]*$/i;
const CLOCK_DRAWER = /^[ \t]*:LOGBOOK:[ \t]*$/i;
const OPEN_CLOCK = /^([ \t]*CLOCK:[ \t]*)(\[[^\]\n]+\])[ \t]*$/i;

const inactiveNow = (now: LocalDateTime): string =>
  formatTimestamp(timestampOf(now, { active: false, time: now }));

/** The line after an entry's heading, planning line and property drawer. */
const bodyStart = (src: Source, headline: Headline): number => {
  const last = propertyDrawerOf(headline) ?? planningOf(headline);
  return last === null
    ? lineAt(src, headline.begin) + 1
    : lineAt(src, last.end - 1) + 1;
};

const sectionEnd = (src: Source, from: number): number => {
  const next = findIndexFrom(src.lines, from, src.lines.length, (line) =>
    HEADING.test(line),
  );
  return next === -1 ? src.lines.length : next;
};

/** A new clock goes first in the entry's LOGBOOK drawer, which is made when missing. */
const clockIn = ({ src, headline }: EntryTarget, now: LocalDateTime): TextChange[] => {
  const line = bodyStart(src, headline);
  const clock = `CLOCK: ${inactiveNow(now)}`;
  const at = lineEnd(src, line - 1);
  const hasDrawer =
    CLOCK_DRAWER.test(src.lines[line] ?? "") &&
    findIndexFrom(src.lines, line, sectionEnd(src, line), (text) =>
      DRAWER_END.test(text),
    ) !== -1;
  return hasDrawer
    ? [{ start: lineEnd(src, line), end: lineEnd(src, line), text: `\n${clock}` }]
    : [{ start: at, end: at, text: `\n:LOGBOOK:\n${clock}\n:END:` }];
};

const minutesOf = (time: LocalDateTime): number =>
  dayNumber(time) * 1440 + time.hour * 60 + time.minute;

const twoDigits = (value: number): string => (value < 10 ? `0${value}` : `${value}`);

/** The line of the clock still running in the entry that starts at `headline`. */
const openClockLine = (src: Source, headline: Headline): number => {
  const first = lineAt(src, headline.begin) + 1;
  return findIndexFrom(src.lines, first, sectionEnd(src, first), (text) =>
    OPEN_CLOCK.test(text),
  );
};

/** The entry with the first clock still running in a file. */
export const runningClockHeadline = (
  src: Source,
  tree: OrgData,
): Headline | null => {
  const line = findIndexFrom(src.lines, 0, src.lines.length, (text) =>
    OPEN_CLOCK.test(text),
  );
  return line === -1 ? null : headlineAt(src, tree, src.starts[line]);
};

const clockOut = (
  { src, headline }: EntryTarget,
  now: LocalDateTime,
): TextChange[] | null => {
  const line = openClockLine(src, headline);
  const match = line === -1 ? null : OPEN_CLOCK.exec(src.lines[line]);
  const started = match ? parseTimestamp(match[2]) : null;
  if (!match || started === null || started.time === null) return null;
  const minutes = Math.max(
    minutesOf(now) - minutesOf({ ...started.date, ...started.time }),
    0,
  );
  const hours = Math.floor(minutes / 60);
  const duration = `${hours < 10 ? " " : ""}${hours}:${twoDigits(minutes % 60)}`;
  return [
    {
      start: src.starts[line],
      end: lineEnd(src, line),
      text: `${match[1]}${match[2]}--${inactiveNow(now)} => ${duration}`,
    },
  ];
};

/**
 * The actions as the agenda does them on its own: plain state cycling with no
 * logging or repeating, and clocks with no running-clock bookkeeping.
 */
export const defaultEntryActions: EntryActions = {
  todo: cycleTodo,
  priority: shiftPriority,
  tags: setTags,
  plan,
  shiftDate,
  clockIn,
  clockOut,
};
