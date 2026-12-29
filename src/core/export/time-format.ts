import { DAY_NAMES, LocalDateTime, dayNumber, weekday } from "../timestamp";

const MONTHS = [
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
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const pad = (value: number, width = 2, fill = "0"): string => {
  const digits = String(value);
  return fill.repeat(Math.max(width - digits.length, 0)) + digits;
};

const dayOfYear = (time: LocalDateTime): number =>
  dayNumber(time) - dayNumber({ year: time.year, month: 1, day: 1 }) + 1;

const FIELDS: Record<string, (time: LocalDateTime) => string> = {
  Y: (time) => String(time.year),
  y: (time) => pad(time.year % 100),
  C: (time) => pad(Math.floor(time.year / 100)),
  m: (time) => pad(time.month),
  d: (time) => pad(time.day),
  e: (time) => pad(time.day, 2, " "),
  H: (time) => pad(time.hour),
  I: (time) => pad(time.hour % 12 || 12),
  l: (time) => pad(time.hour % 12 || 12, 2, " "),
  k: (time) => pad(time.hour, 2, " "),
  M: (time) => pad(time.minute),
  S: () => "00",
  p: (time) => (time.hour < 12 ? "AM" : "PM"),
  a: (time) => DAY_NAMES[weekday(time)],
  A: (time) => DAYS[weekday(time)],
  b: (time) => MONTHS[time.month - 1].slice(0, 3),
  h: (time) => MONTHS[time.month - 1].slice(0, 3),
  B: (time) => MONTHS[time.month - 1],
  j: (time) => pad(dayOfYear(time), 3),
  u: (time) => String(weekday(time) || 7),
  w: (time) => String(weekday(time)),
  n: () => "\n",
  t: () => "\t",
  "%": () => "%",
};

const COMPOSITES: Record<string, string> = {
  F: "%Y-%m-%d",
  T: "%H:%M:%S",
  R: "%H:%M",
  D: "%m/%d/%y",
  x: "%m/%d/%y",
  X: "%H:%M:%S",
  c: "%a %b %e %H:%M:%S %Y",
};

/**
 * `format-time-string` for the common conversions, in English and without
 * seconds or time zones, which the times an export sees do not carry.
 */
export const formatTimeString = (format: string, time: LocalDateTime): string =>
  format
    .replace(/%([FTRDxXc])/g, (_whole, key: string) => COMPOSITES[key])
    .replace(/%([-_0^#]*)([A-Za-z%])/g, (whole, flags: string, key: string) => {
      const field = FIELDS[key];
      if (field === undefined) return whole;
      const text = field(time);
      if (flags.includes("-")) return text.replace(/^[0 ]+(?=.)/, "");
      return flags.includes("^") ? text.toUpperCase() : text;
    });
