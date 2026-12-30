import { findIndexFrom, findLastIndexBefore, iterate } from "./iterate";
import { parseRow } from "./table";

// A table as the spreadsheet sees it, after `org-table-analyze`, and the
// references of org-table.el resolved against it: `@2$3`, `@-1`, `@I..@II`,
// `$<`, `@>` and the rest.

/** Org signals this error, which stops a recalculation. */
export class TableError extends Error {}

/** The fields of a data line, or undefined for a rule. */
export type Row = string[] | undefined;

export interface FieldPosition {
  /** Index of the table line. */
  line: number;
  column: number;
}

export interface Sheet {
  rows: Row[];
  /** Whether the last field of each line has no bar after it. */
  open: boolean[];
  /** The index of each data line, in order: data line 1 is `dataLines[0]`. */
  dataLines: number[];
  /** `org-table-current-ncol`: the fields of the first data line. */
  columns: number;
  /** Columns named in a `!` row. */
  columnNames: Map<string, number>;
  /** Parameters from `$` rows and the values of the fields named by `^` and `_` rows. */
  parameters: Map<string, string>;
  namedFields: Map<string, FieldPosition>;
}

const NAME = /^[a-zA-Z][_a-zA-Z0-9]*$/;

export const isName = (text: string): boolean => NAME.test(text);

const withEntries = <V>(pairs: [string, V][]): Map<string, V> => new Map(pairs);

/** A line's marker in the first column: `!`, `$`, `^`, `_`, `#`, `*` or `/`. */
export const markOf = (row: Row): string => row?.[0] ?? "";

const columnNames = (rows: Row[]): Map<string, number> => {
  const names = rows.find((row) => markOf(row) === "!") ?? [];
  // Two columns of one name: the name is the first one's.
  return withEntries(
    names
      .map((name, index): [string, number] => [name, index + 1])
      .filter(([name], index) => index > 0 && isName(name))
      .reverse(),
  );
};

const PARAMETER = /^([a-zA-Z][_a-zA-Z0-9]*|%) *= *(.*)/;

const rowParameters = (row: Row): [string, string][] =>
  markOf(row) === "$"
    ? (row ?? [])
        .slice(1)
        .map((field) => PARAMETER.exec(field))
        .flatMap((match) => (match ? [[match[1], match[2]] as [string, string]] : []))
    : [];

interface NamedField extends FieldPosition {
  name: string;
  value: string;
}

/** The fields a `^` row names in the line above it, or a `_` row in the line below. */
const fieldsNamedBy = (rows: Row[], index: number): NamedField[] => {
  const mark = markOf(rows[index]);
  if (mark !== "^" && mark !== "_") return [];
  const line = mark === "_" ? index + 1 : index - 1;
  const values = rows[line];
  if (values === undefined) return [];
  return (rows[index] ?? [])
    .map((name, at) => ({ name, value: values[at], line, column: at + 1 }))
    .filter(({ name, value }, at) => at > 0 && value !== undefined && isName(name));
};

/** `org-table-analyze` for the lines of one table. */
export const analyze = (lines: string[]): Sheet => {
  const rows = lines.map((line) => {
    const row = parseRow(line);
    return row === "hline" ? undefined : row;
  });
  const dataLines = rows.flatMap((row, index) => (row === undefined ? [] : [index]));
  if (dataLines.length === 0) throw new TableError("The table has no data line");
  const named = rows.flatMap((_, index) => fieldsNamedBy(rows, index));
  return {
    rows,
    open: lines.map((line, index) => rows[index] !== undefined && !/\|[ \t]*$/.test(line)),
    dataLines,
    columns: (rows[dataLines[0]] ?? []).length,
    columnNames: columnNames(rows),
    parameters: withEntries([
      ...rows.flatMap(rowParameters),
      ...named.map(({ name, value }): [string, string] => [name, value]),
    ]),
    namedFields: withEntries(
      named.map(({ name, line, column }): [string, FieldPosition] => [name, { line, column }]),
    ),
  };
};

/** The line types Org searches, which end with a rule that is not there. */
const isRuleAt = ({ rows }: Sheet, line: number): boolean =>
  line === rows.length || rows[line] === undefined;

/** `org-table--row-type`: the line of the `count`th rule or data line from `from`. */
const lineOfType = (
  sheet: Sheet,
  rule: boolean,
  count: number,
  from: number,
  backwards: boolean,
  descriptor: string,
): number => {
  const length = sheet.rows.length + 1;
  const inside = (line: number): boolean => line >= 0 && line < length;
  const next = (line: number): number => {
    const found = backwards
      ? findLastIndexBefore(sheet.rows, line, 0, (_, at) => isRuleAt(sheet, at) === rule)
      : findIndexFrom([...sheet.rows, undefined], line + 1, length, (_, at) => isRuleAt(sheet, at) === rule);
    return found === -1 ? (backwards ? -1 : length) : found;
  };
  const line = Array.from({ length: count }).reduce<number>(
    (at) => (inside(at) ? next(at) : at),
    from,
  );
  if (!inside(line)) {
    throw new TableError(`Row descriptor ${descriptor} leads outside table`);
  }
  // The rule after the last line does not exist: it stands for the last line.
  return line === length - 1 ? line - 1 : line;
};

