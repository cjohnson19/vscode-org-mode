import * as assert from "assert";
import { CoreCommand, firstOf } from "../../src/core/edit";
import { sortEntries, sortList } from "../../src/core/sort";
import { durationMinutes, sortTable } from "../../src/core/table-sort";
import { checkWithCrlf } from "./support/line-ends";
import { checkAgainstEmacs, run } from "./support/oracle";

const dispatch: CoreCommand = firstOf(
  (ctx) => sortTable(ctx, { key: "a" }),
  (ctx) => sortList(ctx, { key: "a" }),
  (ctx) => sortEntries(ctx, { key: "a" }),
);

const COMMANDS = { sort: sortTable, dispatch };

suite("sorting table rows agrees with Emacs", () => {
  checkAgainstEmacs("table-sort", COMMANDS);

  test("a selection sorts its rows by the column it starts in", () => {
    const sort = (input: string) => run(sortTable, input, { args: [{ key: "a" }] }).output;
    assert.strictEqual(
      sort("| d | 1 |\n| c | ⁁4 |\n| b | 3 |\n‸| a | 2 |\n"),
      "| d | 1 |\n| a | ‸2 |\n| b | 3 |\n| c | 4 |\n",
    );
    assert.strictEqual(
      sort("| c‸ |\n|---|\n| b |\n| a⁁ |\n| 0 |\n"),
      "| a‸ |\n|---|\n| b |\n| c |\n| 0 |\n",
    );
  });

  test("case counts only when asked for", () => {
    const sort = (withCase: boolean) =>
      run(sortTable, "| b‸ |\n| B |\n| a |\n", { args: [{ key: "a", withCase }] }).output;
    assert.strictEqual(sort(false), "| a‸ |\n| b |\n| B |\n");
    assert.strictEqual(sort(true), "| B‸ |\n| a |\n| b |\n");
  });

  test("durations are read in all of Org's forms", () => {
    assert.strictEqual(durationMinutes("1d 1:30"), 1530);
    assert.strictEqual(durationMinutes("1:00:30"), 60.5);
    assert.strictEqual(durationMinutes("7"), null);
    assert.strictEqual(durationMinutes(""), null);
  });
});

suite("sorting table rows with CRLF line ends", () => checkWithCrlf("table-sort", COMMANDS));
