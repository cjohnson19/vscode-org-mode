import { isUtf8 } from "./ascii-text";
import { stringWidth } from "./chars";
import { removeIndentation } from "./code";
import { Info, Transcoder, exportData } from "./data";
import { justifyLines } from "./fill";
import { isOn } from "./options";
import { Border, cellAlignment, cellBorders, cellWidthCookie } from "./tables";
import { ExportNode } from "./tree";

const widths = new WeakMap<ExportNode, Map<number, number>>();

const contentsWidth = (table: ExportNode, column: number, info: Info): number =>
  Math.max(
    0,
    ...table.children
      .filter((row) => !info.ignored.has(row))
      .map((row) => stringWidth(exportData(row.children[column]?.children ?? [], info))),
  );

/** `org-ascii--table-cell-width`: the width of the column `cell` is in. */
const cellWidth = (cell: ExportNode, info: Info): number => {
  const row = cell.parent as ExportNode;
  const table = row.parent as ExportNode;
  const column = row.children.indexOf(cell);
  const known = widths.get(table) ?? new Map<number, number>();
  widths.set(table, known);
  const cached = known.get(column);
  if (cached !== undefined) return cached;
  const cookie = cellWidthCookie(cell);
  const widen = isOn(info.options.asciiTableWidenColumns);
  const width =
    cookie === null
      ? contentsWidth(table, column, info)
      : widen
        ? Math.max(cookie, contentsWidth(table, column, info))
        : cookie;
  known.set(column, width);
  return width;
};

/** `org-ascii-table-cell`. */
export const tableCell: Transcoder = (node, contents, info) => {
  const width = cellWidth(node, info);
  const fits =
    isOn(info.options.asciiTableWidenColumns) || stringWidth(contents ?? "") <= width;
  const text = fits
    ? contents
    : `${Array.from(contents ?? "")
        .slice(0, Math.max(0, width - 2))
        .join("")}=>`;
  const data = text === null ? "" : justifyLines(text, width, cellAlignment(node, info));
  const padding = " ".repeat(Math.max(0, width - stringWidth(data)));
  const border = cellBorders(node).includes("right") ? (isUtf8(info) ? "│" : "|") : "";
  return ` ${data}${padding} ${border}`;
};

type Rule = [left: string, line: string, cross: string, right: string];

const RULES: Record<"top" | "middle" | "bottom", { utf8: Rule; ascii: Rule }> = {
  top: { utf8: ["┍", "━", "┯", "┑"], ascii: ["+", "-", "+", "+"] },
  middle: { utf8: ["├", "─", "┼", "┤"], ascii: ["+", "-", "+", "+"] },
  bottom: { utf8: ["┕", "━", "┷", "┙"], ascii: ["+", "-", "+", "+"] },
};

/** `org-ascii-table-row`: the cells of a row, with the rules it has above and below. */
export const tableRow: Transcoder = (node, contents, info) => {
  if (node.rowType !== "standard") return null;
  const cells = node.children.filter((cell) => !info.ignored.has(cell));
  const utf8 = isUtf8(info);
  const borders: Border[] = cells.length > 0 ? cellBorders(cells[0]) : [];
  const rule = (kind: keyof typeof RULES): string => {
    const [left, line, cross, right] = RULES[kind][utf8 ? "utf8" : "ascii"];
    const parts = cells.map((cell, index) => {
      const sides = cellBorders(cell);
      const end = !sides.includes("right")
        ? ""
        : node.children[node.children.length - 1] === cell
          ? right
          : cross;
      return [
        index === 0 && sides.includes("left") ? left : "",
        line.repeat(cellWidth(cell, info) + 2),
        end,
      ].join("");
    });
    return `${parts.join("")}\n`;
  };
  const above =
    borders.includes("top") && (utf8 || borders.includes("above"))
      ? rule("top")
      : borders.includes("above")
        ? rule("middle")
        : "";
  const below =
    borders.includes("bottom") && (utf8 || borders.includes("below")) ? rule("bottom") : "";
  const edge = borders.includes("left") ? (utf8 ? "│" : "|") : "";
  return `${above}${edge}${contents ?? ""}\n${below}`;
};

/** The body of `org-ascii-table`; the caption goes around it. */
export const tableBody = (node: ExportNode, contents: string | null): string =>
  node.key === "org" ? (contents ?? "") : removeIndentation(node.value);
