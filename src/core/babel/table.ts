import { unfold } from "../iterate";
import { isBlank } from "../source";
import { alignLines, formatTable as formatRows } from "../table";
import {
  BabelValue,
  HLINE,
  Hline,
  displayText,
  isHline,
  isList,
  stringRead,
} from "./values";

export type TableRow = string[] | Hline;

/** The lines of an Org table for `rows`, aligned as `org-table-align` leaves them. */
export const formatTable = (rows: TableRow[]): string[] =>
  formatRows(rows.map((row) => (isHline(row) ? "hline" : row)));

/** `org-table-to-lisp` for one line that starts a table row. */
const rowOf = (line: string): TableRow => {
  const afterBar = line.replace(/^[ \t]*\|/, "");
  if (afterBar.startsWith("-")) return HLINE;
  const cells = afterBar.split("|");
  const closed = isBlank(cells[cells.length - 1]) ? cells.slice(0, -1) : cells;
  return closed.map((cell) => cell.replace(/^[ \t]+|[ \t]+$/g, ""));
};

/** `org-table-to-lisp`: the rows of the table that `lines` starts with. */
export const tableToLisp = (lines: string[]): TableRow[] => {
  const end = lines.findIndex((line) => !/^[ \t]*\|/.test(line));
  return (end === -1 ? lines : lines.slice(0, end)).map(rowOf);
};

const CSV_STEP = /[ \t]*$|[ \t]*"([^"\n]*)"("?)|[^,\n]+|[ \t]*,/y;

/** One CSV line as the table line `org-table-convert-region` turns it into. */
const csvLine = (line: string): string => {
  const scanner = new RegExp(CSV_STEP.source, "y");
  const pieces = unfold<number, string>(0, (at) => {
    if (at > line.length) return undefined;
    scanner.lastIndex = at;
    const match = scanner.exec(line);
    if (match === null) return undefined;
    if (scanner.lastIndex === line.length && /^[ \t]*$/.test(match[0])) {
      return [" |", line.length + 1];
    }
    if (match[1] !== undefined) return [match[1] + match[2], scanner.lastIndex];
    return [/,$/.test(match[0]) ? " | " : match[0], scanner.lastIndex];
  });
  return `| ${pieces.join("")}`;
};

type Separator = "tab" | "comma" | "space" | "none";

/** The separator `org-table-convert-region` settles on for `babel-auto`. */
const detectSeparator = (lines: string[]): Separator => {
  if (!lines.some((line) => /^[^\t]+$/.test(line))) return "tab";
  if (!lines.some((line) => /^[^,]+$/.test(line))) return "comma";
  return lines.length === 1 ? "none" : "space";
};

const tableLine = (line: string, separator: Separator): string => {
  if (separator === "comma") return csvLine(line);
  if (separator === "tab") return `| ${line.replace(/\t/g, "| ")}`;
  const body = line.replace(/^ */, "");
  return `| ${separator === "space" ? body.replace(/ *\t *| +/g, "| ") : body}`;
};

/** `org-table-convert-region-max-lines`. */
const MAX_TABLE_LINES = 999;

/**
 * `org-babel-import-elisp-from-file`: reads a block's raw output as a table
 * when it looks like one, and as a scalar when the table would be trivial.
 * Output too long for Org to convert stays a string.
 */
export const importResults = (
  text: string,
  separator?: Separator,
): BabelValue => {
  if (text === "") return null;
  const lines = text.replace(/\n$/, "").split("\n");
  if (lines.length > MAX_TABLE_LINES) return text;
  const chosen = separator ?? detectSeparator(lines);
  const split = tableToLisp(lines.map((line) => tableLine(line, chosen))).filter(
    (row): row is string[] => !isHline(row),
  );
  const columns = split.reduce((most, row) => Math.max(most, row.length), 1);
  const rows = split.map((row) =>
    Array.from({ length: columns }, (_, index) => stringRead(row[index] ?? "")),
  );
  return rows.length === 1 && rows[0].length === 1 ? rows[0][0] : rows;
};

/** A list result as table rows; a flat list is a single row. */
export const tableRows = (value: BabelValue[]): TableRow[] => {
  const nested = value.every((entry) => isHline(entry) || isList(entry));
  const rows = nested ? value : [value];
  return rows.map((row) =>
    isHline(row) ? HLINE : (row as BabelValue[]).map(displayText),
  );
};

/** Aligns the table that `lines` starts with, leaving what follows untouched. */
export const alignLeadingTable = (lines: string[]): string[] => {
  const end = lines.findIndex((line) => !/^[ \t]*\|/.test(line));
  const count = end === -1 ? lines.length : end;
  return [...alignLines(lines.slice(0, count)), ...lines.slice(count)];
};
