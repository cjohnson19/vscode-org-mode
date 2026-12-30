import { BRACKET_LINK, TABLE_RULE } from "./patterns";

/** A table row as `org-table-to-lisp` reads it: its trimmed fields, or a rule. */
export type TableRow = string[] | "hline";

export interface TableOptions {
  /** `org-table-number-fraction`: the share of numbers that right-aligns a column. */
  numberFraction: number;
  /**
   * Measure a bracket link by the text shown for it, as Org does while it
   * hides link syntax. Off, a link is as wide as its source text.
   */
  descriptiveLinks: boolean;
}

export const DEFAULT_TABLE_OPTIONS: TableOptions = {
  numberFraction: 0.5,
  descriptiveLinks: false,
};

const WIDE_RANGES: [number, number][] = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f],
  [0x1f680, 0x1f6ff],
  [0x1f900, 0x1f9ff],
  [0x20000, 0x3fffd],
];

const ZERO_WIDTH = /^(?:\p{Mn}|\p{Me}|\u200d|[\ufe00-\ufe0f])$/u;
const TAB_WIDTH = 8;

const charWidth = (char: string): number => {
  if (ZERO_WIDTH.test(char)) return 0;
  const code = char.codePointAt(0) ?? 0;
  return WIDE_RANGES.some(([from, to]) => from <= code && code <= to) ? 2 : 1;
};

/**
 * Columns `text` takes on screen starting at column 0: East Asian wide
 * characters and emoji take two, combining marks none, a tab runs to the
 * next multiple of eight.
 */
export const displayWidth = (text: string): number =>
  Array.from(text).reduce(
    (width, char) =>
      char === "\t"
        ? width + TAB_WIDTH - (width % TAB_WIDTH)
        : width + charWidth(char),
    0,
  );

/** The offset in `text` that display column `column` falls on, or its end. */
export const offsetAtColumn = (text: string, column: number): number => {
  const boundaries = Array.from(text).reduce(
    (offsets, char) => [...offsets, offsets[offsets.length - 1] + char.length],
    [0],
  );
  return (
    boundaries.find(
      (offset) => displayWidth(text.slice(0, offset)) >= column,
    ) ?? text.length
  );
};

const shownText = (field: string): string =>
  field.replace(
    BRACKET_LINK,
    (_link, target: string, description?: string) => description ?? target,
  );

/** The columns `field` takes up on screen under `options`. */
export const fieldWidth = (field: string, options: TableOptions): number =>
  displayWidth(options.descriptiveLinks ? shownText(field) : field);

export const isRule = (line: string): boolean => TABLE_RULE.test(line);

const trimBlanks = (text: string): string => text.replace(/^[ \t]+|[ \t]+$/g, "");

/** Reads a table line. Text after the last bar counts as a field unless it is blank. */
export const parseRow = (line: string): TableRow => {
  if (isRule(line)) return "hline";
  const pieces = line.replace(/^[ \t]*\|/, "").split("|");
  const closed = /^[ \t]*$/.test(pieces[pieces.length - 1]);
  return (closed ? pieces.slice(0, -1) : pieces).map(trimBlanks);
};

// org-table-number-regexp, which Org matches without regard to case.
const NUMBER =
  /^(?:[<>]?[-+^.0-9]*[0-9][-+^.0-9eEdDx()%:]*|[<>]?[-+]?0x[0-9a-f.]+|[<>]?[-+]?[0-9]+#[0-9a-z.]+|nan|[-+u]?inf)$/i;
const ALIGNMENT_COOKIE = /^<([lrc])[0-9]*>$/i;

export interface Column {
  width: number;
  /** "l", "r" or "c"; anything else pads on the right like "l". */
  alignment: string;
}

/**
 * A column is as wide as its widest field. A `<l>`, `<r>` or `<c>` cookie
 * sets its alignment; without one it aligns right when enough of the
 * non-empty fields above any cookie look like numbers.
 */
const columnOf = (
  rows: string[][],
  index: number,
  options: TableOptions,
): Column => {
  const fields = rows.map((row) => row[index] ?? "");
  const cookieAt = fields.findIndex((field) => ALIGNMENT_COOKIE.test(field));
  const counted = (cookieAt === -1 ? fields : fields.slice(0, cookieAt)).filter(
    (field) => field !== "",
  );
  const numbers = counted.filter((field) => NUMBER.test(field)).length;
  const byContent =
    numbers >= options.numberFraction * counted.length ? "r" : "l";
  return {
    width: Math.max(1, ...fields.map((field) => fieldWidth(field, options))),
    alignment:
      cookieAt === -1
        ? byContent
        : (ALIGNMENT_COOKIE.exec(fields[cookieAt])?.[1] ?? byContent),
  };
};

/** `org-table--align-field`: a field padded to its column, with a blank on either side. */
export const alignField = (
  field: string,
  { width, alignment }: Column,
  options: TableOptions,
): string => {
  const spaces = width - fieldWidth(field, options);
  const before =
    alignment === "r" ? spaces : alignment === "c" ? Math.floor(spaces / 2) : 0;
  return ` ${" ".repeat(before)}${field}${" ".repeat(spaces - before)} `;
};

const columnsOf = (
  table: TableRow[],
  ruleOnlyColumns: number,
  options: TableOptions,
): Column[] => {
  const rows = table.filter((row): row is string[] => row !== "hline");
  return rows.length === 0
    ? Array.from({ length: ruleOnlyColumns }, () => ({
        width: 1,
        alignment: "l",
      }))
    : Array.from(
        { length: Math.max(...rows.map((row) => row.length)) },
        (_, index) => columnOf(rows, index, options),
      );
};

const layout = (
  table: TableRow[],
  opening: string,
  ruleOnlyColumns: number,
  options: TableOptions,
  columns = columnsOf(table, ruleOnlyColumns, options),
): string[] => {
  const rule = columns.map(({ width }) => "-".repeat(width + 2)).join("+");
  return table.map(
    (row) =>
      opening +
      (row === "hline"
        ? rule
        : columns
            .map((column, index) => alignField(row[index] ?? "", column, options))
            .join("|")) +
      "|",
  );
};

/**
 * Re-aligns the lines of one table the way `org-table-align` does. Every
 * line takes the indentation of the first, and short rows gain empty fields.
 */
export const alignLines = (
  lines: string[],
  options: TableOptions = DEFAULT_TABLE_OPTIONS,
  columns?: Column[],
): string[] => {
  if (lines.length === 0) return [];
  const opening = /^[ \t]*\|/.exec(lines[0])?.[0] ?? "|";
  // A table of nothing but rules gets its column count from its first line.
  const ruleOnlyColumns = lines[0].split("+").length;
  return layout(lines.map(parseRow), opening, ruleOnlyColumns, options, columns);
};

/**
 * The widths and alignments `org-table-align` gives the columns. Passed back
 * to `alignLines`, they lay a table out as it was last aligned, which is how
 * Org justifies a field it changes in a table that is already aligned.
 */
export const tableColumns = (
  lines: string[],
  options: TableOptions = DEFAULT_TABLE_OPTIONS,
): Column[] =>
  lines.length === 0
    ? []
    : columnsOf(lines.map(parseRow), lines[0].split("+").length, options);

/** Writes rows of fields as the lines of an aligned table. */
export const formatTable = (
  rows: TableRow[],
  options: TableOptions = DEFAULT_TABLE_OPTIONS,
): string[] => layout(rows, "|", 1, options);
