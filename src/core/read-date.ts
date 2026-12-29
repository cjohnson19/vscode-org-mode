// A port of `org-read-date-analyze' and of the `parse-time-string' it leans
// on: what Org makes of the text typed at its date prompt. The steps and
// their order are Org's, since each one rewrites the answer for the next.

import {
  LocalDate,
  LocalDateTime,
  TimeOfDay,
  addDays,
  formatTimestamp,
  normalizeDateTime,
  weekday,
} from "./timestamp";

/** `org-read-date-prefer-future': true, false, or "time" to also push a past time of day to tomorrow. */
export type PreferFuture = boolean | "time";

export interface ReadDateOptions {
  /** Where every part the input leaves out comes from; `now` when left out. */
  default?: LocalDateTime;
  preferFuture?: PreferFuture;
  /** `org-read-date-force-compatible-dates': keep years within 1970-2037. */
  forceCompatibleDates?: boolean;
}

export interface ReadDateResult {
  date: LocalDate;
  /** The time of day when the input gave one; null means a date-only stamp. */
  time: TimeOfDay | null;
  /** The end of a time range such as `11am-1:15pm` or `11am+2:15`. */
  endTime: TimeOfDay | null;
  /** The date with the default's time filled in, for a stamp that must carry a time. */
  dateTime: LocalDateTime;
  /** Org's `(=>F)`: a date with no year or month was read as the next one to come. */
  future: boolean;
  /** The year fell outside 1970-2037 and was pulled back in. */
  yearForced: boolean;
}

const WEEKDAY_NAMES = [
  "sun", "mon", "tue", "wed", "thu", "fri", "sat",
  "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
];
const MONTH_NAMES = [
  "jan", "feb", "mar", "apr", "may", "jun",
  "jul", "aug", "sep", "oct", "nov", "dec",
];
const LONG_MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7,
  august: 8, september: 9, october: 10, november: 11, december: 12,
};
const ZONES = ["z", "ut", "gmt", "pst", "pdt", "mst", "mdt", "cst", "cdt", "est", "edt"];

const weekdayNamed = (name: string): number | null => {
  const index = WEEKDAY_NAMES.indexOf(name);
  return index === -1 ? null : index % 7;
};

const monthNamed = (name: string): number | null => {
  const index = MONTH_NAMES.indexOf(name);
  return index === -1 ? (LONG_MONTHS[name] ?? null) : index + 1;
};

interface ParsedTime {
  second: number | null;
  minute: number | null;
  hour: number | null;
  day: number | null;
  month: number | null;
  year: number | null;
  weekday: number | null;
  zone: number | null;
}

type Token = string | number;

interface Rule {
  /** A rule is skipped once the slot it fills first has a value. */
  slot: keyof ParsedTime;
  read: (token: Token) => Partial<ParsedTime> | null;
}

const digits = (text: string, from: number, to: number): number | null =>
  /^[0-9]+$/.test(text.slice(from, to)) ? Number(text.slice(from, to)) : null;

const within = (token: Token, low: number, high: number): number | null =>
  typeof token === "number" && low <= token && token <= high ? token : null;

const shaped = (
  token: Token,
  length: number,
  separator: string,
  at: number[],
): token is string =>
  typeof token === "string" &&
  token.length === length &&
  at.every((index) => token[index] === separator);

/** Fields cut out of `token` at fixed columns; null when any of them is not a number. */
const fields = (
  token: string,
  ranges: Partial<Record<keyof ParsedTime, [number, number]>>,
): Partial<ParsedTime> | null => {
  const entries = Object.entries(ranges).map(
    ([slot, [from, to]]): [string, number | null] => [slot, digits(token, from, to)],
  );
  return entries.some(([, value]) => value === null)
    ? null
    : entries.reduce((acc, [slot, value]) => ({ ...acc, [slot]: value }), {});
};

const maybe = <T>(value: T | null, wrap: (value: T) => Partial<ParsedTime>) =>
  value === null ? null : wrap(value);

