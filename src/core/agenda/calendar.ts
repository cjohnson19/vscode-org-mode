import { LocalDate, dateOfDayNumber, dayNumber, weekday } from "../timestamp";

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** The ISO 8601 week a day falls in: weeks start on Monday, week 1 holds January 4. */
export const isoWeek = (day: number): number => {
  const date = dateOfDayNumber(day);
  const thursday = day + 3 - ((weekday(date) + 6) % 7);
  const yearStart = dayNumber({
    year: dateOfDayNumber(thursday).year,
    month: 1,
    day: 1,
  });
  return Math.floor((thursday - yearStart) / 7) + 1;
};

const daysInMonth = (year: number, month: number): number =>
  dayNumber({ year, month: month + 1, day: 1 }) -
  dayNumber({ year, month, day: 1 });

const isLeapYear = (year: number): boolean => daysInMonth(year, 2) === 29;

const daysInYear = (year: number): number =>
  isLeapYear(year) ? 366 : 365;

export type Prefer = "past" | "future";

const REPEATER = /\+(\d+)([hdwmy])/;
const STAMP_DATE = /(\d{4})-(\d{2})-(\d{2})/;
const STAMP_HOUR = /\d{4}-\d{2}-\d{2}[^\d\n>\]]*(\d{1,2}):\d{2}/;

/** The date a timestamp's text starts with, as a day number; null without one. */
export const stampDay = (stamp: string): number | null => {
  const match = STAMP_DATE.exec(stamp);
  return match === null
    ? null
    : dayNumber({
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
      });
};

/** A date some whole months after `date`, with the same day of the month. */
const plusMonths = (date: LocalDate, months: number): number =>
  dayNumber({ year: date.year, month: date.month + months, day: date.day });

const truncate = (value: number, step: number): number =>
  Math.trunc(value / step) * step;

/** The repeats of `base` right before or on, and right after, the day `current`. */
const repeatsAround = (
  stamp: string,
  base: number,
  current: number,
  value: number,
  unit: string,
): [number, number] => {
  const from = dateOfDayNumber(base);
  const target = dateOfDayNumber(current);
  if (unit === "h") {
    const hour = Number(STAMP_HOUR.exec(stamp)?.[1] ?? 0);
    const missing = (((24 * (current - base) - hour) % value) + value) % value;
    return [
      missing === 0 ? current : current - (1 + Math.trunc(missing / 24)),
      current + Math.trunc((value - missing) / 24),
    ];
  }
  if (unit === "d" || unit === "w") {
    const step = unit === "w" ? 7 * value : value;
    const before = base + truncate(current - base, step);
    return [before, before + step];
  }
  if (unit === "m") {
    const months = truncate(
      12 * (target.year - from.year) +
        (target.month - from.month) -
        (target.day > from.day ? 0 : 1),
      value,
    );
    return [plusMonths(from, months), plusMonths(from, months + value)];
  }
  const later =
    target.month > from.month ||
    (target.month === from.month && target.day > from.day);
  const years = truncate(target.year - from.year - (later ? 0 : 1), value);
  return [plusMonths(from, 12 * years), plusMonths(from, 12 * (years + value))];
};

/**
 * `org-closest-date`: the occurrence of a repeating stamp closest to the day
 * `current`, on or before it for "past" and on or after it for "future". A
 * stamp without a repeater, or one that starts later, stays at its own date.
 */
export const closestRepeat = (
  stamp: string,
  current: number,
  prefer?: Prefer,
): number | null => {
  const base = stampDay(stamp);
  if (base === null) return null;
  const repeater = REPEATER.exec(stamp);
  const value = Number(repeater?.[1] ?? 0);
  if (repeater === null || value === 0 || current <= base) return base;
  const [before, after] = repeatsAround(stamp, base, current, value, repeater[2]);
  if (prefer === "past") return current === after ? after : before;
  if (prefer === "future") return current === before ? before : after;
  return Math.abs(current - before) > Math.abs(current - after) ? after : before;
};

const DAYS_PER_UNIT: Record<string, number> = {
  d: 1,
  w: 7,
  m: 30.4,
  y: 365.25,
  h: 0.041667,
};

/**
 * `org-get-wdays`: the lead time a stamp's `-3d` cookie asks for, in days, or
 * `fallback` without a cookie. For a deadline's warning a fallback of zero
 * or less always wins; for a scheduled item's delay only one below zero does.
 */
export const leadDays = (
  stamp: string,
  fallback: number,
  delay = false,
): number => {
  if (delay ? fallback < 0 : fallback <= 0) return -fallback;
  const cookie = /-(\d+)([hdwmy])(?:$|>| )/.exec(stamp);
  return cookie
    ? Math.floor(Number(cookie[1]) * DAYS_PER_UNIT[cookie[2]])
    : fallback;
};

/** `org-agenda-format-date-aligned`: the line that opens a day. */
export const formatDayLine = (day: number): string => {
  const date = dateOfDayNumber(day);
  const dayOfWeek = weekday(date);
  const name = WEEKDAY_NAMES[dayOfWeek];
  const week = dayOfWeek === 1 ? ` W${String(isoWeek(day)).padStart(2, "0")}` : "";
  return (
    name +
    " ".repeat(Math.max(10 - name.length, 0)) +
    ` ${String(date.day).padStart(2, " ")} ${MONTH_NAMES[date.month - 1]}` +
    ` ${String(date.year).padStart(4, " ")}${week}`
  );
};

export type Span = "day" | "week" | "fortnight" | "month" | "year" | number;

export const spanDays = (span: Span, start: number): number => {
  if (typeof span === "number") return span;
  const date = dateOfDayNumber(start);
  return span === "day"
    ? 1
    : span === "week"
      ? 7
      : span === "fortnight"
        ? 14
        : span === "month"
          ? daysInMonth(date.year, date.month)
          : daysInYear(date.year);
};

export const spanName = (span: Span): string =>
  typeof span === "number"
    ? `${span} days`
    : span[0].toUpperCase() + span.slice(1);

/** The last day on or before `day` that falls on `startWeekday` (0 is Sunday). */
export const weekStart = (day: number, startWeekday: number): number => {
  const offset = weekday(dateOfDayNumber(day)) - startWeekday;
  return day - (offset < 0 ? offset + 7 : offset);
};

/**
 * `org-agenda-compute-starting-span`: the first day of the week, month or
 * year that holds `day`, for views that show such a unit.
 */
export const spanStart = (
  day: number,
  span: Span,
  startWeekday: number | null,
): number => {
  const date = dateOfDayNumber(day);
  if (span === "week" || span === "fortnight") {
    return startWeekday === null ? day : weekStart(day, startWeekday);
  }
  if (span === "month") return dayNumber({ ...date, day: 1 });
  if (span === "year") return dayNumber({ year: date.year, month: 1, day: 1 });
  return day;
};

/** `org-agenda-later`: where a view of `span` starts after moving `count` spans. */
export const shiftSpan = (start: number, span: Span, count: number): number => {
  const date = dateOfDayNumber(start);
  if (span === "month") return plusMonths(date, count);
  if (span === "year") return plusMonths(date, 12 * count);
  return start + count * spanDays(span, start);
};
