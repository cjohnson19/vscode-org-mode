import { closestRepeat, leadDays } from "./calendar";
import { DatedBlock, DatedStamp, Planned, fileIndex } from "./entries";
import { ACTIVE_STAMP, formatItem, priorityValue } from "./format";
import { escapeRegExp } from "../patterns";
import {
  AgendaFile,
  AgendaItem,
  AgendaOptions,
  Entry,
  ItemType,
} from "./types";

/** `org-deadline-past-days` and `org-scheduled-past-days`. */
const PAST_DAYS = 10000;

const TIME_IN_STAMP = / ([012]?\d:\d\d)/;

interface Draft {
  type: ItemType;
  entry: Entry;
  pos: number;
  extra: string;
  time: string | boolean;
  remove?: RegExp;
  /** Added to the priority to give the urgency; null leaves the item unranked. */
  urgency: number | null;
  timeColumn: boolean;
  /** Text to show in place of the heading line. */
  text?: string;
}

const priorityOf = (file: AgendaFile, text: string): number =>
  priorityValue(
    text,
    file.settings.priorities.lowest,
    file.settings.priorities.default,
  );

/**
 * `org-agenda-highlight-todo`: an item that starts with a TODO keyword gets
 * exactly one space after it.
 */
const withSingleSpaceAfterKeyword = (file: AgendaFile, text: string): string => {
  const keywords = file.settings.todo.all.map(escapeRegExp).join("|");
  return keywords === ""
    ? text
    : text.replace(new RegExp(`^(\\.*(?:${keywords})) +`), "$1 ");
};

const item = (file: AgendaFile, draft: Draft): AgendaItem => {
  const formatted = formatItem({
    extra: draft.extra,
    text: draft.text ?? draft.entry.head,
    category: draft.entry.category,
    tags: draft.entry.tags,
    time: draft.time,
    remove: draft.remove,
    timeColumn: draft.timeColumn,
  });
  const priority = priorityOf(file, formatted.line);
  return {
    type: draft.type,
    file: file.id,
    entry: draft.entry,
    pos: draft.pos,
    text: withSingleSpaceAfterKeyword(file, formatted.text),
    time: formatted.time,
    timeOfDay: formatted.timeOfDay,
    extra: draft.extra,
    priority,
    urgency: draft.urgency === null ? null : draft.urgency + priority,
  };
};

const isDone = (entry: Entry): boolean => entry.headline.todoType === "done";

const pad = (value: number, width: number): string =>
  " ".repeat(Math.max(width - String(value).length, 0)) + value;

/** The time a planning stamp gives its item on the stamp's own days. */
const planningTime = (stamp: string): string | true => {
  const match = TIME_IN_STAMP.exec(stamp);
  return match ? `${stamp.slice(match.index + 1)} ` : true;
};

export interface Day {
  /** The day the entries are for and today, in days since 1970-01-01. */
  current: number;
  today: number;
}

const stampItems = (
  file: AgendaFile,
  stamps: DatedStamp[],
  { current, today }: Day,
  options: AgendaOptions,
): AgendaItem[] =>
  stamps
    .filter((stamp) => {
      if (options.skipTimestampIfDone && isDone(stamp.entry)) return false;
      if (stamp.day === current) return true;
      if (!stamp.repeats) return false;
      const past = closestRepeat(stamp.raw, Math.min(current, today), "past");
      const future =
        current <= today ? past : closestRepeat(stamp.raw, current, "future");
      return current === past || current === future;
    })
    .map((stamp) =>
      item(file, {
        type: "timestamp",
        entry: stamp.entry,
        pos: stamp.pos,
        extra: "",
        time: stamp.raw,
        remove: ACTIVE_STAMP,
        urgency: 0,
        timeColumn: true,
      }),
    );

const blockItems = (
  file: AgendaFile,
  blocks: DatedBlock[],
  { current }: Day,
  options: AgendaOptions,
): AgendaItem[] =>
  blocks
    .filter(
      (block) =>
        block.firstDay <= current &&
        current <= block.lastDay &&
        !(options.skipTimestampIfDone && isDone(block.entry)),
    )
    .map((block) => {
      const single = block.firstDay === block.lastDay;
      return item(file, {
        type: "block",
        entry: block.entry,
        pos: block.pos,
        extra: single
          ? ""
          : `(${current - block.firstDay + 1}/${block.lastDay - block.firstDay + 1}): `,
        time: single
          ? `<${block.first}>--<${block.last}>`
          : current === block.firstDay
            ? `<${block.first}>`
            : current === block.lastDay
              ? `<${block.last}>`
              : false,
        urgency: 0,
        timeColumn: true,
      });
    });

/** The repeat of a planning stamp that a day after today shows; its own date otherwise. */
const futureRepeat = (planned: Planned, { current, today }: Day): number =>
  current <= today
    ? planned.day
    : (closestRepeat(planned.stamp, current, "future") ?? planned.day);

