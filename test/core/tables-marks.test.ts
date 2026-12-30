import * as assert from "assert";
import { ctrlCCtrlCInText } from "../../src/core/keys";
import {
  nextTableField,
  nextTableRow,
  previousTableField,
  returnInTable,
  rotateTableMarks,
} from "../../src/core/table-commands";
import { SumResult, sumTable } from "../../src/core/table-sum";
import { TestCommand, checkAgainstEmacs, oracleCases, run } from "./support/oracle";

const COMMANDS: Record<string, TestCommand> = {
  nextField: nextTableField,
  previousField: previousTableField,
  nextRow: nextTableRow,
  return: returnInTable,
  ctrlCCtrlC: ctrlCCtrlCInText,
  rotateMarks: rotateTableMarks,
  sum: sumTable,
};

suite("table marks agree with Emacs", () => checkAgainstEmacs("tables-marks", COMMANDS));

const summed = (input: string): SumResult | undefined => run(sumTable, input).result;

suite("table sums are the totals Emacs puts in the kill ring", () => {
  oracleCases("tables-marks")
    .filter((entry) => entry.command === "sum")
    .forEach((entry) =>
      test(entry.name, () => {
        const result = summed(entry.input);
        assert.strictEqual(result?.total, entry.value);
        if (entry.error !== undefined) assert.strictEqual(result?.message, entry.error);
      }),
    );

  test("says how many fields were added up", () =>
    assert.strictEqual(
      summed("| 1‸ |\n| x |\n| 2.5 |\n")?.message,
      "Sum of 2 items: 3.5 (copied to the clipboard)",
    ));

  test("does not apply outside a table", () => assert.strictEqual(summed("text‸\n"), undefined));
});

suite("table marks", () => {
  test("C-# tells what the new mark means", () =>
    assert.strictEqual(
      run(rotateTableMarks, "|   | a‸ |\n").result?.message,
      "Automatically recalculate this line upon TAB, RET, and C-c C-c in the line",
    ));

  test("TAB goes on from a marked line whose formula is out of reach", () => {
    const { output, result } = run(nextTableField, "| # | 2‸ | 3 |  |\n#+TBLFM: $4=$2*x\n");
    assert.strictEqual(output, "| # | 2 | ‸3 |   |\n#+TBLFM: $4=$2*x\n");
    assert.strictEqual(
      result?.message,
      "Table left as it is: no support for * with the variable x, in the formula for $4",
    );
  });

  test("TAB stays where Org stops with an error", () => {
    const input = "| # | 2‸ | 3 |  |\n#+TBLFM: $4=$2::$4=$3\n";
    const { output, result } = run(nextTableField, input);
    assert.strictEqual(output, input);
    assert.strictEqual(
      result?.message,
      "Double definition ‘$4=’ in TBLFM line, please fix by hand",
    );
  });
});