const DESCRIPTOR = /^(([-+])?(I+))?(([-+])?([0-9]+))?/;

/**
 * `org-table--descriptor-line`: the line a row descriptor such as `2`, `-1`,
 * `I`, `-II` or `II+1` names, seen from line `current`. A descriptor of 0
 * names no line, which the caller reads as the current one.
 */
export const descriptorLine = (
  sheet: Sheet,
  descriptor: string,
  current: number,
): number | undefined => {
  if (/^[0-9]+$/.test(descriptor)) {
    const number = Number(descriptor);
    if (number > sheet.dataLines.length) {
      throw new TableError(`Row ${descriptor} leads outside table`);
    }
    return number === 0 ? undefined : sheet.dataLines[number - 1];
  }
  const [, , ruleSign, rules, , offsetSign, offset] = DESCRIPTOR.exec(descriptor) ?? [];
  if ((!rules && !offset) || (rules && offset && !offsetSign)) {
    throw new TableError(`Invalid row descriptor \`${descriptor}'`);
  }
  const fromTop = rules !== undefined && ruleSign === undefined;
  const ruleCount =
    rules === undefined
      ? undefined
      : rules.length - (fromTop && isRuleAt(sheet, 0) ? 1 : 0);
  const atRule =
    ruleCount === undefined
      ? current
      : lineOfType(sheet, true, ruleCount, fromTop ? 0 : current, ruleSign === "-", descriptor);
  return offset === undefined
    ? atRule
    : lineOfType(sheet, false, Number(offset), atRule, offsetSign === "-", descriptor);
};

// `org-table-range-regexp`.
export const RANGE =
  /@([-+]?I*[-+]?[0-9]*)(\$[-+]?[0-9]+)?(\.\.@?([-+]?I*[-+]?[0-9]*)(\$[-+]?[0-9]+)?)?/;

interface Corners {
  /** Whether the reference names more than one field. */
  isRange: boolean;
  /** The line and column of the reference, or of the start of a range. */
  line: number;
  column: number;
  firstLine: number;
  lastLine: number;
  firstColumn: number;
  lastColumn: number;
}

const columnOf = (reference: string | undefined, current: number): number => {
  const text = reference?.slice(1);
  if (text === undefined || Number(text) === 0) return current;
  return Number(text) + (/^[-+]/.test(text) ? current : 0);
};

/** The lines and columns a reference spans, seen from a field. */
const cornersOf = (sheet: Sheet, reference: string, at: FieldPosition): Corners => {
  const plain = /^\$[0-9]+\.\.\$[0-9]+$/.test(reference)
    ? reference.replace(/\$/g, "@0$")
    : reference;
  const match = RANGE.exec(plain);
  if (!match) throw new TableError(`Invalid table range specifier \`${reference}'`);
  const lineOf = (descriptor: string | undefined): number =>
    (descriptor ? descriptorLine(sheet, descriptor, at.line) : undefined) ?? at.line;
  const [line1, line2] = [lineOf(match[1]), lineOf(match[4])];
  const [column1, column2] = [columnOf(match[2], at.column), columnOf(match[5], at.column)];
  return {
    isRange: match[3] !== undefined && !(line1 === line2 && column1 === column2),
    line: line1,
    column: column1,
    firstLine: Math.min(line1, line2),
    lastLine: Math.max(line1, line2),
    firstColumn: Math.min(column1, column2),
    lastColumn: Math.max(column1, column2),
  };
};

/**
 * `org-table-get-field`: what follows the last bar for a column the line
 * does not have, which is nothing unless the last field is still open.
 */
export const fieldAt = (sheet: Sheet, line: number, column: number): string => {
  const row = sheet.rows[line] ?? [];
  return row[sheet.open[line] ? Math.min(column, row.length) - 1 : column - 1] ?? "";
};

const dataLineFrom = (sheet: Sheet, line: number): number => {
  const found = findIndexFrom(sheet.rows, line, sheet.rows.length, (row) => row !== undefined);
  if (found === -1) throw new TableError("A reference names the rule that ends the table");
  return found;
};

const dataLineUpTo = (sheet: Sheet, line: number): number => {
  const found = findLastIndexBefore(sheet.rows, line + 1, 0, (row) => row !== undefined);
  if (found === -1) throw new TableError("A reference names the rule that starts the table");
  return found;
};

const requireField = (sheet: Sheet, line: number, column: number): void => {
  if (column < 1 || column > (sheet.rows[line] ?? []).length) {
    throw new TableError("Not in table data field");
  }
};

