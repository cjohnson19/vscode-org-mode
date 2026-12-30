import { clockSum, durationFromMinutes } from "./clock";
import { CommandContext } from "./edit";
import { Headline } from "./element-types";
import { headingLineOf } from "./entry";
import { escapeRegExp } from "./patterns";
import { allHeadlines } from "./selection";
import { Source } from "./source";
import { displayWidth } from "./table";
import { LocalDate, LocalDateTime, addDays, addMonths, weekday } from "./timestamp";

export const CLOCK_RANGES = [
  "today",
  "yesterday",
  "thisweek",
  "lastweek",
  "thismonth",
  "lastmonth",
  "thisyear",
  "lastyear",
  "untilnow",
  "all",
] as const;

/** A time block of `org-clock-special-range', or `all` for no limit. */
export type ClockRangeName = (typeof CLOCK_RANGES)[number];

export interface ClockRange {
  from: LocalDateTime | null;
  to: LocalDateTime | null;
}

const midnight = ({ year, month, day }: LocalDate): LocalDateTime => ({
  year,
  month,
  day,
  hour: 0,
  minute: 0,
});

/** `org-clock-special-range': the times a named range starts and ends at, as seen from `now`. */
export const clockRange = (name: ClockRangeName, now: LocalDateTime): ClockRange => {
  const days = (from: LocalDate, count: number): ClockRange => ({
    from: midnight(from),
    to: midnight(addDays(from, count)),
  });
  const months = (from: LocalDate, count: number): ClockRange => ({
    from: midnight(from),
    to: midnight(addMonths(from, count)),
  });
  const monday = addDays(now, -((weekday(now) + 6) % 7));
  const month = { ...now, day: 1 };
  const year = { ...now, month: 1, day: 1 };
  const ranges: Record<ClockRangeName, () => ClockRange> = {
    today: () => days(now, 1),
    yesterday: () => days(addDays(now, -1), 1),
    thisweek: () => days(monday, 7),
    lastweek: () => days(addDays(monday, -7), 7),
    thismonth: () => months(month, 1),
    lastmonth: () => months(addMonths(month, -1), 1),
    thisyear: () => months(year, 12),
    lastyear: () => months(addMonths(year, -12), 12),
    untilnow: () => ({ from: null, to: now }),
    all: () => ({ from: null, to: null }),
  };
  return ranges[name]();
};

export interface ClockTotal {
  headline: Headline;
  /** The minutes clocked in the entry and the entries below it. */
  minutes: number;
}

export interface ClockDisplay {
  /** The headings that have clocked time, in the order of the text. */
  totals: ClockTotal[];
  /** The minutes clocked under all headings of the file. */
  fileMinutes: number;
  message: string;
}

const isRange = (name: unknown): name is ClockRangeName =>
  CLOCK_RANGES.includes(name as ClockRangeName);

const messageStart = (range: ClockRangeName | undefined): string =>
  range === "today"
    ? "Total file time for today"
    : range === undefined || range === "all"
      ? "Total file time"
      : "Total file time (custom)";

/**
 * `org-clock-display': the time clocked under each heading within `range`,
 * which left out is that of `org.clockDisplayDefaultRange`. `today` is what
 * Org shows with one prefix argument.
 */
export const clockDisplay = (ctx: CommandContext, range?: ClockRangeName): ClockDisplay => {
  const fallback = ctx.config.get<string>("clockDisplayDefaultRange", "thisyear");
  const { from, to } = clockRange(range ?? (isRange(fallback) ? fallback : "thisyear"), ctx.now);
  const totals = allHeadlines(ctx.tree)
    .map((headline) => ({ headline, minutes: clockSum(headline, from, to) }))
    .filter(({ minutes }) => minutes > 0);
  // The outermost headings need not be of level 1.
  const fileMinutes = totals
    .filter(({ headline }) => ctx.tree.children.includes(headline))
    .reduce((sum, { minutes }) => sum + minutes, 0);
  const hours = Math.floor(fileMinutes / 60);
  return {
    totals,
    fileMinutes,
    message:
      `${messageStart(range)}: ${durationFromMinutes(fileMinutes)} ` +
      `(${hours} hours and ${fileMinutes - 60 * hours} minutes)`,
  };
};

const TOTAL_COLUMN = 60;

/** What goes behind heading text `shown` to show `minutes` as Org does: dots up to column 60, then the time. */
export const clockTotalSuffix = (shown: string, minutes: number): string =>
  "·".repeat(Math.max(TOTAL_COLUMN - displayWidth(shown), 0)) +
  ` ${durationFromMinutes(minutes).padStart(9)} `;

/**
 * `org-clock-put-overlay': what Org shows in place of a heading's title and
 * tags while clock totals are displayed.
 */
export const clockOverlayText = (src: Source, { headline, minutes }: ClockTotal): string => {
  const line = src.lines[headingLineOf(src, headline)];
  const keyword =
    headline.todoKeyword === null ? "" : `(?:${escapeRegExp(headline.todoKeyword)} +)`;
  const cookie = headline.priority === null ? "" : "(?:\\[#.\\] +)";
  const before = new RegExp(`^\\*+ +${keyword}${cookie}`).exec(line)?.[0] ?? "";
  return headline.rawValue + clockTotalSuffix(before + headline.rawValue, minutes);
};
