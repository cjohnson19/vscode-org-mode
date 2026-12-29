import * as assert from "assert";
import { CommandContext } from "../../src/core/edit";
import {
  alignTable,
  deleteTableColumn,
  insertTableColumn,
  insertTableRow,
  insertTableRowBelow,
  insertTableRule,
  insertTableRuleAbove,
  killTableRow,
  moveTableColumnLeft,
  moveTableColumnRight,
  moveTableRowDown,
  moveTableRowUp,
  nextTableField,
  nextTableRow,
  previousTableField,
  returnInTable,
  tableRuleAndMove,
  tableRuleAndMoveSameColumn,
} from "../../src/core/table-commands";
import {
  TableSeparator,
  convertRegionToTable,
  createTable,
} from "../../src/core/table-create";
import { displayWidth, formatTable, parseRow } from "../../src/core/table";
import { checkAgainstEmacs, run } from "./support/oracle";

suite("table alignment agrees with Emacs", () =>
  checkAgainstEmacs("tables-align", { alignTable }));

suite("table motion agrees with Emacs", () =>
  checkAgainstEmacs("tables-motion", {
    nextField: nextTableField,
    previousField: previousTableField,
    nextRow: nextTableRow,
    returnInTable,
  }));

suite("table structure edits agree with Emacs", () =>
  checkAgainstEmacs("tables-structure", {
    insertColumn: insertTableColumn,
    deleteColumn: deleteTableColumn,
    moveColumnLeft: moveTableColumnLeft,
    moveColumnRight: moveTableColumnRight,
    insertRow: insertTableRow,
    insertRowBelow: insertTableRowBelow,
    killRow: killTableRow,
    moveRowUp: moveTableRowUp,
    moveRowDown: moveTableRowDown,
    insertHline: insertTableRule,
    insertHlineAbove: insertTableRuleAbove,
    hlineAndMove: tableRuleAndMove,
    hlineAndMoveSameColumn: tableRuleAndMoveSameColumn,
  }));

suite("table creation agrees with Emacs", () =>
  checkAgainstEmacs("tables-create", {
    createTable: (ctx: CommandContext, size: string) => createTable(ctx, size),
    convertRegion: (ctx: CommandContext, separator?: TableSeparator) =>
      convertRegionToTable(ctx, separator),
  }));

const output = (
  command: Parameters<typeof run>[0],
  input: string,
  options?: Parameters<typeof run>[2],
): string | undefined => {
  const { result, output: text } = run(command, input, options);
  return result === undefined ? undefined : text;
};

suite("table model", () => {
  test("formatTable writes aligned lines from cells", () => {
    assert.deepStrictEqual(
      formatTable([["Name", "Count"], "hline", ["apples", "12"], ["日本"]]),
      [
        "| Name   | Count |",
        "|--------+-------|",
        "| apples |    12 |",
        "| 日本   |       |",
      ],
    );
  });

  test("formatTable follows alignment cookies", () => {
    assert.deepStrictEqual(formatTable([["<r>", "<c>"], ["a", "b"], ["ccc", "ddddd"]]), [
      "| <r> |  <c>  |",
      "|   a |   b   |",
      "| ccc | ddddd |",
    ]);
  });

  test("formatTable of nothing is nothing", () => {
    assert.deepStrictEqual(formatTable([]), []);
  });

  test("displayWidth counts screen columns", () => {
    assert.strictEqual(displayWidth("abc"), 3);
    assert.strictEqual(displayWidth("日本"), 4);
    assert.strictEqual(displayWidth("e\u0301"), 1);
    assert.strictEqual(displayWidth("a\tb"), 9);
  });

  test("parseRow splits a line into trimmed fields", () => {
    assert.deepStrictEqual(parseRow("  | a | b c |"), ["a", "b c"]);
    assert.deepStrictEqual(parseRow("|a|b"), ["a", "b"]);
    assert.deepStrictEqual(parseRow("||x||"), ["", "x", ""]);
    assert.deepStrictEqual(parseRow("|"), []);
    assert.strictEqual(parseRow("|---+--"), "hline");
  });
});

suite("table commands away from a table", () => {
  const everywhere = [
    alignTable,
    nextTableField,
    previousTableField,
    nextTableRow,
    returnInTable,
    insertTableColumn,
    deleteTableColumn,
    moveTableColumnLeft,
    moveTableColumnRight,
    insertTableRow,
    insertTableRowBelow,
    killTableRow,
    moveTableRowUp,
    moveTableRowDown,
    insertTableRule,
    insertTableRuleAbove,
    tableRuleAndMove,
    tableRuleAndMoveSameColumn,
  ];
  const places: [string, string][] = [
    ["a line of text", "te‸xt\n| a |\n"],
    ["a source block", "#+begin_src sh\n| a‸ |\n|bbb|\n#+end_src\n"],
    ["an example block", "#+begin_example\n| a‸ |\n#+end_example\n"],
    ["a table.el table", "+---+\n| a‸ |\n+---+\n"],
    ["the formula line", "| a |\n#+TBLFM: ‸$1=1\n"],
    ["the empty line after the last row", "| a |\n‸"],
  ];
  places.forEach(([place, input]) =>
    test(`do not apply on ${place}`, () =>
      everywhere.forEach((command) =>
        assert.strictEqual(run(command, input).result, undefined),
      )),
  );

  test("convert needs a selection", () => {
    assert.strictEqual(run(convertRegionToTable, "a b‸\n").result, undefined);
  });
});

