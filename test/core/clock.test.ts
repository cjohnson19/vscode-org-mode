import * as assert from "assert";
import {
  clockDrawerName,
  clockIntoDrawer,
  clockString,
  clockSum,
  durationFromMinutes,
  runningClock,
} from "../../src/core/clock";
import {
  clockCancel,
  clockIn,
  clockOut,
  updateClockTotal,
} from "../../src/core/clock-commands";
import {
  ClockRangeName,
  clockDisplay,
  clockOverlayText,
} from "../../src/core/clock-display";
import {
  CommandContext,
  EditResult,
  applyChanges,
  composeChanges,
  configOf,
  createContext,
  shiftLineStart,
} from "../../src/core/edit";
import { Headline } from "../../src/core/element-types";
import { logBeginning } from "../../src/core/log-drawer";
import { allHeadlines, entryAtCursor } from "../../src/core/selection";
import { lineAt } from "../../src/core/source";
import {
  clockTimestampsDown,
  clockTimestampsUp,
} from "../../src/core/timestamp-commands";
import { TodoAction, todo } from "../../src/core/todo";
import {
  OracleCase,
  TestCommand,
  checkAgainstEmacs,
  oracleCases,
  run,
  unmark,
} from "./support/oracle";

const OPEN_CLOCK = /^[ \t]*CLOCK: \[[^\]]*\][ \t]*$/i;
const ANY_CLOCK = /^[ \t]*CLOCK: *\[[^\]]*\]/i;

/**
 * The context with the clock of its first open CLOCK line running, which is
 * the clock the recorded cases have Emacs pick up before the command.
 */
const running = (ctx: CommandContext): CommandContext => {
  const { lines, starts } = ctx.src;
  const open = lines.findIndex((line) => OPEN_CLOCK.test(line));
  const line = open === -1 ? lines.findIndex((text) => ANY_CLOCK.test(text)) : open;
  return line === -1 ? ctx : { ...ctx, clock: starts[line] };
};

/** What the editor says where C-S-up and C-S-down do not apply. */
const NOT_AT_CLOCK: EditResult = { changes: [], message: "Not at a clock log" };

const commands: Record<string, TestCommand> = {
  clockIn,
  clockInRunning: (ctx) => clockIn(running(ctx)),
  clockOut: (ctx) => clockOut(running(ctx)),
  clockCancel: (ctx) => clockCancel(running(ctx)),
  todo: (ctx, action?: TodoAction) => todo(running(ctx), action),
  updateClockTotal,
  clockTimestampsUp: (ctx) => clockTimestampsUp(ctx) ?? NOT_AT_CLOCK,
  clockTimestampsDown: (ctx) => clockTimestampsDown(ctx) ?? NOT_AT_CLOCK,
  clockDisplay: (ctx, range?: ClockRangeName) => ({
    changes: [],
    message: clockDisplay(ctx, range).message,
  }),
};

suite("clock commands agree with Emacs", () => checkAgainstEmacs("clock", commands));

suite("org-log-beginning agrees with Emacs", () =>
  checkAgainstEmacs("log-drawer", {
    logBeginning: (ctx, create: boolean) => {
      const headline = entryAtCursor(ctx);
      if (headline === null) return undefined;
      const spot = logBeginning(ctx, headline, { create });
      return { changes: spot.changes, cursor: spot.at };
    },
  }));

/** What Emacs said last: an error counts, and its curved quotes are the port's straight ones. */
const said = (entry: OracleCase): string | null =>
  (entry.error ?? entry.message ?? null)?.replace(/[‘’]/g, '"') ?? null;

const BEFORE_FIRST_HEADING = /^Before first headline/;
/** Errors of Emacs Lisp itself, where Org fails on a bracket or past a stamp after doing its work. */
const LISP_ERROR = /^(Wrong type argument|Args out of range)/;

