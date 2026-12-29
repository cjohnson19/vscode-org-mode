import { CommandContext, EditResult } from "./edit";
import { isBlank } from "./source";
import { alignLines, displayWidth } from "./table";
import {
  align,
  editOf,
  eolOf,
  optionsOf,
  pointAt,
  stateOf,
  tableBlock,
} from "./table-state";

interface Size {
  columns: number;
  rows: number;
}

const sizeOf = (size: string): Size | undefined => {
  const match = /^ *([0-9]+) *x *([0-9]+) *$/i.exec(size);
  const columns = Number(match?.[1]);
  const rows = Number(match?.[2]);
  return columns >= 1 && rows >= 1 ? { columns, rows } : undefined;
};

/** Whether `size` reads as "Columns x Rows" with at least one of each. */
export const isTableSize = (size: string): boolean => sizeOf(size) !== undefined;

/** The rows of a new table, a rule under the first when there are more. */
const emptyTable = ({ columns, rows }: Size, indent: string): string[] => {
  const row = `${indent}|${"  |".repeat(columns)}`;
  return rows > 1
    ? [row, "|-", ...Array.from({ length: rows - 1 }, () => row)]
    : [row];
};

/**
 * `org-table-create`: an empty table of `size` ("Columns x Rows") at the
 * cursor. On a blank line it goes above that line, indented to the cursor,
 * and joins a table directly above it. After text, Org puts the rule in the
 * wrong place; here the table starts on the next line instead.
 */
export const createTable = (
  ctx: CommandContext,
  size?: string,
): EditResult | undefined => {
  const { src, cursor } = ctx;
  const requested = size ?? ctx.config.get("tableDefaultSize", "5x2");
  const parsed = sizeOf(requested);
  if (parsed === undefined) {
    return {
      changes: [],
      message: `Table size must be Columns x Rows, like 5x2: ${requested}`,
    };
  }
  const { line, column } = pointAt(src, cursor);
  const text = src.lines[line] ?? "";
  const before = text.slice(0, column);
  if (!isBlank(before)) {
    const eol = eolOf(src);
    const rest = text.slice(column);
    const restEnd = cursor + rest.length;
    const table = alignLines(
      emptyTable(parsed, /^[ \t]*/.exec(text)?.[0] ?? ""),
      optionsOf(ctx),
    ).join(eol);
    const endsLine = !isBlank(rest) || restEnd === src.text.length;
    return {
      changes: [
        {
          start: cursor,
          end: isBlank(rest) ? restEnd : cursor,
          text: eol + table + (endsLine ? eol : ""),
        },
      ],
      cursor: cursor + eol.length,
    };
  }
  // The table lines directly above join the new table, as they do in Org.
  const block = tableBlock(src, line, line - 1);
  const lines = [
    ...src.lines.slice(block.first, line),
    ...emptyTable(parsed, " ".repeat(displayWidth(before))),
  ];
  const state = stateOf(ctx, block, lines, { line: block.count, column: 0 });
  return editOf(src, block, align({ ...state, open: false, formulas: [] }));
};

/** How `convertRegionToTable` splits lines: `auto` decides as Org does. */
export type TableSeparator =
  | "auto"
  | "comma"
  | "tab"
  | { spaces: number }
  | { regexp: string };

/**
 * A CSV line as a table row. Org stops at the end of the region, so the last
 * row is left without its closing bar for the alignment to add.
 */
const csvRow = (line: string, isLast: boolean): string => {
  const scan = (at: number, out: string): string => {
    const rest = line.slice(at);
    if (rest === "" && isLast) return out;
    if (isBlank(rest)) return `${out} |`;
    const quoted = /^[ \t]*"([^"]*)"/.exec(rest);
    if (quoted) {
      const next = at + quoted[0].length;
      return scan(next, out + quoted[1] + (line[next] === '"' ? '"' : ""));
    }
    const plain = /^[^,]+/.exec(rest);
    if (plain) return scan(at + plain[0].length, out + plain[0]);
    const comma = /^[ \t]*,/.exec(rest);
    return comma ? scan(at + comma[0].length, `${out} | `) : out + rest;
  };
  return scan(0, "| ");
};

const splitRow = (line: string, separator: RegExp): string =>
  `| ${line.replace(/^ */, "").replace(separator, "| ")}`;

type ChosenSeparator = Exclude<TableSeparator, "auto">;

const separatorOf = (
  region: string[],
  separator: TableSeparator,
): ChosenSeparator => {
  if (separator !== "auto") return separator;
  if (!region.some((line) => /^[^\t]+$/.test(line))) return "tab";
  if (!region.some((line) => /^[^,]+$/.test(line))) return "comma";
  return { spaces: 1 };
};

const convertedRows = (
  region: string[],
  separator: ChosenSeparator,
): string[] => {
  if (separator === "comma") {
    return region.map((line, index) => csvRow(line, index === region.length - 1));
  }
  if (separator === "tab") {
    return region.map((line) => `| ${line.replace(/\t/g, "| ")}`);
  }
  const pattern =
    "spaces" in separator
      ? new RegExp(` *\\t *| {${Math.max(separator.spaces, 1)},}`, "g")
      : new RegExp(separator.regexp, "g");
  return region.map((line) => splitRow(line, pattern));
};

/**
 * `org-table-convert-region`: turns the selected lines into a table. Without
 * a separator, lines that all hold a tab split on tabs, lines that all hold
 * a comma are read as CSV, and anything else splits on spaces.
 */
export const convertRegionToTable = (
  ctx: CommandContext,
  separator: TableSeparator = "auto",
): EditResult | undefined => {
  const { src, selection } = ctx;
  if (selection.start === selection.end) return undefined;
  const first = pointAt(src, selection.start).line;
  const end = pointAt(src, selection.end);
  const selected = src.lines.slice(
    first,
    (end.column === 0 && end.line > first ? end.line - 1 : end.line) + 1,
  );
  const chosen = separatorOf(selected, separator);
  // Read as CSV, an empty last line is left as it is, under the table.
  const region =
    chosen === "comma" && selected[selected.length - 1] === ""
      ? selected.slice(0, -1)
      : selected;
  if (region.length === 0) return { changes: [] };
  const last = first + region.length - 1;
  const block = tableBlock(src, first, last);
  const lines = [
    ...src.lines.slice(block.first, first),
    ...convertedRows(region, chosen),
    ...src.lines.slice(last + 1, block.first + block.count),
  ];
  // Org leaves point after the first bar it adds, unless the line began with
  // spaces or was read as CSV, where point stays at the start of the line.
  const atLineStart =
    chosen === "comma" || (chosen !== "tab" && region[0].startsWith(" "));
  const state = stateOf(ctx, block, lines, {
    line: first - block.first,
    column: atLineStart ? 0 : 2,
  });
  return editOf(src, block, align({ ...state, formulas: [] }));
};
