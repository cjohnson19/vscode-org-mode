import * as assert from "assert";
import { ctrlCCtrlCInText } from "../../src/core/keys";
import {
  applyFormulaLine,
  iterateBufferTables,
  iterateTable,
  recalculateBufferTables,
  recalculateTable,
  recalculateTableLine,
} from "../../src/core/table-recalc";
import {
  OracleCase,
  TestCommand,
  checkAgainstEmacs,
  oracleCases,
  run,
  unmark,
} from "./support/oracle";

const COMMANDS: Record<string, TestCommand> = {
  recalculateLine: recalculateTableLine,
  recalculateTable,
  iterateTable,
  applyFormulaLine,
  ctrlCCtrlC: ctrlCCtrlCInText,
  recalculateBufferTables,
  iterateBufferTables,
};

suite("table formulas agree with Emacs", () =>
  checkAgainstEmacs("tables-formulas", COMMANDS));

// An error of Lisp itself, which the port words its own way, and the one
// that is the port's command not applying.
const OWN_WORDING = /^Args out of range|^Not at a #\+TBLFM line$/;

suite("table formulas report what Emacs reports", () =>
  oracleCases("tables-formulas")
    .filter((entry) => !entry.differs && !OWN_WORDING.test(entry.error ?? ""))
    .forEach((entry) =>
      test(entry.name, () =>
        assert.strictEqual(
          run(COMMANDS[entry.command], entry.input, entry).result?.message,
          entry.error ?? entry.message,
        ),
      ),
    ));

const DECLINED = "Table left as it is: no support for ";

type Outcome = "same" | "declined" | "stopped" | "wrong";

/**
 * How the port did on a case: as Emacs, or leaving the table alone because
 * it declines a formula or because Emacs stopped with an error too.
 */
const outcomeOf = (entry: OracleCase): Outcome => {
  const { output, text, result } = run(COMMANDS[entry.command], entry.input, entry);
  if (output === entry.output) return "same";
  if (text !== unmark(entry.input).text || result?.message === undefined) return "wrong";
  if (result.message.startsWith(DECLINED)) return "declined";
  return entry.error === undefined ? "wrong" : "stopped";
};

// Of the 950 cases; the other 159 are errors in Emacs. To be counted again
// when the cases are generated anew.
const SAME_WHEN_RECORDED = 717;
const DECLINED_WHEN_RECORDED = 74;

suite("random table formulas agree with Emacs or leave the table alone", () => {
  const cases = oracleCases("tables-formulas-wild");
  cases.forEach((entry) =>
    test(entry.name, () => assert.notStrictEqual(outcomeOf(entry), "wrong")),
  );

  // A formula that came out as in Emacs must not turn into one the port declines.
  test("as many agree as when they were recorded", () => {
    const count = (outcome: Outcome): number =>
      cases.filter((entry) => outcomeOf(entry) === outcome).length;
    assert.ok(count("same") >= SAME_WHEN_RECORDED, `only ${count("same")} agree`);
    assert.ok(count("declined") <= DECLINED_WHEN_RECORDED, `${count("declined")} declined`);
  });
});

const PAIRS = "| 1 | 2 |  |\n| 3 | 4 |  |\n";

const recalculated = (formula: string, command: TestCommand = recalculateTable) => {
  const input = `${PAIRS}#+TBLFM: ${formula}\n`;
  const { text, result } = run(command, input);
  return { message: result?.message, changed: text !== input };
};

