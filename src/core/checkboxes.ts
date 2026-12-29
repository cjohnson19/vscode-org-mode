import { CommandContext, EditResult, TextChange, applyChanges } from "./edit";
import { Headline, Item, PlainList } from "./element-types";
import { headingLineOf } from "./entry";
import { entryAtCursor, hasSelection } from "./selection";
import { lineAt } from "./source";
import {
  afterChanges,
  checkboxCountChanges,
  isItem,
  lineChanges,
  listItems,
  rootLists,
  subItems,
} from "./statistics";
import { flattenElements } from "./traverse";

/**
 * How `org-toggle-checkbox` is called: plainly, with one prefix argument to
 * add or remove the boxes themselves, or with two to set them to `[-]`.
 */
export type CheckboxMode = "toggle" | "presence" | "partial";

const BOXES: Record<NonNullable<Item["checkbox"]>, string> = {
  on: "[X]",
  off: "[ ]",
  trans: "[-]",
};

const boxOf = (item: Item): string | null =>
  item.checkbox === null ? null : BOXES[item.checkbox];

interface Bounds {
  /** Offsets of the first and the last line start an item may have to count. */
  from: number;
  to: number;
  problem?: string;
}

const itemOnLine = (ctx: CommandContext, line: number): Item | undefined =>
  flattenElements(ctx.tree)
    .filter(isItem)
    .find((item) => lineAt(ctx.src, item.begin) === line);

const ownItems = (entry: Headline): Item[] => {
  const section = entry.children[0];
  return section?.type === "section" ? flattenElements(section).filter(isItem) : [];
};

/** The stretch of the document whose items a toggle applies to; undefined when there is none at the cursor. */
const boundsOf = (ctx: CommandContext): Bounds | undefined => {
  if (hasSelection(ctx)) {
    const { start, end } = ctx.selection;
    const first = flattenElements(ctx.tree)
      .filter(isItem)
      .find((item) => start <= item.begin && item.begin < end);
    return first
      ? { from: first.begin, to: end }
      : { from: start, to: end, problem: "No item in region" };
  }
  const line = lineAt(ctx.src, ctx.cursor);
  const entry = entryAtCursor(ctx);
  if (entry !== null && headingLineOf(ctx.src, entry) === line) {
    const items = ownItems(entry);
    return items.length > 0
      ? { from: items[0].begin, to: items[items.length - 1].begin }
      : { from: entry.begin, to: entry.begin, problem: "No item in subtree" };
  }
  const item = itemOnLine(ctx, line);
  return item ? { from: item.begin, to: item.begin } : undefined;
};

/** The box a parent item shows for the boxes of its sub-items. */
const parentBox = (boxes: (string | null)[], own: string | null): string | null => {
  if (boxes.includes("[ ]") && boxes.includes("[X]")) return "[-]";
  return ["[-]", "[X]", "[ ]"].find((box) => boxes.includes(box)) ?? own;
};

const deepestFirst = (items: Item[]): Item[] =>
  items.flatMap((item) => [...deepestFirst(subItems(item)), item]);

/**
 * The boxes of a list once those in bounds are set to `box`: an item
 * without a box only gets one when `force` is set, and every parent that has
 * a box then follows its sub-items, as `org-list-struct-fix-box` has it.
 */
const toggledBoxes = (
  list: PlainList,
  inBounds: (item: Item) => boolean,
  box: string | null,
  force: boolean,
): Map<Item, string | null> => {
  const set = new Map(
    listItems(list).map((item): [Item, string | null] => {
      const own = boxOf(item);
      return [item, inBounds(item) && (own !== null || force) ? box : own];
    }),
  );
  return deepestFirst(list.children.filter(isItem))
    .filter((item) => subItems(item).length > 0 && set.get(item) !== null)
    .reduce(
      (boxes, parent) =>
        new Map(boxes).set(
          parent,
          parentBox(
            subItems(parent).map((sub) => boxes.get(sub) ?? null),
            boxes.get(parent) ?? null,
          ),
        ),
      set,
    );
};

const ITEM_START =
  /^([ \t]*(?:[-+*]|(?:[0-9]+|[A-Za-z])[.)])(?:[ \t]+|$))(\[@(?:start:)?(?:[0-9]+|[A-Za-z])\])?/;

/** The edit that gives an item's first line the box `to`, the way org-list rewrites it. */
const boxChange = (
  ctx: CommandContext,
  item: Item,
  to: string | null,
): TextChange => {
  const line = lineAt(ctx.src, item.begin);
  const text = ctx.src.lines[line];
  const start = ctx.src.starts[line];
  const box = /^(.*?)([ \t]*)(\[[ X-]\])/.exec(text);
  if (boxOf(item) !== null && box) {
    const at = start + box[1].length;
    return to === null
      ? { start: at, end: at + box[2].length + 3, text: "" }
      : { start: at + box[2].length, end: at + box[2].length + 3, text: to };
  }
  const [prefix, bullet, counter] = ITEM_START.exec(text) ?? ["", "", undefined];
  const at = start + (counter ? prefix.length : bullet.length);
  return { start: at, end: at, text: counter ? `${to}` : `${to} ` };
};

/**
 * `org-toggle-checkbox`: on an item's first line toggles its box, on a
 * heading every box in the entry, and with a selection every box in it, all
 * to the opposite of the first one. Parent boxes and `[n/m]` cookies follow.
 * Undefined when the cursor is on neither and nothing is selected.
 */
export const toggleCheckbox = (
  ctx: CommandContext,
  mode: CheckboxMode = "toggle",
): EditResult | undefined => {
  const bounds = boundsOf(ctx);
  if (bounds === undefined) return undefined;
  if (bounds.problem) return { changes: [], message: bounds.problem };
  const inBounds = (item: Item): boolean =>
    bounds.from <= item.begin && item.begin <= bounds.to;
  const lists = rootLists(ctx.tree).filter((list) => listItems(list).some(inBounds));
  const first = lists.flatMap(listItems).find(inBounds);
  const reference = first ? boxOf(first) : null;
  const box =
    mode === "partial"
      ? "[-]"
      : mode === "presence"
        ? reference === null
          ? "[ ]"
          : null
        : reference === "[X]"
          ? "[ ]"
          : "[X]";
  const toggles = lists.flatMap((list) =>
    [...toggledBoxes(list, inBounds, box, mode === "presence").entries()]
      .filter(([item, to]) => to !== boxOf(item))
      .map(([item, to]) => boxChange(ctx, item, to)),
  );
  if (toggles.length === 0 && bounds.from === bounds.to && reference !== null) {
    return {
      changes: [],
      message: `Cannot toggle this checkbox: ${
        reference === "[X]" ? "all subitems checked" : "unchecked subitems"
      }`,
    };
  }
  const toggled = afterChanges(ctx, toggles);
  return {
    changes: lineChanges(
      ctx,
      applyChanges(toggled.src.text, checkboxCountChanges(toggled)),
    ),
  };
};

/**
 * C-c C-c on an item: toggles its box. Undefined when the cursor is not on
 * the first line of an item that has a box.
 */
export const toggleCheckboxAtItem = (
  ctx: CommandContext,
): EditResult | undefined => {
  if (hasSelection(ctx)) return undefined;
  const item = itemOnLine(ctx, lineAt(ctx.src, ctx.cursor));
  return item && item.checkbox !== null ? toggleCheckbox(ctx) : undefined;
};
