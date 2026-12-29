// Ports of the clock commands of org-clock.el: `org-clock-in',
// `org-clock-out', `org-clock-cancel' and `org-clock-update-time-maybe'.
// The one running clock is `ctx.clock`; a result's `clock` says where it is
// afterwards. A clock that runs in another file is the caller's to stop.

import {
  cancelClock,
  clockHeading,
  clockSumStart,
  isClockedEntry,
  startClock,
  stopClock,
} from "./clock";
import { CommandContext, EditResult, minimalChange, sequence } from "./edit";
import { headlineAt } from "./entry";
import { CLOCK_PREFIX, escapeRegExp } from "./patterns";
import { entryAtCursor } from "./selection";
import { lineAt } from "./source";
import { clockLineUpdated } from "./timestamp-commands";
import { formatTimestamp, timestampOf } from "./timestamp";
import { todo } from "./todo";

/**
 * Moves the entry whose heading starts at `begin` to `state` unless it is in
 * it, as the switch-to-state options of the clock commands do. The cursor
 * stays with its text.
 */
const switchState = (
  ctx: CommandContext,
  begin: number,
  state: string,
): EditResult | undefined => {
  const line = ctx.src.lines[lineAt(ctx.src, begin)] ?? "";
  const inState = new RegExp(`^\\*+ [ \\t]*${escapeRegExp(state)}(?:[ \\t]|$)`);
  if (state === "" || inState.test(line)) return undefined;
  const changed = todo(
    { ...ctx, cursor: begin, selection: { start: begin, end: begin }, clock: undefined },
    { keyword: state },
  );
  return changed && { changes: changed.changes, message: changed.message };
};

const invalidState = (result: EditResult | undefined): boolean =>
  /^State .* not valid in this file$/.test(result?.message ?? "");

/**
 * `org-clock-out': stops the running clock, then moves its entry to the
 * `org.clockOutSwitchToState` state when one is set.
 */
export const clockOut = (ctx: CommandContext): EditResult => {
  const stopped = stopClock(ctx);
  const state = ctx.config.get<string>("clockOutSwitchToState", "");
  const headline =
    ctx.clock === undefined ? null : headlineAt(ctx.src, ctx.tree, ctx.clock);
  if (stopped.clock !== null || headline === null || state === "") return stopped;
  return sequence(ctx, stopped, (after) => {
    const switched = switchState(after, headline.begin, state);
    return (
      switched && {
        changes: switched.changes,
        message: invalidState(switched) ? switched.message : stopped.message,
      }
    );
  });
};

/** `org-clock-cancel': takes the running clock back out of the file. */
export const clockCancel = (ctx: CommandContext): EditResult => cancelClock(ctx);

const quoted = (text: string): string => `"${text.replace(/[\\"]/g, "\\$&")}"`;

/**
 * `org-clock-in': starts the clock on the entry at the cursor, after
 * stopping a clock that runs elsewhere in the text. The entry first moves to
 * the `org.clockInSwitchToState` state when one is set. Undefined before the
 * first heading.
 */
export const clockIn = (ctx: CommandContext): EditResult | undefined => {
  const headline = entryAtCursor(ctx);
  if (headline === null) return undefined;
  if (isClockedEntry(ctx, headline)) {
    return {
      changes: [],
      message: `Clock continues in ${quoted(clockHeading(headline))}`,
      clock: ctx.clock,
    };
  }
  // Org stops the other clock quietly: one whose line is gone is just dropped.
  const interrupted: EditResult =
    ctx.clock === undefined ? { changes: [] } : { ...clockOut(ctx), clock: null };
  const state = ctx.config.get<string>("clockInSwitchToState", "");
  const switched = sequence(ctx, interrupted, (after, shift) =>
    switchState(after, shift(headline.begin), state),
  );
  if (invalidState(switched)) return switched;
  return sequence(ctx, switched, (after, shift) => {
    const entry = headlineAt(after.src, after.tree, shift(headline.begin));
    if (entry === null) return undefined;
    const stamp = formatTimestamp(timestampOf(after.now, { active: false, time: after.now }));
    return {
      ...startClock(after, entry),
      message: `Clock starts at ${stamp} - ${clockSumStart(after, entry).note}`,
    };
  });
};

const CLOSED_CLOCK =
  /^([ \t]*CLOCK: *)([[<][^\]>]+[\]>])(-+)([[<][^\]>]+[\]>])([ \t]*=>.*)?/i;

/**
 * Where a column ends up when Org rewrites `old` at `start` as text of
 * `length`: one inside it is pushed past the new text.
 */
const afterRewrite = (
  column: number,
  start: number,
  old: string,
  length: number,
): number =>
  column < start
    ? column
    : column <= start + old.length
      ? start + length
      : column + length - old.length;

/**
 * `org-clock-update-time-maybe': on a closed CLOCK line, writes both stamps
 * in standard form and works the total out again from them. Undefined on any
 * other line; on the line of a clock that still runs there is nothing to do.
 * The cursor never moves right, and one in the old total falls back in front
 * of the new one.
 */
export const updateClockTotal = (ctx: CommandContext): EditResult | undefined => {
  const line = lineAt(ctx.src, ctx.cursor);
  const text = ctx.src.lines[line] ?? "";
  if (!CLOCK_PREFIX.test(text)) return undefined;
  const updated = clockLineUpdated(text);
  const [before, after] = [CLOSED_CLOCK.exec(text), CLOSED_CLOCK.exec(updated)];
  if (before === null || after === null) return { changes: [] };
  const start = ctx.src.starts[line];
  const origin = ctx.cursor - start;
  const firstStart = before[1].length;
  const secondStart = firstStart + after[2].length + before[3].length;
  const totalStart = secondStart + after[4].length;
  const pastStamps = afterRewrite(
    afterRewrite(origin, firstStart, before[2], after[2].length),
    secondStart,
    before[4],
    after[4].length,
  );
  const column = before[5] !== undefined && pastStamps > totalStart ? totalStart : pastStamps;
  return {
    changes: updated === text ? [] : [minimalChange(start, text, updated)],
    cursor: start + Math.min(column, origin),
  };
};
