import * as assert from "assert";
import { CommandContext, applyChanges, createContext } from "../../src/core/edit";
import {
  PlanningDateKind,
  planningPrompt,
  removePlanningDate,
  setPlanningDate,
} from "../../src/core/timestamp-commands";
import { messagesDiffering } from "./support/messages";
import { TestCommand, checkAgainstEmacs, unmark } from "./support/oracle";

const commands: Record<string, TestCommand> = {
  // `typed` is what the user adds to the prompt, which starts out holding
  // the time of the date being changed unless they clear it first.
  setPlanningDate: (
    ctx: CommandContext,
    kind: PlanningDateKind,
    typed: string,
    keepInitialInput: boolean,
  ) =>
    setPlanningDate(
      ctx,
      kind,
      (keepInitialInput ? (planningPrompt(ctx, kind)?.initialInput ?? "") : "") + typed,
    ),
  removePlanningDate,
};

suite("deadline and schedule agree with Emacs", () => {
  checkAgainstEmacs("planning", commands);

  test("and say what Emacs says", () =>
    assert.deepStrictEqual(messagesDiffering("planning", commands), []));
});

suite("the deadline and schedule prompt", () => {
  const at = (marked: string): CommandContext => {
    const { text, cursor, selection } = unmark(marked);
    return createContext(text, {
      cursor,
      selection,
      now: { year: 2027, month: 1, day: 5, hour: 9, minute: 7 },
    });
  };

  test("starts from the entry's current date", () =>
    assert.deepStrictEqual(
      planningPrompt(at("* Task\nDEADLINE: <2027-03-12 Fri 08:00 +1w>\nbo‸dy\n"), "DEADLINE"),
      { default: { year: 2027, month: 3, day: 12, hour: 8, minute: 0 }, initialInput: "08:00" },
    ));

  test("starts from now when the entry has no such date", () =>
    assert.deepStrictEqual(
      planningPrompt(at("* Task‸\nDEADLINE: <2027-03-12 Fri>\n"), "SCHEDULED"),
      { default: { year: 2027, month: 1, day: 5, hour: 9, minute: 7 }, initialInput: "" },
    ));

  test("starts from now for several selected entries", () =>
    assert.deepStrictEqual(
      planningPrompt(at("⁁* A\nSCHEDULED: <2027-03-10 Wed>\n* B\n‸"), "SCHEDULED"),
      { default: { year: 2027, month: 1, day: 5, hour: 9, minute: 7 }, initialInput: "" },
    ));

  test("there is none before the first heading", () =>
    assert.strictEqual(planningPrompt(at("intro‸\n* Task\n"), "SCHEDULED"), undefined));

  test("each selected entry keeps its own repeater", () => {
    const ctx = at("⁁* A\nSCHEDULED: <2027-03-10 Wed +1w>\n* B\nSCHEDULED: <2027-03-11 Thu .+2d>\n‸");
    const result = setPlanningDate(ctx, "SCHEDULED", "2027-04-01");
    assert.strictEqual(
      applyChanges(ctx.src.text, result?.changes ?? []),
      "* A\nSCHEDULED: <2027-04-01 Thu +1w>\n* B\nSCHEDULED: <2027-04-01 Thu .+2d>\n",
    );
  });

  test("says what was done", () => {
    const scheduled = "* Task‸\nSCHEDULED: <2027-03-10 Wed>\n";
    assert.strictEqual(
      setPlanningDate(at(scheduled), "DEADLINE", "2027-03-12")?.message,
      "Deadline on <2027-03-12 Fri>",
    );
    assert.strictEqual(
      removePlanningDate(at(scheduled), "SCHEDULED")?.message,
      "Entry is no longer scheduled.",
    );
    assert.strictEqual(
      removePlanningDate(at(scheduled), "DEADLINE")?.message,
      "Entry had no deadline to remove",
    );
  });
});
