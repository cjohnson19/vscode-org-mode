import { Headline, OrgElement } from "../element-types";
import { Source, lineAt } from "../source";
import { AgendaItem, AgendaLine, AgendaView, ItemType } from "./types";

/** What tells an item apart across rebuilds of a view. */
export interface ItemKey {
  file: string;
  /** The entry's position among the headings of its file. */
  index: number;
  type: ItemType;
  day: number | null;
  line: number;
}

export const itemKey = (view: AgendaView, line: number): ItemKey | null => {
  const found = view.lines[line];
  return found?.item
    ? {
        file: found.item.file,
        index: found.item.entry.index,
        type: found.item.type,
        day: found.day ?? null,
        line,
      }
    : null;
};

const closest = (lines: number[], to: number): number | null =>
  lines.reduce<number | null>(
    (best, line) =>
      best === null || Math.abs(line - to) < Math.abs(best - to) ? line : best,
    null,
  );

/**
 * The line of the item `key` names in a rebuilt view: the same entry on the
 * same day, else the same kind of line for it, else any line for it, else
 * the line the cursor was on.
 */
export const lineOfItem = (view: AgendaView, key: ItemKey): number => {
  const candidates = view.lines
    .map((line, index) => ({ line, index }))
    .filter(
      ({ line }) =>
        line.item?.file === key.file && line.item.entry.index === key.index,
    );
  const sameType = candidates.filter(({ line }) => line.item?.type === key.type);
  const pick = (found: { line: AgendaLine; index: number }[]): number | null =>
    closest(
      found.map(({ index }) => index),
      key.line,
    );
  return (
    pick(sameType.filter(({ line }) => (line.day ?? null) === key.day)) ??
    pick(sameType) ??
    pick(candidates) ??
    Math.max(Math.min(key.line, view.lines.length - 1), 0)
  );
};

/** The line that opens `day` in a day-by-day view, or -1. */
export const dateLine = (view: AgendaView, day: number): number =>
  view.lines.findIndex((line) => line.kind === "date" && line.day === day);

/** The next line with an item after `line`, or before it going backward; -1 when there is none. */
export const nextItemLine = (
  view: AgendaView,
  line: number,
  direction: 1 | -1,
): number => {
  const items = view.lines
    .map((found, index) => (found.item ? index : -1))
    .filter((index) => index !== -1);
  return direction === 1
    ? (items.find((index) => index > line) ?? -1)
    : ([...items].reverse().find((index) => index < line) ?? -1);
};

/** The first and last day a day-by-day view shows. */
export const viewDays = (view: AgendaView): { first: number; last: number } | null => {
  const days = view.lines.flatMap((line) =>
    line.kind === "date" && line.day !== undefined ? [line.day] : [],
  );
  return days.length === 0
    ? null
    : { first: days[0], last: days[days.length - 1] };
};

const headlinesIn = (element: OrgElement): Headline[] =>
  element.children.flatMap((child) =>
    child.type === "headline" ? [child, ...headlinesIn(child)] : [],
  );

/**
 * The heading behind `item` in a newer parse of its file: the one at the same
 * place among the file's headings, as long as its line still reads the same.
 * Null means the file changed too much for the item to be trusted.
 */
export const headlineOfItem = (
  src: Source,
  tree: OrgElement,
  item: AgendaItem,
): Headline | null => {
  const headline = headlinesIn(tree)[item.entry.index];
  const line = headline ? src.lines[lineAt(src, headline.begin)] : undefined;
  return headline && line?.replace(/^\*+[ \t]+/, "") === item.entry.head
    ? headline
    : null;
};
