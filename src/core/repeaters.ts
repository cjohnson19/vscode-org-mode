// The timestamp side of `org-auto-repeat-maybe': which stamps of an entry
// repeat, and where they go when the task is done.

import { CommandContext, EditResult, TextChange, shiftOffset } from "./edit";
import { Headline } from "./element-types";
import { planningOf, propertiesOf } from "./entry";
import { matchAll } from "./iterate";
import { entryElements } from "./log-drawer";
import { ownObjects } from "./object-contents";
import { flattenObjects } from "./objects";
import { entryProperty } from "./properties";
import { lineAt, lineEnd } from "./source";
import { LocalDateTime, compareDates, dayNumber } from "./timestamp";
import { StampField, minutesOf, movedStamp, stampTime } from "./timestamp-commands";

/** `org-repeat-re': group 1 is the repeater. */
const REPEATING = /<\d{4}-\d\d-\d\d [^>\n]*?([.+]?\+\d+[hdwmy](?:\/\d+[hdwmy])?)[^>\n]*>/g;

interface RepeatingStamp {
  begin: number;
  end: number;
  text: string;
  repeater: string;
  /** What Org's message calls it: the planning keyword, or `Plain:`. */
  label: string;
}

/** Where the entry's own text ends: at its first subheading or the end of its subtree. */
const entryEnd = (headline: Headline): number =>
  headline.children.find(({ type }) => type === "headline")?.begin ?? headline.end;

const planningLabel = (before: string): string =>
  matchAll(/SCHEDULED:|DEADLINE:/g, before).slice(-1)[0]?.[0] ?? "Plain:";

/**
 * The entry's stamps with a repeater, in the order of the text: those the
 * agenda reads, on the planning line, in properties and in the text, and not
 * those in comments or blocks.
 */
const repeatingStamps = (ctx: CommandContext, headline: Headline): RepeatingStamp[] => {
  const { src } = ctx;
  const found = matchAll(REPEATING, src.text.slice(headline.begin, entryEnd(headline)));
  if (found.length === 0) return [];
  const planning = planningOf(headline);
  const planningEnd = planning ? lineEnd(src, lineAt(src, planning.begin)) : 0;
  const spans = [
    ...propertiesOf(headline),
    ...[headline, ...entryElements(headline)]
      .flatMap((element) => flattenObjects(ownObjects(src, element)))
      .filter(({ type }) => type === "timestamp"),
  ];
  return found.flatMap((match) => {
    const begin = headline.begin + match.index;
    const planned = planning !== null && planning.begin <= begin && begin < planningEnd;
    return planned || spans.some((span) => span.begin <= begin && begin < span.end)
      ? [
          {
            begin,
            end: begin + match[0].length,
            text: match[0],
            repeater: match[1],
            label: planned
              ? planningLabel(src.text.slice(planning.begin, begin))
              : "Plain:",
          },
        ]
      : [];
  });
};

const FIELDS: Record<string, StampField> = { h: "hour", d: "day", w: "day", m: "month", y: "year" };

interface Interval {
  /** `+` catches up with today, `.` counts from today, and neither shifts once. */
  kind: "+" | "." | null;
  amount: number;
  field: StampField;
}

const intervalOf = (repeater: string): Interval => {
  const [, kind, count, unit] = /^([.+])?\+(\d+)([hdwmy])/.exec(repeater) as RegExpExecArray;
  return {
    kind: kind === "+" || kind === "." ? kind : null,
    amount: Number(count) * (unit === "w" ? 7 : 1),
    field: FIELDS[unit],
  };
};

/** `org-get-repeat': true when the entry's first repeater is not one of zero length, which stands for a canceled one. */
export const repeats = (ctx: CommandContext, headline: Headline): boolean => {
  const [first] = repeatingStamps(ctx, headline);
  return first !== undefined && intervalOf(first.repeater).amount !== 0;
};

const hasTime = (text: string): boolean => /\d{1,2}:\d{2}/.test(text);

/** Why the entry cannot repeat: a stamp repeats by hours and has no time. Null when it can. */
export const repeatProblem = (ctx: CommandContext, headline: Headline): string | null => {
  const hourless = repeatingStamps(ctx, headline)
    .filter(({ text }) => !hasTime(text))
    .map(({ repeater }) => intervalOf(repeater))
    .find(({ field }) => field === "hour");
  return hourless === undefined
    ? null
    : `Cannot repeat in ${hourless.amount} hour(s) because no hour has been set`;
};

/** The stamp moved by whole intervals, at least one, until it is after now. */
const caughtUp = (text: string, { amount, field }: Interval, now: LocalDateTime): string => {
  const passed = (stamp: string): boolean => {
    const time = stampTime(stamp) as LocalDateTime;
    return field === "hour"
      ? minutesOf(time) <= minutesOf(now)
      : compareDates(time, now) <= 0;
  };
  let moved = movedStamp(text, amount, field);
  while (amount > 0 && passed(moved)) moved = movedStamp(moved, amount, field);
  // Org goes one interval too far and back, which shows in months of different lengths.
  return movedStamp(movedStamp(moved, -amount, field), amount, field);
};

