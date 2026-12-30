import { Info, exportData } from "./data";
import { ExportNode } from "./tree";

/** A cell's contents when they are plain text or empty, else null. */
const cellText = (cell: ExportNode | undefined): string | null => {
  if (cell === undefined || cell.children.length === 0) return "";
  return cell.children.length === 1 && cell.children[0].type === "plain-text"
    ? cell.children[0].value
    : null;
};

const isRule = (row: ExportNode): boolean => row.rowType === "rule";

const SPECIAL_MARKS = ["/", "#", "!", "$", "*", "_", "^"];

/** `org-export-table-has-special-column-p`. */
export const hasSpecialColumn = (table: ExportNode): boolean => {
  const marks = table.children
    .filter((row) => !isRule(row))
    .map((row) => cellText(row.children[0]));
  return (
    marks.every((mark) => mark === "" || (mark !== null && SPECIAL_MARKS.includes(mark))) &&
    marks.some((mark) => mark !== "")
  );
};

const WIDTH_COOKIE = /^<([lrc])?([0-9]+)?>$/;

/** `org-export-table-row-is-special-p`. */
export const isSpecialRow = (row: ExportNode): boolean => {
  if (isRule(row) || row.parent === null) return false;
  const first = cellText(row.children[0]);
  if (first === "/") return true;
  if (
    first !== null &&
    ["^", "_", "$", "!"].includes(first) &&
    hasSpecialColumn(row.parent)
  ) {
    return true;
  }
  const texts = row.children.map(cellText);
  return (
    texts.every((text) => text === "" || (text !== null && WIDTH_COOKIE.test(text))) &&
    texts.some((text) => text !== "")
  );
};

const exportedRows = (table: ExportNode, info: Info): ExportNode[] =>
  table.children.filter((row) => !info.ignored.has(row));

/** The row group of each exported data row, counted from 1. */
const rowGroups = (table: ExportNode, info: Info): Map<ExportNode, number> =>
  exportedRows(table, info).reduce(
    (state, row) => {
      if (isRule(row)) return { ...state, inGroup: false };
      const group = state.inGroup ? state.group : state.group + 1;
      state.groups.set(row, group);
      return { groups: state.groups, group, inGroup: true };
    },
    { groups: new Map<ExportNode, number>(), group: 0, inGroup: false },
  ).groups;

/** `org-export-table-row-group`. */
export const rowGroup = (row: ExportNode, info: Info): number | null =>
  row.parent === null ? null : (rowGroups(row.parent, info).get(row) ?? null);

/**
 * `org-export-table-has-header-p`: true when a rule after the first data rows
 * is followed by at least one more row.
 */
export const hasHeader = (table: ExportNode, info: Info): boolean => {
  const rows = exportedRows(table, info);
  const firstData = rows.findIndex((row) => !isRule(row));
  if (firstData === -1) return false;
  const rule = rows.findIndex((row, index) => index > firstData && isRule(row));
  return rule !== -1 && rule < rows.length - 1;
};