/** `parse-time-rules', in order: the first rule that takes a token wins. */
const RULES: Rule[] = [
  {
    slot: "weekday",
    read: (token) =>
      maybe(typeof token === "string" ? weekdayNamed(token) : null, (value) => ({
        weekday: value,
      })),
  },
  { slot: "day", read: (token) => maybe(within(token, 1, 31), (day) => ({ day })) },
  {
    slot: "month",
    read: (token) =>
      maybe(typeof token === "string" ? monthNamed(token) : null, (month) => ({ month })),
  },
  {
    slot: "year",
    read: (token) => maybe(within(token, 100, Infinity), (year) => ({ year })),
  },
  {
    slot: "hour",
    read: (token) =>
      shaped(token, 8, ":", [2, 5])
        ? fields(token, { hour: [0, 2], minute: [3, 5], second: [6, 8] })
        : null,
  },
  {
    slot: "zone",
    read: (token) =>
      typeof token === "string" && ZONES.includes(token) ? { zone: 0 } : null,
  },
  {
    slot: "zone",
    read: (token) =>
      typeof token === "string" && token.length === 5 && /^[+-]/.test(token)
        ? { zone: 0 }
        : null,
  },
  {
    slot: "year",
    read: (token) =>
      shaped(token, 10, "-", [4, 7])
        ? fields(token, { year: [0, 4], month: [5, 7], day: [8, 10] })
        : null,
  },
  {
    slot: "hour",
    read: (token) =>
      shaped(token, 5, ":", [2])
        ? maybe(fields(token, { hour: [0, 2], minute: [3, 5] }), (time) => ({
            ...time,
            second: 0,
          }))
        : null,
  },
  {
    slot: "hour",
    read: (token) =>
      shaped(token, 4, ":", [1])
        ? maybe(fields(token, { hour: [0, 1], minute: [2, 4] }), (time) => ({
            ...time,
            second: 0,
          }))
        : null,
  },
  {
    slot: "hour",
    read: (token) =>
      shaped(token, 7, ":", [1])
        ? fields(token, { hour: [0, 1], minute: [2, 4], second: [5, 7] })
        : null,
  },
  {
    slot: "year",
    read: (token) => maybe(within(token, 50, 110), (year) => ({ year: 1900 + year })),
  },
  {
    slot: "year",
    read: (token) => maybe(within(token, 0, 49), (year) => ({ year: 2000 + year })),
  },
];

const NOTHING_PARSED: ParsedTime = {
  second: null,
  minute: null,
  hour: null,
  day: null,
  month: null,
  year: null,
  weekday: null,
  zone: null,
};

/**
 * `parse-time-string' for text that is not a bare ISO 8601 string, which is
 * every answer that comes from the prompt: runs of letters, digits, `+`, `-`
 * and `:` are tokens, and each token fills the first slot it fits.
 */
export const parseTimeString = (text: string): ParsedTime =>
  (text.toLowerCase().match(/[a-z0-9+:-]+/g) ?? [])
    .map((token): Token => (/^[0-9]+$/.test(token) ? Number(token) : token))
    .reduce<ParsedTime>((time, token) => {
      const filled = RULES.reduce<Partial<ParsedTime> | null>(
        (found, rule) =>
          found ?? (time[rule.slot] === null ? rule.read(token) : null),
        null,
      );
      return filled ? { ...time, ...filled } : time;
    }, NOTHING_PARSED);

interface Relative {
  rest: string;
  amount: number;
  /** As typed, so `D` shifts nothing, exactly as in Org. */
  unit: string;
  /** `++` or `--`: relative to the default date instead of today. */
  fromDefault: boolean;
}

const RELATIVE = new RegExp(
  `^[ \\t]*([-+]{0,2})([0-9]+)?([hdwmy]|(${WEEKDAY_NAMES.join("|")}))?([ \\t]|$)`,
  "i",
);

/** `org-read-date-get-relative': a leading `+2d`, `-1w`, `++3`, `fri` or `-tue`. */
const relativeShift = (answer: string, now: LocalDate, standard: LocalDate): Relative | null => {
  const match = RELATIVE.exec(answer);
  if (match === null || (match[1] === "" && match[4] === undefined)) return null;
  const [, signs, count, unit, dayName] = match;
  const backward = signs.endsWith("-");
  const fromDefault = signs.length === 2;
  const amount = count === undefined ? 1 : Number(count);
  const rest = answer.slice(match[0].length);
  if (dayName === undefined) {
    return { rest, amount: backward ? -amount : amount, unit: unit ?? "d", fromDefault };
  }
  const from = weekday(fromDefault ? standard : now);
  const ahead = (7 + (weekdayNamed(dayName.toLowerCase()) ?? 0) - from) % 7 || 7;
  const days = backward ? ahead - 7 || -7 : ahead;
  return {
    rest,
    amount: days + (amount > 1 ? (amount - 1) * (backward ? -7 : 7) : 0),
    unit: "d",
    fromDefault,
  };
};

