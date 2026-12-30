import { EditResult, TextChange } from "../edit";
import { Headline, OrgData } from "../element-types";
import { planningOf, rewriteHeading, setPlanning } from "../entry";
import { FileSettings } from "../file-settings";
import { matchAll } from "../iterate";
import { Source, lineAt } from "../source";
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
  /** The URI of the entry's file, for what is kept by file, such as the running clock. */
  file?: string;
}

export type PlanKind = "SCHEDULED" | "DEADLINE";
export type Direction = "up" | "down";

/** The changes to make in the entry's file, with the note to ask for once they are made and what to say. */
export type EntryEdit = Pick<EditResult, "changes" | "note" | "message">;

/**
 * What the agenda can do to the entry behind a line. Each action returns the
 * changes to make in the entry's file; null means the action does not apply.
 */
export interface EntryActions {
  /** `org-todo`: moves the entry to its next TODO state. */
  todo: (target: EntryTarget, now: LocalDateTime) => EntryEdit;
  /** `org-priority-up` and `org-priority-down`. */
  priority: (target: EntryTarget, direction: Direction) => TextChange[];
  /** `org-set-tags`: replaces the entry's own tags. */
  tags: (target: EntryTarget, tags: string[]) => TextChange[];
  /** `org-schedule` and `org-deadline`; a null stamp removes the date. */
  plan: (
    target: EntryTarget,
    kind: PlanKind,
    stamp: Timestamp | null,
  ) => EntryEdit;
  /** `org-agenda-date-later`: moves the timestamp at `pos` by `days`. */
  shiftDate: (
    target: EntryTarget,
    pos: number,
    days: number,
    now: LocalDateTime,
  ) => TextChange[] | null;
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

const cycleTodo = ({ src, headline, settings }: EntryTarget): EntryEdit => ({
  changes: rewriteHeading(src, headline, settings.todo, {
    todoKeyword: nextKeyword(settings.todo.all, headline.todoKeyword),
  }),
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
): EntryEdit => ({
  changes: setPlanning(
    src,
    headline,
    kind,
    stamp === null ? null : formatTimestamp(stamp),
  ),
});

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

/**
 * The actions as the agenda does them on its own: plain state cycling with no
 * logging or repeating.
 */
export const defaultEntryActions: EntryActions = {
  todo: cycleTodo,
  priority: shiftPriority,
  tags: setTags,
  plan,
  shiftDate,
};