suite("table commands where the port goes its own way", () => {
  test("RET leaves the row edges to the ordinary newline", () => {
    assert.strictEqual(output(returnInTable, "| a | b |‸\n| c | d |\n"), undefined);
    assert.strictEqual(output(returnInTable, "‸| a | b |\n"), undefined);
    assert.strictEqual(output(returnInTable, " ‸ | a | b |\n"), undefined);
    assert.strictEqual(output(returnInTable, "| a | b |  ‸\n"), undefined);
    assert.strictEqual(
      output(returnInTable, "| a‸ | b |\n| c | d |\n"),
      "| a | b |\n| ‸c | d |\n",
    );
  });

  test("links count in full unless they are shown by description", () => {
    const input = "| [[https://example.com][site]] | a |\n| x‸ | b |\n";
    assert.strictEqual(
      output(alignTable, input),
      "| [[https://example.com][site]] | a |\n| ‸x                             | b |\n",
    );
    assert.strictEqual(
      output(alignTable, input, { config: { descriptiveLinks: true } }),
      "| [[https://example.com][site]] | a |\n| ‸x    | b |\n",
    );
  });

  test("a rule under an unterminated last row goes on its own line", () => {
    assert.strictEqual(
      output(insertTableRule, "| a‸ | b |"),
      "| a‸ | b |\n|---+---|\n",
    );
    assert.strictEqual(
      output(tableRuleAndMove, "| a‸ | b |"),
      "| a | b |\n|---+---|\n| ‸  |   |\n",
    );
  });

  test("a table created after text starts on the next line", () => {
    assert.strictEqual(
      output(createTable, "some text‸\nmore\n", { args: ["2x2"] }),
      "some text\n‸|   |   |\n|---+---|\n|   |   |\nmore\n",
    );
    assert.strictEqual(
      output(createTable, "  some‸ text\nmore\n", { args: ["2x2"] }),
      "  some\n‸  |   |   |\n  |---+---|\n  |   |   |\n text\nmore\n",
    );
    assert.strictEqual(
      output(createTable, "some text‸", { args: ["2x1"] }),
      "some text\n‸|   |   |\n",
    );
  });

  test("killing the only row leaves the formulas alone", () => {
    assert.strictEqual(
      output(killTableRow, "text\n| a‸ |\n#+TBLFM: @1$1=3::@2$1=4\n"),
      "tex‸t\n#+TBLFM: @1$1=3::@2$1=4\n",
    );
  });
});

suite("table commands in the editor's terms", () => {
  test("a new table takes the configured size", () => {
    assert.strictEqual(
      output(createTable, "‸\n", { config: { tableDefaultSize: "2x2" } }),
      "‸|   |   |\n|---+---|\n|   |   |\n\n",
    );
    assert.strictEqual(
      output(createTable, "‸\n"),
      "‸|   |   |   |   |   |\n|---+---+---+---+---|\n|   |   |   |   |   |\n\n",
    );
  });

  test("a size that is not Columns x Rows changes nothing", () => {
    const { result } = run(createTable, "‸\n", { args: ["abc"] });
    assert.deepStrictEqual(result?.changes, []);
    assert.ok(result?.message?.includes("Columns x Rows"));
  });

  test("errors come back as messages", () => {
    const left = run(moveTableColumnLeft, "| a‸ | b |\n").result;
    assert.deepStrictEqual(left?.changes, []);
    assert.strictEqual(left?.message, "Cannot move column further left");
    assert.strictEqual(
      run(moveTableColumnRight, "| a | b‸ |\n").result?.message,
      "Cannot move column further right",
    );
    assert.strictEqual(
      run(moveTableRowUp, "| a‸ |\n| b |\n").result?.message,
      "Cannot move row further",
    );
    assert.strictEqual(
      run(deleteTableColumn, "‸| a |\n").result?.message,
      "Not in table data field",
    );
    assert.strictEqual(
      run(previousTableField, "| a‸ | b |\n").result?.message,
      "Cannot move to previous table field",
    );
  });

  test("changed formulas are reported", () => {
    const { result, output: text } = run(
      insertTableColumn,
      "| a‸ | b |\n#+TBLFM: $2=$1\n",
    );
    assert.strictEqual(text, "| ‸  | a | b |\n#+TBLFM: $3=$2\n");
    assert.strictEqual(result?.message, "The formulas in #+TBLFM have been updated");
    assert.strictEqual(
      run(insertTableColumn, "| a | b‸ |\n#+TBLFM: $1=7\n").result?.message,
      undefined,
    );
  });

  test("CRLF line ends are kept", () => {
    assert.strictEqual(
      output(nextTableField, "| a‸ | b |\r\n|ccc|d|\r\nafter\r\n"),
      "| a   | ‸b |\r\n| ccc | d |\r\nafter\r\n",
    );
    assert.strictEqual(
      output(nextTableField, "| a | b‸ |\r\n"),
      "| a | b |\r\n| ‸  |   |\r\n",
    );
    assert.strictEqual(
      output(insertTableColumn, "| a‸ | b |\r\n#+TBLFM: $2=$1\r\n"),
      "| ‸  | a | b |\r\n#+TBLFM: $3=$2\r\n",
    );
    assert.strictEqual(
      output(createTable, "text‸\r\nmore\r\n", { args: ["1x1"] }),
      "text\r\n‸|   |\r\nmore\r\n",
    );
  });

  test("an aligned table is left untouched", () => {
    assert.deepStrictEqual(
      run(alignTable, "| a   | ‸b |\n| ccc | d |\n").result?.changes,
      [],
    );
  });
});
