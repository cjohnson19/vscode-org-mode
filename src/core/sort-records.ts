import { LocalDateTime, dayNumber, parseTimestamp } from "./timestamp";

export type SortValue = string | number;

export interface SortRecord {
  start: number;
  end: number;
  value: SortValue;
}

const compareValues = (a: SortValue, b: SortValue): number =>
  a < b ? -1 : a > b ? 1 : 0;

/**
 * `sort-subr`: the records in sorted order, equal ones as they stood in either
 * direction. What stands between two records stays where it is. Strings go by
 * code point, which is how Emacs' `string-collate-lessp` has them here too.
 */
export const sortRecords = (
  text: string,
  records: SortRecord[],
  reverse = false,
): string => {
  const sorted = [...records].sort(
    (a, b) => (reverse ? -1 : 1) * compareValues(a.value, b.value),
  );
  return records
    .map(({ start }, index) => {
      const between = text.slice(index === 0 ? 0 : records[index - 1].end, start);
      return between + text.slice(sorted[index].start, sorted[index].end);
    })
    .concat(text.slice(records.length === 0 ? 0 : records[records.length - 1].end))
    .join("");
};

/** `string-to-number`: the number text starts with, 0 when it does not start with one. */
export const leadingNumber = (text: string): number =>
  Number(/^[ \t]*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)/i.exec(text)?.[1] ?? 0);

/** Minutes on a clock without time zones, to put times in order. */
export const minutesOf = (time: LocalDateTime): number =>
  dayNumber(time) * 1440 + time.hour * 60 + time.minute;

/** When a timestamp says, in minutes; its day's start without a time, null when it is not a date. */
export const stampMinutes = (raw: string): number | null => {
  const stamp = parseTimestamp(raw);
  return stamp && minutesOf({ ...stamp.date, ...(stamp.time ?? { hour: 0, minute: 0 }) });
};

const ACTIVE = /<\d{4}-\d{2}-\d{2}[^\r\n>]*>/;
const ANY = /[<[]\d{4}-\d{2}-\d{2}[^\r\n>\]]*[>\]]/;

/** The first active timestamp in the text, or else its first inactive one. */
export const firstStampMinutes = (text: string): number | null => {
  const raw = (ACTIVE.exec(text) ?? ANY.exec(text))?.[0];
  return raw === undefined ? null : stampMinutes(raw);
};
