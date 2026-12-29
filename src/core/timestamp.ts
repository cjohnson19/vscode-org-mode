import { matchAll } from "./iterate";

const DATE = String.raw`\d{4}-\d{2}-\d{2}(?: .*?)?`;
const EITHER_BRACKET = `[[<]${DATE}[\\]>]`;

const AT_TIMESTAMP = new RegExp(
  `^(?:${EITHER_BRACKET}` +
    String.raw`|<\d+-\d+-\d+[^>\n]+?\+\d+[dwmy]>` +
    String.raw`|<%%\([^>\n]+\)[^\n>]*>)`,
);
const RAW_VALUE = new RegExp(`^[<[](?:%%)?.*?[\\]>](?:--${EITHER_BRACKET})?`);

/** The raw text of the timestamp `text` starts with, ranges included. */
export const timestampAt = (text: string): string | null =>
  AT_TIMESTAMP.test(text) ? (RAW_VALUE.exec(text)?.[0] ?? null) : null;

export interface LocalDate {
  year: number;
  month: number;
  day: number;
}

export interface TimeOfDay {
  hour: number;
  minute: number;
}

/** A wall-clock time with no zone, which is all an Org timestamp records. */
export type LocalDateTime = LocalDate & TimeOfDay;

export type TimeUnit = "h" | "d" | "w" | "m" | "y";

export interface Repeater {
  type: "+" | "++" | ".+";
  value: number;
  unit: TimeUnit;
  /** The `/2d` upper bound habits use, as written. */
  deadline: string | null;
}

export interface WarningDelay {
  type: "-" | "--";
  value: number;
  unit: TimeUnit;
}

export interface Timestamp {
  active: boolean;
  date: LocalDate;
  time: TimeOfDay | null;
  /** The end of a `10:00-11:30` range inside the stamp. */
  endTime: TimeOfDay | null;
  repeater: Repeater | null;
  warning: WarningDelay | null;
}

export interface TimestampMatch {
  /** Offsets of the whole match in the searched text, a `--` range included. */
  begin: number;
  end: number;
  raw: string;
  stamp: Timestamp;
  /** The second stamp of `<a>--<b>`. */
  rangeEnd: Timestamp | null;
}

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const MS_PER_DAY = 86400000;

/** Days since 1970-01-01, for date arithmetic that no time zone can skew. */
export const dayNumber = ({ year, month, day }: LocalDate): number =>
  Math.round(Date.UTC(year, month - 1, day) / MS_PER_DAY);

export const dateOfDayNumber = (days: number): LocalDate => {
  const date = new Date(days * MS_PER_DAY);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
};

/** 0 for Sunday. */
export const weekday = (date: LocalDate): number =>
  (((dayNumber(date) + 4) % 7) + 7) % 7;

export const addDays = (date: LocalDate, days: number): LocalDate =>
  dateOfDayNumber(dayNumber(date) + days);

/**
 * Moves by whole months as Emacs' `encode-time` does: a day the new month
 * lacks rolls over into the next one, so January 31 plus a month is March 3.
 */
export const addMonths = (date: LocalDate, months: number): LocalDate =>
  dateOfDayNumber(
    dayNumber({ year: date.year, month: date.month + months, day: 1 }) +
      date.day -
      1,
  );

export const shiftDate = (
  date: LocalDate,
  amount: number,
  unit: Exclude<TimeUnit, "h">,
): LocalDate =>
  unit === "d"
    ? addDays(date, amount)
    : unit === "w"
      ? addDays(date, 7 * amount)
      : addMonths(date, unit === "m" ? amount : 12 * amount);

export const compareDates = (a: LocalDate, b: LocalDate): number =>
  dayNumber(a) - dayNumber(b);

/** `time` moved by `minutes`, carrying into the date. */
export const addMinutes = (
  time: LocalDateTime,
  minutes: number,
): LocalDateTime => {
  const total = time.hour * 60 + time.minute + minutes;
  const days = Math.floor(total / 1440);
  const rest = total - days * 1440;
  return {
    ...addDays(time, days),
    hour: Math.floor(rest / 60),
    minute: rest % 60,
  };
};

/**
 * Carries fields that are out of range into the next ones, as Emacs'
 * `encode-time' does: hour 25 is 1 the next day, day 0 the last day of the
 * month before, month 13 January of the next year.
 */
export const normalizeDateTime = (time: LocalDateTime): LocalDateTime => {
  const date = new Date(0);
  date.setUTCFullYear(time.year, time.month - 1, time.day);
  date.setUTCHours(time.hour, time.minute);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
  };
};

