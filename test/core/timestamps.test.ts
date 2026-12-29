import * as assert from "assert";
import { CommandContext, configOf, createContext } from "../../src/core/edit";
import {
  TimestampOptions,
  insertTimestamp,
  normalizeTimestamp,
  promptPreview,
  timestampDown,
  timestampDownDay,
  timestampPrompt,
  timestampUp,
  timestampUpDay,
  toggleTimestampType,
} from "../../src/core/timestamp-commands";
import { messagesDiffering } from "./support/messages";
import { TestCommand, checkAgainstEmacs, unmark } from "./support/oracle";

const commands: Record<string, TestCommand> = {
  timestampUp,
  timestampDown,
  timestampUpDay,
  timestampDownDay,
  toggleTimestampType,
  normalizeTimestamp,
  // `typed` is what the user adds to the prompt, which starts out holding
  // the time of the stamp being changed unless they clear it first.
  insertTimestamp: (
    ctx: CommandContext,
    typed: string,
    options: TimestampOptions,
    keepInitialInput: boolean,
  ) =>
    insertTimestamp(
      ctx,
      (keepInitialInput ? timestampPrompt(ctx).initialInput : "") + typed,
      options,
    ),
};

suite("timestamp commands agree with Emacs", () => {
  checkAgainstEmacs("timestamps", commands);

  test("and say what Emacs says", () =>
    assert.deepStrictEqual(messagesDiffering("timestamps", commands), []));
});

suite("the timestamp prompt", () => {
  const at = (marked: string, config: Record<string, unknown> = {}): CommandContext => {
    const { text, cursor, selection } = unmark(marked);
    return createContext(text, {
      cursor,
      selection,
      config: configOf(config),
      now: { year: 2027, month: 1, day: 5, hour: 9, minute: 7 },
    });
  };

  test("starts from now away from a timestamp", () =>
    assert.deepStrictEqual(timestampPrompt(at("x ‸ y")), {
      default: { year: 2027, month: 1, day: 5, hour: 9, minute: 7 },
      initialInput: "",
    }));

  test("rounds now to the first of org.timestampRoundingMinutes", () =>
    assert.deepStrictEqual(
      timestampPrompt(at("‸", { timestampRoundingMinutes: [5, 5] })).default,
      { year: 2027, month: 1, day: 5, hour: 9, minute: 5 },
    ));

  test("starts from the timestamp at the cursor, with its time as the answer so far", () =>
    assert.deepStrictEqual(timestampPrompt(at("<2027-03-10 Wed 14:45-16:15 +1w‸>")), {
      default: { year: 2027, month: 3, day: 10, hour: 14, minute: 45 },
      initialInput: "14:45+1:30",
    }));

  test("takes the half of a range the cursor is in", () => {
    const range = "<2027-03-10 Wed>--<2027-03-12 Fri>";
    assert.strictEqual(timestampPrompt(at(`‸${range}`)).default.day, 10);
    assert.strictEqual(timestampPrompt(at(`${range}‸`)).default.day, 12);
  });

  test("shows the default and how the answer reads", () => {
    const ctx = at("x ‸ y");
    const prompt = timestampPrompt(ctx);
    assert.strictEqual(
      promptPreview(ctx, "fri 11am+1:30", prompt),
      "Date+time [2027-01-05]: => <2027-01-08 Fri 11:00-12:30>",
    );
    assert.strictEqual(
      promptPreview(ctx, "", prompt, { inactive: true, withTime: true }),
      "Date+time [2027-01-05 09:07]: => [2027-01-05 Tue 09:07]",
    );
    assert.strictEqual(
      promptPreview(ctx, "3", prompt),
      "Date+time [2027-01-05]: => <2027-02-03 Wed> (=>F)",
    );
    assert.strictEqual(
      promptPreview(at("x ‸ y", { readDatePreferFuture: false }), "3", prompt),
      "Date+time [2027-01-05]: => <2027-01-03 Sun>",
    );
  });
});
