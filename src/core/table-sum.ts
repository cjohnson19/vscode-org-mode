import { CommandContext, EditResult } from "./edit";
import { LispNumber, fixedPoint, numberToString, stringToNumber } from "./lisp-number";
import { lineAt } from "./source";
import { Sheet, TableError, analyze, fieldAt } from "./table-sheet";
import { DATA_LINE, columnNumber, tableAt } from "./table-state";

export interface TableSum {
  /** How many fields held a number or a time. */
  count: number;
  /** The total as Org shows it and puts it in the kill ring. */
  text: string;
}

interface Summand {
  value: LispNumber;
  isTime: boolean;
}

const TIME = /^([0-9]+):([0-9]+)(?::([0-9]+))?$/;

/** `org-table-get-number-for-summing`: nothing for text and for a zero. */
const summandOf = (field: string): Summand | undefined => {
  const text = field.replace(/^ *\|? */, "").replace(/ *\|? *$/, "");
  if (text.includes("0") && /^[-+ \t0.edED]+$/.test(text)) return undefined;
  const time = TIME.exec(text);
  if (time !== null) {
    const [hours, minutes, seconds] = [time[1], time[2], time[3] ?? "0"].map(Number);
    return { value: hours + minutes / 60 + seconds / 3600, isTime: true };
  }
  const value = stringToNumber(text);
  return value === BigInt(0) ? undefined : { value, isTime: false };
};

/** Lisp's `+`: whole numbers stay exact until a float joins them. */
const plus = (a: LispNumber, b: LispNumber): LispNumber =>
  typeof a === "bigint" && typeof b === "bigint" ? a + b : Number(a) + Number(b);

const modulo = (value: number, by: number): number => {
  const rest = value % by;
  return rest < 0 ? rest + by : rest;
};

const two = (value: number): string => fixedPoint(value, 0).padStart(2, "0");

const clock = (hours: number): string => {
  const seconds = 3600 * hours;
  const rest = modulo(seconds, 3600);
  return `${Math.floor(seconds / 3600)}:${two(Math.floor(rest / 60))}:${two(modulo(rest, 60))}`;
};

const requireField = (sheet: Sheet, line: number, column: number): void => {
  const fields = sheet.rows[line];
  if (fields === undefined || column < 1 || column > fields.length) {
    throw new TableError("Not in table data field");
  }
};

/**
 * `org-table-sum`: the total of the numbers in the column of the cursor, or
 * in the rectangle between the two ends of a selection. Times add up as
 * hours, minutes and seconds. Undefined outside a table.
 */
export const tableSum = (ctx: CommandContext): TableSum | undefined => {
  const table = tableAt(ctx);
  if (table === undefined) return undefined;
  const { src, selection } = ctx;
  const { block, state } = table;
  if (!state.lines.some((line) => DATA_LINE.test(line))) throw new TableError("No table data");
  const sheet = analyze(state.lines);
  const corner = (offset: number) => {
    const line = lineAt(src, offset);
    return {
      line: line - block.first,
      column: columnNumber(src.lines[line], offset - src.starts[line]),
    };
  };
  const cursor = corner(ctx.cursor);
  const selected = selection.start !== selection.end;
  const from = selected
    ? corner(selection.start)
    : { line: sheet.dataLines[0], column: cursor.column };
  const to = selected
    ? corner(selection.end)
    : { line: sheet.dataLines[sheet.dataLines.length - 1], column: cursor.column };
  requireField(sheet, from.line, from.column);
  requireField(sheet, to.line, to.column);
  const [left, right] = [from.column, to.column].sort((a, b) => a - b);
  const summands = sheet.rows
    .map((row, line) => ({ row, line }))
    .filter(({ row, line }) => row !== undefined && line >= from.line && line <= to.line)
    .flatMap(({ line }) =>
      Array.from({ length: right - left + 1 }, (_, index) =>
        summandOf(fieldAt(sheet, line, left + index)),
      ),
    )
    .filter((summand): summand is Summand => summand !== undefined);
  const total = summands.reduce<LispNumber>((sum, { value }) => plus(sum, value), BigInt(0));
  return {
    count: summands.length,
    text: summands.some(({ isTime }) => isTime) ? clock(Number(total)) : numberToString(total),
  };
};

export interface SumResult extends EditResult {
  /** The total, for the clipboard as Org puts it in the kill ring. */
  total?: string;
}

/** C-c + in a table: tells the total, which the editor also copies. */
export const sumTable = (ctx: CommandContext): SumResult | undefined => {
  try {
    const sum = tableSum(ctx);
    return (
      sum && {
        changes: [],
        message: `Sum of ${sum.count} items: ${sum.text} (copied to the clipboard)`,
        total: sum.text,
      }
    );
  } catch (error) {
    if (error instanceof TableError) return { changes: [], message: error.message };
    throw error;
  }
};
