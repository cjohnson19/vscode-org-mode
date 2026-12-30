import { CommandContext, EditResult, minimalChange } from "./edit";
import { findLastIndexBefore } from "./iterate";
import { hasSelection } from "./selection";
import { SortOptions } from "./sort";
import { SortRecord, SortValue, leadingNumber, sortRecords, stampMinutes } from "./sort-records";
import { lineAt, lineEnd } from "./source";
import { notice } from "./structure";
import { displayWidth, isRule, offsetAtColumn, parseRow } from "./table";
import { DATA_LINE, columnNumber, tableAt } from "./table-state";
import { visibleText } from "./visible-text";

/** The keys `org-table-sort-lines` asks for. A capital letter there is `reverse` here. */
export type TableSortKey = "a" | "n" | "t";

const UNIT_MINUTES: Record<string, number> = {
  min: 1,
  h: 60,
  d: 1440,
  w: 10080,
  m: 43200,
  y: 525960,
};

const UNIT = /(\d+(?:\.\d*)?)[ \t]*(min|[dhwmy])/g;
const DURATION = /^((?:[ \t]*\d+(?:\.\d*)?[ \t]*(?:min|[dhwmy]))*)[ \t]*(\d+(?::\d\d){1,2})?[ \t]*$/;

const clockMinutes = (clock: string): number => {
  const [hours, minutes, seconds = 0] = clock.split(":").map(Number);
  return hours * 60 + minutes + seconds / 60;
};

/** `org-duration-to-minutes`: `1:30`, `2h 30min` or both together, null for other text. */
export const durationMinutes = (text: string): number | null => {
  const match = DURATION.exec(text);
  if (match === null || (match[1] === "" && match[2] === undefined)) return null;
  const units = [...match[1].matchAll(UNIT)].map(
    ([, count, unit]) => Number(count) * UNIT_MINUTES[unit],
  );
  return units.reduce((sum, minutes) => sum + minutes, match[2] ? clockMinutes(match[2]) : 0);
};

const TIMESTAMP = /[<[]\d{4}-\d{2}-\d{2}[^\r\n>\]]*[>\]]/;
const CLOCK_TIME = /\b\d+:\d\d\b/;

const timeValue = (field: string): number => {
  const stamp = TIMESTAMP.exec(field);
  const clock = CLOCK_TIME.exec(field);
  return (
    (stamp && stampMinutes(stamp[0])) ??
    durationMinutes(field) ??
    (clock ? clockMinutes(clock[0]) : 0)
  );
};

const fieldValue = (
  ctx: CommandContext,
  field: string,
  { key, withCase }: SortOptions<TableSortKey>,
): SortValue => {
  const shown = (): string => visibleText(field, { linkAbbreviations: ctx.settings.links });
  const values: Record<TableSortKey, () => SortValue> = {
    a: () => (withCase ? shown() : shown().toLowerCase()),
    n: () => leadingNumber(field),
    t: () => timeValue(field),
  };
  return values[key]();
};

/**
 * `org-table-sort-lines`: sorts the rows between the rules around the cursor
 * by the column it is in, or the rows of the selection by the column that
 * starts in. The cursor stays at its line and column. Not in a table this
 * does not apply.
 */
export const sortTable = (
  ctx: CommandContext,
  options: SortOptions<TableSortKey>,
): EditResult | undefined => {
  const { src, selection } = ctx;
  const selected = hasSelection(ctx);
  const cursor = selected ? selection.start : ctx.cursor;
  const table = tableAt({ ...ctx, cursor });
  if (table === undefined) return undefined;
  const { block, state } = table;
  const { lines, point } = state;
  const line = lines[point.line];
  const before = line.slice(0, point.column);
  const bar = /^[ \t]*$/.test(before) ? line.indexOf("|") + 1 : point.column;
  if (isRule(line) || !line.includes("|", bar)) return notice("Not in table data field");

  const column = columnNumber(line, bar);
  const nextRule = lines.findIndex((text, index) => index > point.line && isRule(text));
  const firstRow = selected ? point.line : findLastIndexBefore(lines, point.line, 0, isRule) + 1;
  const lastRow = selected
    ? Math.min(lineAt(src, selection.end) - block.first, lines.length - 1)
    : (nextRule === -1 ? lines.length : nextRule) - 1;
  const start = src.starts[block.first + firstRow];
  const text = src.text.slice(start, lineEnd(src, block.first + lastRow));
  const records = lines.flatMap((row, index): SortRecord[] => {
    if (index < firstRow || index > lastRow || !DATA_LINE.test(row)) return [];
    const begin = src.starts[block.first + index] - start;
    const fields = parseRow(row);
    const field = fields === "hline" ? "" : (fields[column - 1] ?? "");
    return [{ start: begin, end: begin + row.length, value: fieldValue(ctx, field, options) }];
  });
  const sorted = sortRecords(text, records, options.reverse);
  const above = sorted.split("\n").slice(0, point.line - firstRow);
  const landed = sorted.split("\n")[point.line - firstRow].replace(/\r$/, "");
  return {
    changes: sorted === text ? [] : [minimalChange(start, text, sorted)],
    cursor:
      start +
      above.reduce((length, row) => length + row.length + 1, 0) +
      offsetAtColumn(landed, displayWidth(before)),
  };
};