export const localDateTime = (date: Date): LocalDateTime => ({
  year: date.getFullYear(),
  month: date.getMonth() + 1,
  day: date.getDate(),
  hour: date.getHours(),
  minute: date.getMinutes(),
});

const pad = (value: number, width = 2): string => {
  const digits = String(value);
  return "0".repeat(Math.max(width - digits.length, 0)) + digits;
};

export const formatTime = ({ hour, minute }: TimeOfDay): string =>
  `${pad(hour)}:${pad(minute)}`;

const STAMP = /^([<[])(\d{4})-(\d{2})-(\d{2})([^\]>\n]*)[\]>]$/;
const TIME = /(?:^|[ \t])(\d{1,2}):(\d{2})(?:-(\d{1,2}):(\d{2}))?/;
const REPEATER = /(?:^|[ \t])(\.\+|\+\+|\+)(\d+)([hdwmy])(?:\/(\d+[hdwmy]))?/;
const WARNING = /(?:^|[ \t])(--?)(\d+)([hdwmy])/;

const timeOfDay = (hour: string, minute: string): TimeOfDay => ({
  hour: Number(hour),
  minute: Number(minute),
});

/** Reads one `<…>` or `[…]` stamp; null for anything else, diary sexps included. */
export const parseTimestamp = (raw: string): Timestamp | null => {
  const match = STAMP.exec(raw);
  if (match === null) return null;
  const [, open, year, month, day, rest] = match;
  const time = TIME.exec(rest);
  const repeater = REPEATER.exec(rest);
  const warning = WARNING.exec(rest);
  return {
    active: open === "<",
    date: { year: Number(year), month: Number(month), day: Number(day) },
    time: time ? timeOfDay(time[1], time[2]) : null,
    endTime: time?.[3] !== undefined ? timeOfDay(time[3], time[4]) : null,
    repeater: repeater
      ? {
          type: repeater[1] as Repeater["type"],
          value: Number(repeater[2]),
          unit: repeater[3] as TimeUnit,
          deadline: repeater[4] ?? null,
        }
      : null,
    warning: warning
      ? {
          type: warning[1] as WarningDelay["type"],
          value: Number(warning[2]),
          unit: warning[3] as TimeUnit,
        }
      : null,
  };
};

export const formatDate = ({ year, month, day }: LocalDate): string =>
  `${pad(year, 4)}-${pad(month)}-${pad(day)} ${DAY_NAMES[weekday({ year, month, day })]}`;

/** Writes a stamp the way Org does, which also normalizes the day name. */
export const formatTimestamp = (stamp: Timestamp): string => {
  const parts = [
    formatDate(stamp.date),
    ...(stamp.time
      ? [
          formatTime(stamp.time) +
            (stamp.endTime ? `-${formatTime(stamp.endTime)}` : ""),
        ]
      : []),
    ...(stamp.repeater
      ? [
          `${stamp.repeater.type}${stamp.repeater.value}${stamp.repeater.unit}` +
            (stamp.repeater.deadline ? `/${stamp.repeater.deadline}` : ""),
        ]
      : []),
    ...(stamp.warning
      ? [`${stamp.warning.type}${stamp.warning.value}${stamp.warning.unit}`]
      : []),
  ].join(" ");
  return stamp.active ? `<${parts}>` : `[${parts}]`;
};

export const timestampOf = (
  date: LocalDate,
  options: { active?: boolean; time?: TimeOfDay | null } = {},
): Timestamp => ({
  active: options.active ?? true,
  date: { year: date.year, month: date.month, day: date.day },
  time: options.time
    ? { hour: options.time.hour, minute: options.time.minute }
    : null,
  endTime: null,
  repeater: null,
  warning: null,
});

const ONE_STAMP = String.raw`[<[]\d{4}-\d{2}-\d{2}[^\]>\n]*[\]>]`;

/** Every timestamp in `text`, each `<a>--<b>` range as one match. */
export const timestampsIn = (text: string): TimestampMatch[] => {
  const matches = matchAll(
    new RegExp(`(${ONE_STAMP})(?:--(${ONE_STAMP}))?`, "g"),
    text,
  );
  return matches.flatMap((match) => {
    const stamp = parseTimestamp(match[1]);
    return stamp === null
      ? []
      : [
          {
            begin: match.index,
            end: match.index + match[0].length,
            raw: match[0],
            stamp,
            rangeEnd: match[2] ? parseTimestamp(match[2]) : null,
          },
        ];
  });
};

/** The timestamp in `text` that holds `offset`, either bracket included. */
export const timestampAround = (
  text: string,
  offset: number,
): TimestampMatch | null =>
  timestampsIn(text).find(
    (match) => match.begin <= offset && offset <= match.end,
  ) ?? null;