const deadlineItems = (
  file: AgendaFile,
  deadlines: Planned[],
  day: Day,
  options: AgendaOptions,
): AgendaItem[] =>
  deadlines.flatMap((planned) => {
    const { current, today } = day;
    const isToday = current === today;
    const deadline = planned.day;
    const repeat = futureRepeat(planned, day);
    const diff = deadline - current;
    const onItsDay = current === deadline || current === repeat;
    const warning = leadDays(planned.stamp, options.deadlineWarningDays);
    const shown =
      onItsDay ||
      (isToday && (deadline > current ? diff <= warning : -diff <= PAST_DAYS));
    const done = isDone(planned.entry);
    if (!shown || (done && (options.skipDeadlineIfDone || deadline !== current))) {
      return [];
    }
    const upcoming = isToday && deadline > today;
    return [
      item(file, {
        type: upcoming ? "upcoming-deadline" : "deadline",
        entry: planned.entry,
        pos: planned.pos,
        extra:
          isToday && deadline < today
            ? `${pad(-diff, 2)} d. ago: `
            : upcoming
              ? `In ${pad(diff, 3)} d.: `
              : "Deadline:  ",
        time: onItsDay ? planningTime(planned.stamp) : false,
        urgency: isToday ? -diff : 0,
        timeColumn: true,
      }),
    ];
  });

const scheduledItems = (
  file: AgendaFile,
  scheduled: Planned[],
  day: Day,
  options: AgendaOptions,
): AgendaItem[] =>
  scheduled.flatMap((planned) => {
    const { current, today } = day;
    const isToday = current === today;
    const schedule = planned.day;
    const repeat = futureRepeat(planned, day);
    const diff = current - schedule;
    const delay = leadDays(planned.stamp, 0, true);
    const onItsDay = current === schedule || current === repeat;
    const hidden =
      (delay > 0 && diff < delay) ||
      diff > PAST_DAYS ||
      schedule > current ||
      (!onItsDay && !isToday);
    const done = isDone(planned.entry);
    if (hidden || (done && (options.skipScheduledIfDone || schedule !== current))) {
      return [];
    }
    const past = schedule < today;
    return [
      item(file, {
        type: past ? "past-scheduled" : "scheduled",
        entry: planned.entry,
        pos: planned.pos,
        extra: isToday && past ? `Sched.${pad(diff, 2)}x: ` : "Scheduled: ",
        time: onItsDay ? planningTime(planned.stamp) : false,
        urgency: 99 + diff,
        timeColumn: true,
      }),
    ];
  });

/** `org-agenda-get-day-entries`: what `file` puts on a day, in the order Org collects it. */
export const dayItems = (
  file: AgendaFile,
  day: Day,
  options: AgendaOptions,
): AgendaItem[] => {
  const index = fileIndex(file);
  return [
    ...deadlineItems(file, index.deadlines, day, options),
    ...scheduledItems(file, index.scheduled, day, options),
    ...blockItems(file, index.blocks, day, options),
    ...stampItems(file, index.stamps, day, options),
  ];
};

/**
 * `org-agenda-get-todos`: the file's unfinished TODO entries, or with
 * `keywords` the entries in one of those states, done ones included.
 */
export const todoItems = (
  file: AgendaFile,
  keywords: string[] | null,
): AgendaItem[] =>
  fileIndex(file)
    .entries.filter(
      ({ headline, skipped }) =>
        !skipped &&
        headline.todoKeyword !== null &&
        (keywords === null
          ? headline.todoType === "todo"
          : keywords.includes(headline.todoKeyword)),
    )
    .map((entry) =>
      item(file, {
        type: "todo",
        entry,
        pos: entry.headline.begin,
        extra: "",
        time: true,
        urgency: 1,
        timeColumn: false,
      }),
    );

/** `org-get-heading`: keyword, priority, title and tags with single spaces between. */
const normalizedHeading = ({ headline }: Entry): string =>
  [
    headline.todoKeyword,
    headline.priority ? `[#${headline.priority}]` : null,
    headline.rawValue,
    headline.tags.length > 0 ? `:${headline.tags.join(":")}:` : null,
  ]
    .filter((part) => part !== null)
    .join(" ");

/** The entries of `file` that `matches` selects, as a match view lists them. */
export const matchItems = (
  file: AgendaFile,
  matches: (entry: Entry) => boolean,
): AgendaItem[] =>
  fileIndex(file)
    .entries.filter((entry) => matches(entry) && !entry.skipped)
    .map((entry) =>
      item(file, {
        type: "tagsmatch",
        entry,
        pos: entry.headline.begin,
        extra: "",
        time: false,
        urgency: null,
        timeColumn: false,
        text: normalizedHeading(entry),
      }),
    );