/** `org-small-year-to-year': a two-digit year lands within the next 30 years when it can. */
const smallYearToYear = (year: number, currentYear: number): number => {
  if (year >= 100) return year;
  const century = Math.floor(currentYear / 100);
  const offset = year - (currentYear % 100);
  if (offset > 30) return (century - 1) * 100 + year;
  return offset > -70 ? century * 100 + year : (century + 1) * 100 + year;
};

const pad = (value: number, width = 2): string =>
  "0".repeat(Math.max(width - String(value).length, 0)) + String(value);

const isoDate = (year: number, month: number, day: number): string =>
  `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

interface IsoWeek {
  rest: string;
  year: number | null;
  week: number;
  weekday: number | null;
}

const ISO_WEEK = /(?<![A-Za-z0-9])(?:([0-9]+)-)?w([0-9]{1,2})(?:-([0-6]))?([ \t]|$)/i;

const isoWeek = (answer: string, currentYear: number): IsoWeek | null => {
  const match = ISO_WEEK.exec(answer);
  return match === null
    ? null
    : {
        rest: answer.slice(0, match.index) + answer.slice(match.index + match[0].length),
        year: match[1] === undefined ? null : smallYearToYear(Number(match[1]), currentYear),
        week: Number(match[2]),
        weekday: match[3] === undefined ? null : Number(match[3]),
      };
};

interface Rewritten {
  answer: string;
  /** The year in the text was made up from today's, so it must not count as given. */
  yearAssumed: boolean;
}

const replaceMatch = (answer: string, match: RegExpExecArray, text: string): string =>
  answer.slice(0, match.index) + text + answer.slice(match.index + match[0].length);

const SHORT_ISO = /^ *(([0-9]+)-)?([0-1]?[0-9])-([0-3]?[0-9])([^-0-9]|$)/;
const DOTTED = /^ *(3[01]|0?[1-9]|[12][0-9])\. ?(0?[1-9]|1[012])\.( ?[1-9][0-9]{3})?/;
const AMERICAN = /^ *(0?[1-9]|1[012])\/(0?[1-9]|[12][0-9]|3[01])(\/([0-9]+))?([^/0-9]|$)/;

/** Rewrites `8-11`, `11.8.` and `8/11` style dates as full ISO dates. */
const rewriteDates = (answer: string, currentYear: number): Rewritten => {
  const year = (text: string | undefined): number =>
    smallYearToYear(text === undefined ? currentYear : Number(text), currentYear);
  const steps: ((state: Rewritten) => Rewritten)[] = [
    (state) => {
      const match = SHORT_ISO.exec(state.answer);
      return match === null
        ? state
        : {
            answer: replaceMatch(
              state.answer,
              match,
              isoDate(year(match[2]), Number(match[3]), Number(match[4])) + match[5],
            ),
            yearAssumed: state.yearAssumed || match[2] === undefined,
          };
    },
    (state) => {
      const match = DOTTED.exec(state.answer);
      return match === null
        ? state
        : {
            answer: replaceMatch(
              state.answer,
              match,
              isoDate(
                match[3] === undefined ? currentYear : Number(match[3]),
                Number(match[2]),
                Number(match[1]),
              ),
            ),
            yearAssumed: state.yearAssumed || match[3] === undefined,
          };
    },
    (state) => {
      const match = AMERICAN.exec(state.answer);
      return match === null
        ? state
        : {
            answer: replaceMatch(
              state.answer,
              match,
              isoDate(year(match[4]), Number(match[1]), Number(match[2])) + match[5],
            ),
            yearAssumed: state.yearAssumed || match[4] === undefined,
          };
    },
  ];
  return steps.reduce((state, step) => step(state), { answer, yearAssumed: false });
};

const PLAIN_TIME = /(^|[^+])[012]?[0-9]:[0-9][0-9]([ \t\n]|$)/;
const AM_PM = /([012]?[0-9])(:([0-5][0-9]))?(am|pm)(?![A-Za-z0-9])/i;
const H_TIME =
  /(?:([012]?[0-9])?h([0-5][0-9]))|(?:([012]?[0-9])h([0-5][0-9])?(?![A-Za-z0-9]))/i;
const DURATION = /([012]?[0-9]):([0-6][0-9])\+([012]?[0-9])(:([0-5][0-9]))?/;

const clock = (hour: number, minute: number): string => `${pad(hour)}:${pad(minute)}`;

/** `11am` to `11:00`, unless the answer already has a 24-hour time. */
const rewriteAmPm = (answer: string): string => {
  const match = PLAIN_TIME.test(answer) ? null : AM_PM.exec(answer);
  if (match === null) return answer;
  const hour = Number(match[1]);
  const pm = match[4].toLowerCase() === "pm";
  const hour24 = hour === 12 && !pm ? 0 : pm && hour < 12 ? hour + 12 : hour;
  return replaceMatch(answer, match, clock(hour24, Number(match[3] ?? 0)));
};

/** `8h30` and `8h` to `08:30` and `08:00`, under the same condition. */
const rewriteHTime = (answer: string): string => {
  const match = PLAIN_TIME.test(answer) ? null : H_TIME.exec(answer);
  return match === null
    ? answer
    : replaceMatch(
        answer,
        match,
        clock(Number(match[1] ?? match[3] ?? 0), Number(match[2] ?? match[4] ?? 0)),
      );
};

/** `11:00+2:15` to the range `11:00-13:15`. */
const rewriteDuration = (answer: string): string => {
  const match = DURATION.exec(answer);
  if (match === null) return answer;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const endMinute = minute + Number(match[5] ?? 0);
  const endHour = hour + Number(match[3]) + (endMinute >= 60 ? 1 : 0);
  return replaceMatch(
    answer,
    match,
    `${clock(hour, minute)}-${clock(endHour, endMinute >= 60 ? endMinute - 60 : endMinute)}`,
  );
};

const TIME_OF_DAY = String.raw`(?<![A-Za-z0-9])[012]?[0-9](?:(?::(?:[0-5][0-9](?:[AaPp][Mm])?))|(?:[AaPp][Mm]))(?![A-Za-z0-9])`;
/** org-plain-time-of-day-regexp: group 1 is `-` and the end time, group 2 the end time. */
const TIME_RANGE = new RegExp(`${TIME_OF_DAY}(--?(${TIME_OF_DAY}))?`);

interface SplitRange {
  answer: string;
  endTime: TimeOfDay | null;
}

const splitEndTime = (answer: string): SplitRange => {
  const match = TIME_RANGE.exec(answer);
  if (match === null || match[1] === undefined) return { answer, endTime: null };
  const start = match.index + match[0].length - match[1].length;
  const time = /([0-9]+):([0-9]+)/.exec(match[2]);
  return {
    answer: answer.slice(0, start) + answer.slice(start + match[1].length),
    endTime: time ? { hour: Number(time[1]), minute: Number(time[2]) } : null,
  };
};

/** The date of ISO week `week` of `year`; `day` 0 is that week's Sunday, 1 to 6 Monday to Saturday. */
const isoWeekDate = (year: number, week: number, day: number): LocalDate => {
  const january4 = { year, month: 1, day: 4 };
  const mondayOffset = (weekday(january4) + 6) % 7;
  return addDays(
    january4,
    7 * (week - 1) + (day === 0 ? 6 : day - 1) - mondayOffset,
  );
};

/**
 * What Org reads `answer` as. This is the answer exactly as `org-read-date'
 * hands it over; `readDate` is the prompt's view of it.
 */
