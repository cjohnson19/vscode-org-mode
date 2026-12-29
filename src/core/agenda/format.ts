import { escapeRegExp } from "../patterns";
import { EntryTag } from "./types";

/** `org-tag-group-re`: the tags that end a heading, with the blanks before them. */
const TAG_GROUP = /[ \t]+(:[\p{L}\p{M}\p{Nd}\p{Nl}_@#%:]+:)[ \t]*$/u;
const ANY_STAMP = /[[<]\d{4}-\d{2}-\d{2} ?[^\]\r\n>]*?[\]>]/g;
/** `org-ts-regexp`, which a timestamp item removes from its heading. */
export const ACTIVE_STAMP = /<\d{4}-\d{2}-\d{2} ?[^\r\n>]*?>/g;

const TIME_OF_DAY = /\b([012]?\d)(?::([0-5]\d)(am|pm)?|(am|pm))\b/i;
const STAMP_TIME =
  /<(\d{4}-\d{2}-\d{2} +[\p{L}\p{Nd}]+ +)([012]\d:[0-5]\d)(-([012]\d:[0-5]\d))?[^\n\r>]*?>(--?<\1([012]\d:[0-5]\d)>)?/u;
const ONE_TIME = String.raw`\b[012]?\d(?::[0-5]\d(?:[AaPp][Mm])?|[AaPp][Mm])\b`;
const PLAIN_TIME = new RegExp(`(${ONE_TIME})(?:--?(${ONE_TIME}))?`);

/** How Org's `%-12s` pads: to at least `width`, never cutting. */
const padRight = (text: string, width: number): string =>
  text + " ".repeat(Math.max(width - text.length, 0));

const padLeft = (text: string, width: number): string =>
  " ".repeat(Math.max(width - text.length, 0)) + text;

interface Clock {
  hours: number;
  minutes: number;
}

/** `org-get-time-of-day`: the first time of day in `text`, am/pm resolved. */
const timeOfDayIn = (text: string): Clock | null => {
  const match = TIME_OF_DAY.exec(text);
  if (match === null) return null;
  const ampm = (match[3] ?? match[4])?.toLowerCase();
  const hour = Number(match[1]);
  const hours =
    ampm === undefined
      ? hour
      : hour === 12
        ? ampm === "am" ? 0 : 12
        : hour + (ampm === "am" ? 0 : 12);
  return { hours, minutes: Number(match[2] ?? 0) };
};

const twoDigits = (value: number): string => (value < 10 ? `0${value}` : `${value}`);

/** A time as the agenda prints it: no leading zero, and `+H:MM` past midnight. */
const displayTime = (text: string): string => {
  const clock = timeOfDayIn(text);
  if (clock === null) return text;
  const { hours, minutes } = clock;
  return hours > 24 || (hours === 24 && minutes > 0)
    ? `+${hours - 24}:${twoDigits(minutes)}`
    : `${hours}:${twoDigits(minutes)}`;
};

/**
 * `org-agenda-fix-displayed-tags`: replaces the tags a heading ends with by
 * every tag of the entry, inherited ones first and set off by `::`.
 */
const withDisplayedTags = (text: string, tags: EntryTag[]): string => {
  const group = TAG_GROUP.exec(text);
  const bare = group ? text.slice(0, group.index) : text;
  if (tags.length === 0) return bare;
  const inherited = tags.filter((tag) => tag.inherited).map(({ name }) => name);
  const local = tags.filter((tag) => !tag.inherited).map(({ name }) => name);
  if (inherited.length === 0) return `${bare} :${local.join(":")}:`;
  return `${bare} :${inherited.join(":")}::${local.map((name) => `${name}:`).join("")}`;
};

export interface ItemFormat {
  /** The leader, such as `Scheduled: `. */
  extra: string;
  /** The heading text the item shows. */
  text: string;
  category: string;
  tags: EntryTag[];
  /**
   * Where to look for a time of day: a string to search before the heading,
   * true for the heading alone, false for an item that shows no time.
   */
  time: string | boolean;
  /** Stamps to drop from the heading. */
  remove?: RegExp;
  /** Whether the prefix has a time column, as the day and week views do. */
  timeColumn: boolean;
}

export interface FormattedItem {
  line: string;
  text: string;
  textStart: number;
  time: string;
  timeOfDay: number | null;
}

interface TimeParts {
  timeOfDay: number | null;
  time: string;
  /** What to cut from the heading because the time column shows it. */
  shown: string | null;
}

const NO_TIME: TimeParts = { timeOfDay: null, time: "", shown: null };

const timeParts = (source: string): TimeParts => {
  const clock = timeOfDayIn(source);
  if (clock === null) return NO_TIME;
  const stamp = STAMP_TIME.exec(source);
  const plain = stamp ? null : PLAIN_TIME.exec(source);
  const start = stamp ? stamp[2] : plain?.[1];
  const end = stamp ? (stamp[3] ? stamp[4] : stamp[6]) : plain?.[2];
  const first = start ? padLeft(displayTime(start), 5) : "";
  return {
    timeOfDay: clock.hours * 100 + clock.minutes,
    time: end ? `${first}-${displayTime(end)}` : first ? `${first}......` : "",
    shown: (stamp ?? plain)?.[0] ?? null,
  };
};

const withoutShownTime = (text: string, shown: string): string => {
  const match = new RegExp(`${escapeRegExp(shown)} *`).exec(text);
  return match === null || text[match.index + match[0].length] === "]"
    ? text
    : text.slice(0, match.index) + text.slice(match.index + match[0].length);
};

/**
 * Org's default prefix: category, then for day and week views the time and
 * the leader. A category or time longer than its column pushes the rest right.
 */
export const itemPrefix = (
  category: string,
  time: string,
  extra: string,
): string =>
  "  " +
  padRight(category === "" ? "" : `${category}:`, 12) +
  (time === "" ? "" : padRight(time, 12)) +
  (extra === "" ? "" : `${extra} `);

/**
 * `org-agenda-format-item` with the default prefix formats: ` %i %-12:c%?-12t% s`
 * for day and week views and ` %i %-12:c` for the others.
 */
export const formatItem = (format: ItemFormat): FormattedItem => {
  const tagged = withDisplayedTags(format.text.trim(), format.tags);
  const source =
    format.time === false
      ? null
      : (typeof format.time === "string" ? format.time : "") +
        tagged.replace(ANY_STAMP, "");
  const parts = source === null ? NO_TIME : timeParts(source);
  const timed =
    format.timeColumn && parts.shown !== null
      ? withoutShownTime(tagged, parts.shown)
      : tagged;
  const text = format.remove ? timed.replace(format.remove, "") : timed;
  const time = format.timeColumn ? parts.time : "";
  const prefix = itemPrefix(format.category, time, format.extra);
  return {
    line: prefix + text,
    text,
    textStart: prefix.length,
    time,
    timeOfDay: parts.timeOfDay,
  };
};

/**
 * `org-agenda-align-tags` for one line: tags that end the line are moved to
 * `column`, or flush right to its absolute value when it is negative.
 */
export const alignTags = (line: string, column: number): string => {
  const group = TAG_GROUP.exec(line);
  if (group === null) return line;
  const tags = group[1];
  const before = line.slice(0, group.index);
  const target = column < 0 ? -column - tags.length : column;
  const after = line.slice(group.index + group[0].indexOf(tags) + tags.length);
  return before + " ".repeat(Math.max(target - before.length, 1)) + tags + after;
};

/** `org-priority-to-value`: a number for numeric priorities, else the letter's code. */
const priorityRank = (priority: string): number =>
  /^\d+$/.test(priority) ? Number(priority) : priority.charCodeAt(0);

/** `org-get-priority`: 1000 for each step above the lowest priority. */
export const priorityValue = (
  text: string,
  lowest: string,
  standard: string,
): number => {
  const cookie = /\[#([A-Z0-9]+)\]/.exec(text);
  return 1000 * (priorityRank(lowest) - priorityRank(cookie?.[1] ?? standard));
};
