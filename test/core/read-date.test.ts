import * as assert from "assert";
import {
  ReadDateOptions,
  ReadDateResult,
  describeReadDate,
  readDate,
} from "../../src/core/read-date";
import { LocalDateTime, formatTime } from "../../src/core/timestamp";
import { oracleCases } from "./support/oracle";

const timeOf = (time: string): LocalDateTime => {
  const [year, month, day, hour, minute] = time.split(/[- :]/).map(Number);
  return { year, month, day, hour, minute };
};

const pad = (value: number, width: number): string =>
  "0".repeat(Math.max(width - String(value).length, 0)) + String(value);

/** A reading written the way the recorded Emacs form writes `org-read-date'`s. */
const written = ({ date, time, endTime, future }: ReadDateResult): string =>
  [
    `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}` +
      (time ? ` ${formatTime(time)}` : ""),
    endTime ? `${endTime.hour}:${endTime.minute}` : "nil",
    future ? "t" : "nil",
  ].join("|");

/** Emacs records the end time as typed; only its numbers count. */
const recorded = (value: string): string => {
  const [date, endTime, future] = value.split("|");
  const time = /([0-9]+):([0-9]+)/.exec(endTime);
  return [date, time ? `${Number(time[1])}:${Number(time[2])}` : "nil", future].join("|");
};

suite("readDate agrees with Emacs org-read-date", () =>
  oracleCases("read-date").forEach((entry) =>
    test(entry.name, () => {
      const [input, options] = entry.args as [string, ReadDateOptions];
      assert.strictEqual(
        written(readDate(input, timeOf(entry.time as string), options)),
        recorded(entry.value as string),
      );
    }),
  ));

suite("describeReadDate", () => {
  const now = timeOf("2027-01-05 09:05");

  test("shows a date-only reading", () =>
    assert.strictEqual(describeReadDate(readDate("+1d", now)), "=> <2027-01-06 Wed>"));

  test("shows the time once one is typed", () =>
    assert.strictEqual(
      describeReadDate(readDate("fri 11am+2:15", now)),
      "=> <2027-01-08 Fri 11:00-13:15>",
    ));

  test("marks a date pushed into the future", () =>
    assert.strictEqual(describeReadDate(readDate("1", now)), "=> <2027-02-01 Mon> (=>F)"));

  test("uses the default's time when a time is asked for", () =>
    assert.strictEqual(
      describeReadDate(readDate("", now), { withTime: true, inactive: true }),
      "=> [2027-01-05 Tue 09:05]",
    ));
});