export const analyzeDate = (
  answer: string,
  now: LocalDateTime,
  options: ReadDateOptions = {},
): ReadDateResult => {
  const standard = options.default ?? now;
  const preferFuture = options.preferFuture ?? true;
  const afterDot = /^[ \t]*\.[ \t]*$/.test(answer) ? "+0" : answer;
  const relative = relativeShift(afterDot, now, standard);
  const week = isoWeek(relative?.rest ?? afterDot, now.year);
  const dates = rewriteDates(week?.rest ?? relative?.rest ?? afterDot, now.year);
  const times = [rewriteAmPm, rewriteAmPm, rewriteHTime, rewriteHTime, rewriteDuration].reduce(
    (text, rewrite) => rewrite(text),
    dates.answer,
  );
  const { answer: text, endTime } = splitEndTime(times);
  const parsed = parseTimeString(text);

  const day = parsed.day ?? standard.day;
  const guessMonth = parsed.month === null && preferFuture !== false && parsed.day !== null;
  const month =
    parsed.month ??
    (guessMonth ? (day < now.day ? now.month + 1 : now.month) : standard.month);
  const yearGiven = !dates.yearAssumed && parsed.year !== null;
  const guessYear =
    !yearGiven && preferFuture !== false && (guessMonth || parsed.month !== null);
  const guessedYear = guessMonth
    ? month > now.month || day >= now.day
      ? now.year
      : now.year + 1
    : month > now.month || (month === now.month && day >= now.day)
      ? now.year
      : now.year + 1;
  const year = yearGiven ? (parsed.year as number) : guessYear ? guessedYear : standard.year;
  const hour = parsed.hour ?? standard.hour;
  const minute = parsed.minute ?? standard.minute;

  const laterToday =
    preferFuture === "time" &&
    parsed.day === null &&
    parsed.month === null &&
    parsed.year === null &&
    day === now.day &&
    month === now.month &&
    year === now.year &&
    parsed.hour !== null &&
    (parsed.hour < now.hour ||
      (parsed.hour === now.hour && parsed.minute !== null && parsed.minute < now.minute));

  const base = { year, month, day: laterToday ? day + 1 : day, hour, minute };
  const guessed = guessMonth || guessYear || laterToday;

  const shifted = ((): { at: LocalDateTime; future: boolean; hourShifted: boolean } => {
    if (week) {
      const date = isoWeekDate(week.year ?? year, week.week, week.weekday ?? parsed.weekday ?? 1);
      return { at: { ...base, ...date }, future: false, hourShifted: false };
    }
    if (relative) {
      const from = relative.fromDefault ? base : { ...base, year: now.year, month: now.month, day: now.day };
      const { amount, unit } = relative;
      const at =
        unit === "h"
          ? { ...from, hour: from.hour + amount }
          : unit === "d"
            ? { ...from, day: from.day + amount }
            : unit === "w"
              ? { ...from, day: from.day + 7 * amount }
              : unit === "m"
                ? { ...from, month: from.month + amount }
                : unit === "y"
                  ? { ...from, year: from.year + amount }
                  : from;
      return { at, future: false, hourShifted: unit === "h" };
    }
    if (parsed.weekday !== null && parsed.day === null) {
      const ahead = (parsed.weekday - weekday(normalizeDateTime(base)) + 7) % 7;
      return { at: { ...base, day: base.day + ahead }, future: guessed, hourShifted: false };
    }
    return { at: base, future: guessed, hourShifted: false };
  })();

  const fullYear = shifted.at.year < 100 ? shifted.at.year + 2000 : shifted.at.year;
  const force = options.forceCompatibleDates ?? true;
  const clampedYear = force ? Math.min(Math.max(fullYear, 1970), 2037) : fullYear;
  const dateTime = normalizeDateTime({ ...shifted.at, year: clampedYear });
  const timeGiven = parsed.hour !== null || shifted.hourShifted;
  return {
    date: { year: dateTime.year, month: dateTime.month, day: dateTime.day },
    time: timeGiven ? { hour: dateTime.hour, minute: dateTime.minute } : null,
    endTime,
    dateTime,
    future: shifted.future,
    yearForced: clampedYear !== fullYear,
  };
};

/**
 * Reads `input` as Org's date prompt reads what is typed into it: empty input
 * is the default date, and everything `org-read-date' accepts is understood
 * (`+2d`, `fri`, `2/15`, `17:30`, `11am+2:15`, `w4`, `.` and so on).
 */
export const readDate = (
  input: string,
  now: LocalDateTime,
  options: ReadDateOptions = {},
): ReadDateResult => analyzeDate(`${input} `, now, options);

/**
 * The line Org shows beside the prompt for what it has read so far, such as
 * `=> <2027-01-06 Wed 11:00-13:15> (=>F)`.
 */
export const describeReadDate = (
  result: ReadDateResult,
  options: { withTime?: boolean; inactive?: boolean } = {},
): string => {
  const withTime = options.withTime || result.time !== null;
  const stamp = formatTimestamp({
    active: !options.inactive,
    date: result.date,
    time: withTime ? { hour: result.dateTime.hour, minute: result.dateTime.minute } : null,
    endTime: withTime ? result.endTime : null,
    repeater: null,
    warning: null,
  });
  return `=> ${stamp}${result.future ? " (=>F)" : ""}`;
};