/**
 * `org-table-get-range`: the field a reference names, or for a range the
 * fields of its rectangle row by row. A rule a reference lands on stands for
 * the data line after it, or at the end of a range the one before it.
 */
export const rangeAt = (
  sheet: Sheet,
  reference: string,
  at: FieldPosition,
): string | string[] => {
  const corners = cornersOf(sheet, reference, at);
  if (!corners.isRange) {
    return fieldAt(sheet, dataLineFrom(sheet, corners.line), corners.column);
  }
  const first = dataLineFrom(sheet, corners.firstLine);
  const last = dataLineUpTo(sheet, corners.lastLine);
  // In a line whose last field is open, a column past it is that field.
  const within = (line: number, column: number): number =>
    sheet.open[line] ? Math.min(column, (sheet.rows[line] ?? []).length) : column;
  const lastColumn = within(last, corners.lastColumn);
  requireField(sheet, last, lastColumn);
  // Between two rules with no data line there is nothing, yet Org comes back
  // with the last field of the line above them.
  if (first > last) return [fieldAt(sheet, last, lastColumn)];
  const firstColumn = within(first, corners.firstColumn);
  requireField(sheet, first, firstColumn);
  return sheet.rows
    .slice(first, last + 1)
    .flatMap((row, offset) =>
      row === undefined
        ? []
        : Array.from({ length: lastColumn - firstColumn + 1 }, (_, index) =>
            fieldAt(sheet, first + offset, firstColumn + index),
          ),
    );
};

/** `org-table-line-to-dline`: the number of the data line at `line`, or of its neighbor. */
const dataLineNumber = (sheet: Sheet, line: number, above: boolean): number | undefined => {
  const { dataLines } = sheet;
  if (line < dataLines[0] || line > dataLines[dataLines.length - 1]) return undefined;
  const upTo = dataLines.filter((dataLine) => dataLine <= line).length;
  return dataLines[upTo - 1] === line || above ? upTo : upTo + 1;
};

/** The data line number of a table line. */
export const dataLineOf = (sheet: Sheet, line: number): number =>
  sheet.dataLines.filter((dataLine) => dataLine <= line).length;

/**
 * The fields a range on the left of a formula covers, as `@R$C` references:
 * `org-table-expand-lhs-ranges` for anything but a single field.
 */
export const targetsOf = (sheet: Sheet, target: string, at: FieldPosition): string[] => {
  const corners = cornersOf(sheet, target, { line: at.line, column: 1 });
  const first = dataLineNumber(sheet, corners.firstLine, false);
  const last = dataLineNumber(sheet, corners.lastLine, true);
  if (first === undefined || last === undefined) {
    throw new TableError(`Invalid table range specifier \`${target}'`);
  }
  const width = corners.lastColumn - corners.firstColumn + 1;
  return Array.from({ length: Math.max(last - first + 1, 0) }).flatMap((_, row) =>
    Array.from(
      { length: width },
      (__, column) => `@${first + row}$${corners.firstColumn + column}`,
    ),
  );
};

/**
 * `org-table-formula-handle-first/last-rc`: `@<`, `@>>`, `$<` and `$>` as the
 * row or column number they stand for. A remote reference keeps its own.
 */
export const withFirstAndLast = (sheet: Sheet, formula: string): string => {
  const marker = /([@$])(<+|>+)|(remote\([^)]+\))/g;
  const step = ({ text, from }: { text: string; from: number }) => {
    marker.lastIndex = from;
    const match = marker.exec(text);
    if (match === null) return undefined;
    if (match[3] !== undefined) return { text, from: match.index + match[0].length };
    const most = match[1] === "@" ? sheet.dataLines.length : sheet.columns;
    const count = match[2].length;
    const number = match[2][0] === "<" ? count : most - count + 1;
    if (number < 1 || number > most) {
      throw new TableError(
        `Reference "${match[0]}" in expression "${text}" points outside table`,
      );
    }
    return {
      text: `${text.slice(0, match.index)}${match[1]}${number}${text.slice(match.index + match[0].length)}`,
      from: match.index,
    };
  };
  return iterate({ text: formula, from: 0 }, step).text;
};

/** The row with `value` in `column`, grown with empty fields to reach it. */
const withField = (row: string[], column: number, value: string): string[] =>
  Array.from({ length: Math.max(row.length, column) }, (_, index) =>
    index === column - 1 ? value : (row[index] ?? ""),
  );

export const setField = (
  sheet: Sheet,
  { line, column }: FieldPosition,
  value: string,
): Sheet => ({
  ...sheet,
  rows: sheet.rows.map((row, index) =>
    index === line && row !== undefined ? withField(row, column, value) : row,
  ),
  // Org closes the last field of a line when it writes that field.
  open: sheet.open.map(
    (open, index) => open && !(index === line && column >= (sheet.rows[line] ?? []).length),
  ),
});