const fromNow = (text: string, { amount, field }: Interval, now: LocalDateTime): string => {
  const time = stampTime(text) as LocalDateTime;
  const today =
    field === "hour"
      ? movedStamp(text, minutesOf(now) - minutesOf(time), "minute")
      : movedStamp(text, dayNumber(now) - dayNumber(time), "day");
  return movedStamp(today, amount, field);
};

/** A stamp's next occurrence. A `--2d` warning is for one occurrence only and goes away. */
const nextOccurrence = (text: string, interval: Interval, now: LocalDateTime): string => {
  const next =
    interval.kind === "+"
      ? caughtUp(text, interval, now)
      : interval.kind === "."
        ? fromNow(text, interval, now)
        : movedStamp(text, interval.amount, interval.field);
  return next.replace(/ --\d+[hdwmy]/g, "");
};

/** Moves every repeating stamp of the entry to its next occurrence. */
export const shiftRepeaters = (ctx: CommandContext, headline: Headline): EditResult => {
  const shifted = repeatingStamps(ctx, headline).map((stamp) => ({
    ...stamp,
    next: nextOccurrence(stamp.text, intervalOf(stamp.repeater), ctx.now),
  }));
  const changes = shifted.map(({ begin, end, next }) => ({ start: begin, end, text: next }));
  // Org writes the stamp anew, so a cursor in or next to it ends up behind it.
  const under = shifted.find(({ begin, end }) => begin <= ctx.cursor && ctx.cursor <= end);
  return {
    changes,
    ...(under ? { cursor: shiftOffset(changes, under.begin) + under.next.length } : {}),
    message: `Entry repeats: ${shifted.map(({ label, next }) => `${label} ${next} `).join("")}`,
  };
};

/**
 * The removal of a SCHEDULED date that does not repeat, which means nothing
 * any more once the task repeats by another date.
 */
export const dropSingleSchedule = (
  ctx: CommandContext,
  headline: Headline,
): TextChange[] => {
  const { src } = ctx;
  const scheduled = planningOf(headline)?.scheduled ?? null;
  if (scheduled === null || matchAll(REPEATING, scheduled).length > 0) return [];
  const text = src.text.slice(headline.begin, entryEnd(headline));
  return matchAll(/\bSCHEDULED: +<[^>\n]+>[ \t]*/g, text).map((match) => {
    const start = headline.begin + match.index;
    const end = start + match[0].length;
    const line = lineAt(src, start);
    const before = src.text.slice(src.starts[line], start);
    const alone = (before + src.text.slice(end, lineEnd(src, line))).trim() === "";
    return alone
      ? { start: src.starts[line], end: src.starts[line + 1], text: "" }
      : { start: /\S $/.test(before) ? start - 1 : start, end, text: "" };
  });
};

/**
 * `org-todo-repeat-to-state': the keyword a repeating task goes back to from
 * `from`, the state it had before it was marked done. That is the one its
 * REPEAT_TO_STATE property or the `org.todoRepeatToState` setting names,
 * else the first of its sequence, or for a type the type it had.
 */
export const stateAfterRepeat = (
  ctx: CommandContext,
  headline: Headline,
  from: string | null,
): string | null => {
  const { todo } = ctx.settings;
  const setting = ctx.config.get<boolean | string>("todoRepeatToState", false);
  // A property with no value still counts as set, and is no keyword.
  const wanted =
    entryProperty(ctx, headline, "REPEAT_TO_STATE") ??
    (typeof setting === "string" ? setting : setting ? from : null);
  if (wanted && todo.all.includes(wanted)) return wanted;
  const sequence = todo.sequences.find(({ keywords }) =>
    keywords.some(({ name }) => name === from),
  );
  return sequence?.type === "type" ? from : (sequence?.keywords[0].name ?? null);
};

/** `org-cancel-repeater': sets the repeater of the entry's first date to zero, so that marking it done ends it. */
export const cancelRepeater = (ctx: CommandContext, headline: Headline): TextChange[] => {
  const text = ctx.src.text.slice(headline.begin, entryEnd(headline));
  const stamp = /<\d{4}-\d\d-\d\d[^>\n]*>/.exec(text);
  if (stamp === null) return [];
  const upTo = text.slice(0, stamp.index + stamp[0].length);
  return matchAll(/([ \t]+[.+]?\+)(\d+)[hdwmy]/g, upTo)
    .slice(-1)
    .map((match) => {
      const start = headline.begin + match.index + match[1].length;
      return { start, end: start + match[2].length, text: "0" };
    });
};