const NUMBER =
  /^(?:[<>]?[-+^.0-9]*[0-9][-+^.0-9eEdDx()%:]*|[<>]?[-+]?0[xX][0-9a-fA-F.]+|[<>]?[-+]?[0-9]+#[0-9a-zA-Z.]+|nan|[-+u]?inf)$/;

export type Alignment = "left" | "right" | "center";

const COOKIE_ALIGNMENT: Record<string, Alignment> = {
  l: "left",
  r: "right",
  c: "center",
};

interface Tally {
  cookie: string | null;
  numbers: number;
  total: number;
  previousNumber: boolean;
}

const columnAlignment = (table: ExportNode, column: number, info: Info): Alignment => {
  const tally = table.children.reduce<Tally>(
    (state, row) => {
      if (isSpecialRow(row)) {
        const align = WIDTH_COOKIE.exec(cellText(row.children[column]) ?? "")?.[1];
        return align ? { ...state, cookie: align } : state;
      }
      if (isRule(row) || state.cookie !== null) return state;
      const value = exportData(row.children[column]?.children ?? [], info);
      const isNumber = NUMBER.test(value) || (value === "" && state.previousNumber);
      return {
        ...state,
        total: state.total + 1,
        numbers: state.numbers + (isNumber ? 1 : 0),
        previousNumber: isNumber,
      };
    },
    { cookie: null, numbers: 0, total: 0, previousNumber: false },
  );
  if (tally.cookie !== null) return COOKIE_ALIGNMENT[tally.cookie];
  return tally.total > 0 && tally.numbers / tally.total >= 0.5 ? "right" : "left";
};

const alignments = new WeakMap<ExportNode, Map<number, Alignment>>();

/** `org-export-table-cell-alignment`. */
export const cellAlignment = (cell: ExportNode, info: Info): Alignment => {
  const row = cell.parent as ExportNode;
  const table = row.parent as ExportNode;
  const column = row.children.indexOf(cell);
  const known = alignments.get(table) ?? new Map<number, Alignment>();
  alignments.set(table, known);
  const alignment = known.get(column) ?? columnAlignment(table, column, info);
  known.set(column, alignment);
  return alignment;
};

/** `org-export-table-cell-width`: the width the last cookie of the column asks for. */
export const cellWidthCookie = (cell: ExportNode): number | null => {
  const row = cell.parent as ExportNode;
  const table = row.parent as ExportNode;
  const column = row.children.indexOf(cell);
  return table.children
    .filter(isSpecialRow)
    .map((special) => WIDTH_COOKIE.exec(cellText(special.children[column]) ?? "")?.[2])
    .reduce<number | null>(
      (width, digits) => (digits === undefined ? width : Number(digits)),
      null,
    );
};

export type Border = "top" | "above" | "bottom" | "below" | "left" | "right";

/**
 * The border on one side of a row: `far` when only rules and special rows
 * separate it from the edge of the table, `near` when a rule separates it
 * from the next data row.
 */
const rowBorders = (rows: ExportNode[], near: Border, far: Border): Border[] => {
  const next = rows.findIndex((row) => !isRule(row) && !isSpecialRow(row));
  const ruled = rows.slice(0, next === -1 ? rows.length : next).some(isRule);
  if (next !== -1) return ruled ? [near] : [];
  return ruled ? [far, near] : [far];
};

const columnBorders = (table: ExportNode, column: number): Border[] => {
  const groups = [...table.children]
    .reverse()
    .find((row) => !isRule(row) && cellText(row.children[0]) === "/")
    ?.children.map(cellText);
  if (groups === undefined) return [];
  const opens = (mark: string | null | undefined): boolean => mark === "<" || mark === "<>";
  const closes = (mark: string | null | undefined): boolean => mark === ">" || mark === "<>";
  return [
    ...((column > 0 && closes(groups[column - 1])) || opens(groups[column])
      ? (["left"] as Border[])
      : []),
    ...((column + 1 < groups.length && opens(groups[column + 1])) || closes(groups[column])
      ? (["right"] as Border[])
      : []),
  ];
};

/** `org-export-table-cell-borders`. */
export const cellBorders = (cell: ExportNode): Border[] => {
  const row = cell.parent as ExportNode;
  const table = row.parent as ExportNode;
  const index = table.children.indexOf(row);
  return [
    ...rowBorders(table.children.slice(0, index).reverse(), "above", "top"),
    ...rowBorders(table.children.slice(index + 1), "below", "bottom"),
    ...columnBorders(table, row.children.indexOf(cell)),
  ];
};

export const startsColumnGroup = (cell: ExportNode, info: Info): boolean => {
  const row = cell.parent as ExportNode;
  return (
    row.children.find((other) => !info.ignored.has(other)) === cell ||
    cellBorders(cell).includes("left")
  );
};

export const endsColumnGroup = (cell: ExportNode): boolean => {
  const row = cell.parent as ExportNode;
  return (
    row.children[row.children.length - 1] === cell ||
    cellBorders(cell).includes("right")
  );
};

const rowEdge = (row: ExportNode, near: Border, far: Border): boolean => {
  if (isRule(row) || isSpecialRow(row) || row.children.length === 0) return false;
  const borders = cellBorders(row.children[0]);
  return borders.includes(near) || borders.includes(far);
};

export const startsRowGroup = (row: ExportNode): boolean => rowEdge(row, "above", "top");

export const endsRowGroup = (row: ExportNode): boolean => rowEdge(row, "below", "bottom");

/** `org-html-table-first-row-data-cells`: without a special first column. */
export const firstRowCells = (table: ExportNode, info: Info): ExportNode[] => {
  const cells = exportedRows(table, info).find((row) => !isRule(row))?.children ?? [];
  return hasSpecialColumn(table) ? cells.slice(1) : cells;
};