suite("clock", () => {
  const at = (
    marked: string,
    config: Record<string, unknown> = {},
    time = "2027-01-05 10:15",
  ): CommandContext => {
    const { text, cursor } = unmark(marked);
    const [year, month, day, hour, minute] = time.split(/[- :]/).map(Number);
    return createContext(text, {
      cursor,
      config: configOf(config),
      now: { year, month, day, hour, minute },
    });
  };

  test("shows the totals Emacs shows on the headings", () => {
    const differing = oracleCases("clock")
      .filter((entry) => entry.command === "clockDisplay")
      .map((entry) => {
        const ctx = at(entry.input, entry.config, entry.time);
        const shown = clockDisplay(ctx, entry.args?.[0] as ClockRangeName | undefined)
          .totals.map(
            (total) =>
              `${lineAt(ctx.src, total.headline.begin) + 1}|${clockOverlayText(ctx.src, total)}`,
          )
          .join("\n");
        return { name: entry.name, shown, emacs: entry.value ?? "" };
      })
      .filter(({ shown, emacs }) => shown !== emacs);
    assert.deepStrictEqual(differing, []);
  });

  test("says what Emacs says", () => {
    const differing = oracleCases("clock")
      .filter((entry) => !entry.differs && !BEFORE_FIRST_HEADING.test(entry.error ?? ""))
      .filter((entry) => !LISP_ERROR.test(entry.error ?? ""))
      .filter((entry) => entry.command !== "todo" || /^Clock stopped/.test(entry.message ?? ""))
      .map((entry) => ({
        name: entry.name,
        emacs: said(entry),
        port: run(commands[entry.command], entry.input, entry).result?.message ?? null,
      }))
      .filter(({ emacs, port }) => emacs !== port);
    assert.deepStrictEqual(differing, []);
  });

  const clockOf = (result: EditResult | undefined, before: string): string | null => {
    if (result?.clock === undefined || result.clock === null) return null;
    const text = applyChanges(before, result.changes);
    return text.slice(result.clock, text.indexOf("\n", result.clock));
  };

  test("reports where the new clock line is", () => {
    const inputs = [
      "* Task‸\n",
      "* Task‸",
      "* Task\n‸body\n",
      "* Task‸\n  :LOGBOOK:\n  CLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00\n  :END:\n",
      "* Task‸\nCLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00\nbody\n",
      "* Other\n* Task‸\n",
    ];
    inputs.forEach((input) => {
      const ctx = at(input);
      assert.strictEqual(
        clockOf(clockIn(ctx), ctx.src.text)?.trim(),
        "CLOCK: [2027-01-05 Tue 10:15]",
        input,
      );
    });
  });

  test("reports the clock as stopped, moved or left alone", () => {
    const text =
      "* TODO Task\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:05]\n:END:\n* Other\n";
    const ctx = running(at(text));
    assert.strictEqual(clockOut(ctx).clock, null);
    assert.strictEqual(clockCancel(ctx).clock, null);
    assert.strictEqual(todo(ctx, "done")?.clock, null);
    assert.strictEqual(todo(ctx, { keyword: "TODO" })?.clock, undefined);
    assert.strictEqual(clockIn(ctx)?.clock, ctx.clock);
    const other = running(at(text.replace("* Other", "* Other‸")));
    assert.strictEqual(
      clockOf(clockIn(other), other.src.text),
      "CLOCK: [2027-01-05 Tue 10:15]",
    );
    assert.strictEqual(clockOut(at(text)).message, "No active clock");
    assert.strictEqual(clockOut(at(text)).clock, undefined);
    assert.strictEqual(clockCancel(at(text)).message, "No active clock");
  });

  test("keeps the clock running when its start is gone", () => {
    const ctx = running(at("* Task\nclock: [2027-01-05 Tue 09:05]\n"));
    const stopped = clockOut(ctx);
    assert.deepStrictEqual(stopped, { changes: [], message: "Clock start time is gone" });
  });

  test("clocks in although the interrupted clock's start is gone", () => {
    const ctx = running(at("* Task\nclock: [2027-01-05 Tue 09:05]\n* Other‸\n"));
    const result = clockIn(ctx);
    assert.strictEqual(clockOf(result, ctx.src.text), "CLOCK: [2027-01-05 Tue 10:15]");
    assert.ok(result?.message?.startsWith("Clock starts at"));
  });

  test("keeps an edit above the clock apart from the clock's own", () => {
    const text = "* TODO Task\nbody\n:LOGBOOK:\nCLOCK: [2027-01-05 Tue 09:05]\n:END:\n";
    const result = todo(running(at(text)), "done");
    assert.deepStrictEqual(
      result?.changes.map(({ start, end }) => text.slice(start, end)),
      ["TODO", ""],
    );
  });

  test("does not apply before the first heading", () =>
    assert.strictEqual(clockIn(at("intro‸\n* Task\n")), undefined));

  test("reads the drawer settings", () => {
    const name = (text: string, config: Record<string, unknown> = {}) => {
      const ctx = at(text, config);
      const headline = entryAtCursor(ctx) as Headline;
      return [clockIntoDrawer(ctx, headline), clockDrawerName(ctx, headline)];
    };
    assert.deepStrictEqual(name("* A‸\n"), ["LOGBOOK", "LOGBOOK"]);
    assert.deepStrictEqual(name("* A‸\n", { clockIntoDrawer: false }), [null, null]);
    assert.deepStrictEqual(name("* A‸\n", { clockIntoDrawer: 3 }), [3, "LOGBOOK"]);
    assert.deepStrictEqual(name("* A‸\n", { clockIntoDrawer: "X" }), ["X", "X"]);
    assert.deepStrictEqual(name("* A‸\n", { clockIntoDrawer: 3, logIntoDrawer: "N" }), [3, "N"]);
    assert.deepStrictEqual(name("* A‸\n", { logIntoDrawer: "N" }), ["N", "N"]);
    assert.deepStrictEqual(name("* A‸\n", { logIntoDrawer: "" }), ["LOGBOOK", "LOGBOOK"]);
  });

  test("formats durations as Org does", () => {
    const cases: [number, string][] = [
      [0, "0:00"],
      [65, "1:05"],
      [1440, "1d 0:00"],
      [5895, "4d 2:15"],
      [-5, "-0:05"],
      [-1565, "-1d 2:05"],
    ];
    cases.forEach(([minutes, text]) =>
      assert.strictEqual(durationFromMinutes(minutes), text),
    );
  });

  const SUMMED = [
    "* Task",
    ":PROPERTIES:",
    ":LAST_REPEAT: [2027-01-04 Mon 12:00]",
    ":END:",
    ":LOGBOOK:",
    "CLOCK: [2027-01-05 Tue 09:05]",
    "CLOCK: [2027-01-05 Tue 08:00]--[2027-01-05 Tue 08:30] =>  0:30",
    "CLOCK: [2027-01-04 Mon 23:30]--[2027-01-05 Tue 00:45] =>  9:99",
    "CLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00",
    "CLOCK: => 2:00",
    ":END:",
    "#+begin_example",
    "CLOCK: [2027-01-04 Mon 10:00]--[2027-01-04 Mon 11:00] =>  1:00",
    "#+end_example",
    "** Child",
    "CLOCK: [2027-01-03 Sun 10:00]--[2027-01-03 Sun 10:10] =>  0:10",
    "* [[https://x.org][Linked]] heading :tag:",
    "CLOCK: [2027-01-05 Tue 10:00]",
    "",
  ].join("\n");

  test("sums a subtree's clocks from their stamps", () => {
    const ctx = at(SUMMED);
    const [task, child] = allHeadlines(ctx.tree);
    assert.strictEqual(clockSum(child), 10);
    assert.strictEqual(clockSum(task), 30 + 75 + 60 + 120 + 10);
    assert.strictEqual(
      clockSum(task, { year: 2027, month: 1, day: 5, hour: 0, minute: 0 }),
      30 + 45 + 120,
    );
  });

  const clockAt = (ctx: CommandContext, line: number) =>
    runningClock(ctx, ctx.src.starts[line]);

  test("describes the running clock for the mode line", () => {
    const ctx = at(SUMMED);
    const line = (text: string) => ctx.src.lines.indexOf(text);
    const clock = clockAt(ctx, line("CLOCK: [2027-01-05 Tue 09:05]"));
    assert.deepStrictEqual(clock, {
      offset: ctx.src.starts[5],
      stamp: "[2027-01-05 Tue 09:05]",
      start: { year: 2027, month: 1, day: 5, hour: 9, minute: 5 },
      heading: "Task",
      total: 30 + 75 + 120,
    });
    assert.strictEqual(clock && clockString(clock, ctx.now), "[4:55] (Task)");
    const linked = clockAt(ctx, line("CLOCK: [2027-01-05 Tue 10:00]"));
    assert.strictEqual(linked && clockString(linked, ctx.now), "[0:15] (Linked heading)");
    assert.strictEqual(clockAt(ctx, line("CLOCK: => 2:00")), null);
    assert.strictEqual(clockAt(ctx, 0), null);
  });

  test("counts earlier time as the total setting says", () => {
    const total = (setting: string, text = SUMMED) => {
      const ctx = at(text, { clockModeLineTotal: setting });
      return clockAt(ctx, lineAt(ctx.src, text.indexOf("CLOCK: [2027-01-05 Tue 09:05]")))?.total;
    };
    assert.strictEqual(total("all"), 30 + 75 + 60 + 120 + 10);
    assert.strictEqual(total("today"), 30 + 45 + 120);
    assert.strictEqual(total("current"), 120);
    assert.strictEqual(total("repeat"), 30 + 75 + 120);
    assert.strictEqual(total("auto"), 30 + 75 + 120);
    const noRepeat = SUMMED.replace(":LAST_REPEAT: [2027-01-04 Mon 12:00]\n", ":K: v\n");
    assert.strictEqual(total("auto", noRepeat), 30 + 75 + 60 + 120 + 10);
    assert.strictEqual(total("repeat", noRepeat), 30 + 75 + 60 + 120 + 10);
  });

  test("composes two edits without touching the text between them", () => {
    const text = "aaa\nbbb\nccc\n";
    const first = [{ start: 0, end: 3, text: "A" }];
    assert.deepStrictEqual(composeChanges(text, first, [{ start: 6, end: 9, text: "CC" }]), [
      { start: 0, end: 3, text: "A" },
      { start: 8, end: 11, text: "CC" },
    ]);
    assert.deepStrictEqual(composeChanges(text, first, [{ start: 0, end: 2, text: "" }]), [
      { start: 0, end: 4, text: "" },
    ]);
    assert.deepStrictEqual(composeChanges(text, [], first), first);
  });

  test("moves a line start with lines put in front of it", () => {
    assert.strictEqual(shiftLineStart([{ start: 4, end: 4, text: "new\n" }], 4), 8);
    assert.strictEqual(shiftLineStart([{ start: 4, end: 4, text: "  " }], 4), 4);
    assert.strictEqual(shiftLineStart([{ start: 0, end: 4, text: "" }], 4), 0);
  });
});