suite("table formulas the port does not compute", () => {
  const declined: [string, string, string][] = [
    ["an Emacs Lisp formula", "$3='(+ $1 $2)", "an Emacs Lisp formula"],
    ["Calc units", "$3=$1+$2;u", "Calc units"],
    ["algebra", "$3=$1*x", "* with the variable x"],
    ["a function outside the boundary", "$3=arcsin($1)", "the function arcsin"],
    ["a vector as a value", "$3=[$1, $2]*2", "* with a vector"],
    ["a number in another radix", "$3=16#FF", "the number form 16#FF"],
    ["a timestamp", "$3=<2026-01-01 Thu>", "a timestamp in a formula"],
    ["a division by zero inside a formula", "$3=($1/0)+1", "+ with a division by zero"],
    ["an integer Emacs cannot hold", "$3=2^100000", "an integer too large for Emacs to compute"],
    ["a precision out of reach", "$3=$1+$2;p2000", "a precision of 2000 digits"],
  ];
  declined.forEach(([name, formula, construct]) =>
    test(`leaves the table alone for ${name}`, () =>
      assert.deepStrictEqual(recalculated(formula), {
        message: `${DECLINED}${construct}, in the formula for $3`,
        changed: false,
      })),
  );

  test("declines the whole table when one formula is out of reach", () =>
    assert.deepStrictEqual(recalculated("$1=$1+1::$3=arcsin($1)"), {
      message: `${DECLINED}the function arcsin, in the formula for $3`,
      changed: false,
    }));

  test("declines every table of the buffer when one formula is out of reach", () => {
    const input = `| 1 |  |\n#+TBLFM: $2=$1+1\n\n${PAIRS}#+TBLFM: $3=arcsin($1)\n`;
    const { text, result } = run(recalculateBufferTables, input);
    assert.strictEqual(text, input);
    assert.strictEqual(result?.message, `${DECLINED}the function arcsin, in the formula for $3`);
  });

  test("leaves the table alone where Org stops halfway with an error", () =>
    assert.deepStrictEqual(recalculated("$3=@+1$1"), {
      message: "Row descriptor +1 leads outside table",
      changed: false,
    }));

  test("adds up a range of thousands of fields", () => {
    const rows = Array.from({ length: 10000 }, (_, index) => `| ${index + 1} |  |\n`).join("");
    const { text } = run(recalculateTable, `${rows}#+TBLFM: @1$2=vsum(@1$1..@>$1)\n`);
    assert.ok(/^\| +1 \| 50005000 \|\n/.test(text));
  });

  test("declines a formula too long to evaluate", () =>
    assert.deepStrictEqual(recalculated(`$3=1${"+1".repeat(10000)}`), {
      message: `${DECLINED}a formula this long, in the formula for $3`,
      changed: false,
    }));

  test("keeps CRLF line endings", () =>
    assert.strictEqual(
      run(recalculateTable, "| 1 |  |\r\n| 2 |  |\r\n#+TBLFM: $2=$1*2\r\n").text,
      "| 1 | 2 |\r\n| 2 | 4 |\r\n#+TBLFM: $2=$1*2\r\n",
    ));

  // Emacs looks for a data line after the rule and never comes back.
  test("stops at a reference to the rule that ends the table", () => {
    const input = "| 1 | 2 |\n|---+---|\n#+TBLFM: $2=@I$1\n";
    const { text, result } = run(recalculateTable, input);
    assert.strictEqual(text, input);
    assert.strictEqual(result?.message, "A reference names the rule that ends the table");
  });

  test("stops at a formula for column 0, which Emacs never returns from", () =>
    assert.deepStrictEqual(recalculated("$0=1"), {
      message: `${DECLINED}a formula for column 0`,
      changed: false,
    }));
});

suite("remote references", () => {
  // Emacs finds an ID only in a file, which the recorded cases do not have.
  test("names a table by the ID of its entry", () =>
    assert.strictEqual(
      run(
        recalculateTable,
        "* H\n:PROPERTIES:\n:ID: abc\n:END:\n| 1 | 2 |\n* T\n| 7 | ‸ |\n#+TBLFM: $2=remote(abc, @1$2)\n",
      ).output,
      "* H\n:PROPERTIES:\n:ID: abc\n:END:\n| 1 | 2 |\n* T\n| 7 | ‸2 |\n#+TBLFM: $2=remote(abc, @1$2)\n",
    ));

  test("stops where the entry has no table of its own", () =>
    assert.strictEqual(
      run(
        recalculateTable,
        "* H\n:PROPERTIES:\n:ID: abc\n:END:\n** Sub\n| 1 | 2 |\n* T\n| 7 | ‸ |\n#+TBLFM: $2=remote(abc, @1$2)\n",
      ).result?.message,
      "Cannot find a table at NAME or ID abc",
    ));

  test("leaves the table alone when a formula names its own table", () =>
    assert.strictEqual(
      run(recalculateTable, "#+NAME: s\n| 7 | ‸ |\n#+TBLFM: $2=remote(s, @1$1)\n").result?.message,
      `${DECLINED}a remote reference to the table it is in, in the formula for $2`,
    ));
});

suite("table formula messages", () => {
  test("recalculating a line says so", () =>
    assert.strictEqual(recalculated("$3=$1+$2", recalculateTableLine).message, "Re-applying formulas... done"));

  test("recalculating the table says nothing", () =>
    assert.strictEqual(recalculated("$3=$1+$2").message, undefined));

  test("iterating counts the passes", () => {
    assert.strictEqual(recalculated("$3=$1+$2", iterateTable).message, "Convergence after 2 iterations");
    assert.strictEqual(
      run(iterateTable, "| 1 | 2 | 3 |\n#+TBLFM: $3=$1+$2\n").result?.message,
      "Table was already stable",
    );
    assert.strictEqual(
      run(iterateTable, "| 1 | 1 |\n#+TBLFM: $1=$2+1::$2=$1\n").result?.message,
      "No convergence after 10 iterations",
    );
  });

  test("iterating every table counts the passes", () =>
    assert.strictEqual(
      run(iterateBufferTables, "| 1 |  |  |\n#+TBLFM: $3=$2+1::$2=$1+1\n").result?.message,
      "Convergence after 2 iterations",
    ));

  test("does not apply outside a table", () => {
    assert.strictEqual(run(recalculateTable, "text\n").result, undefined);
    assert.strictEqual(run(applyFormulaLine, "text\n#+TBLFM: $1=1\n").result, undefined);
  });
});
