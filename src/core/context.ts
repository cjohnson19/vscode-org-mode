import { CommandContext } from "./edit";
import { BLOCK_TYPES, ElementType, OrgData, OrgElement } from "./element-types";
import { elementPathAt } from "./entry";
import { foldingRanges } from "./folding";
import { matchAll } from "./iterate";
import { onItemBullet } from "./list-commands";
import { BRACKET_LINK, ITEM_PREFIX, TABLE, TBLFM } from "./patterns";
import { lineAt } from "./source";
import { timestampAround } from "./timestamp";

/**
 * What the cursor is on, for keys whose meaning depends on it. These are the
 * contexts Org's own dispatchers test for (`org-at-heading-p`, `org-at-table-p`,
 * `org-at-item-p`, `org-at-timestamp-p` and so on).
 */
export type CursorFlag =
  | "heading"
  | "table"
  | "tableFormula"
  | "item"
  | "itemLine"
  | "itemBullet"
  | "checkbox"
  | "timestamp"
  | "block"
  | "srcBlock"
  | "srcBody"
  | "drawer"
  | "property"
  | "planning"
  | "clock"
  | "keyword"
  | "link"
  | "footnote"
  | "foldable";

/** `heading` becomes the context key `org.atHeading`, for keybinding when-clauses. */
export const contextKey = (flag: CursorFlag): string =>
  `org.at${flag[0].toUpperCase()}${flag.slice(1)}`;

const FLAG_BY_TYPE: Partial<Record<ElementType, CursorFlag>> = {
  "property-drawer": "drawer",
  drawer: "drawer",
  "node-property": "property",
  planning: "planning",
  clock: "clock",
  keyword: "keyword",
  "footnote-definition": "footnote",
  "src-block": "srcBlock",
};

const foldStarts = new WeakMap<OrgData, Set<number>>();

/** Lines that start a fold, kept per parse because every cursor move asks. */
const foldStartLines = (ctx: CommandContext): Set<number> => {
  const known = foldStarts.get(ctx.tree);
  if (known) return known;
  const lines = new Set(foldingRanges(ctx.src, ctx.tree).map(({ start }) => start));
  foldStarts.set(ctx.tree, lines);
  return lines;
};

const innermost = (
  path: OrgElement[],
  test: (element: OrgElement) => boolean,
): OrgElement | undefined => [...path].reverse().find(test);

export function cursorFlags(ctx: CommandContext): CursorFlag[] {
  const { src, tree, cursor } = ctx;
  if (src.lines.length === 0) return [];
  const line = lineAt(src, cursor);
  const text = src.lines[line];
  const column = cursor - src.starts[line];
  const path = elementPathAt(src, tree, cursor);
  const onFirstLine = (element: OrgElement): boolean =>
    lineAt(src, element.postAffiliated) === line;
  const table = innermost(path, (element) => element.type === "table");
  const item = innermost(path, (element) => element.type === "item");
  const block = innermost(path, (element) => BLOCK_TYPES.has(element.type));
  const blank = /^[ \t]*$/.test(text);
  const flags: (CursorFlag | false | undefined | "")[] = [
    path.some((element) => element.type === "headline" && onFirstLine(element)) &&
      "heading",
    table && TABLE.test(text) && "table",
    table && TBLFM.test(text) && "tableFormula",
    item && !blank && "item",
    item && onFirstLine(item) && "itemLine",
    item && onFirstLine(item) && onItemBullet(ctx) && "itemBullet",
    item && onFirstLine(item) && ITEM_PREFIX.exec(text)?.[3] !== undefined && "checkbox",
    timestampAround(text, column) !== null && "timestamp",
    block && !blank && "block",
    ...(blank ? [] : path.map((element) => FLAG_BY_TYPE[element.type])),
    block?.type === "src-block" &&
      !onFirstLine(block) &&
      !/^[ \t]*#\+END_SRC/i.test(text) &&
      "srcBody",
    matchAll(BRACKET_LINK, text).some(
      (match) => match.index <= column && column <= match.index + match[0].length,
    ) && "link",
    /\[fn:[^\]]*\]/.test(text) && "footnote",
    foldStartLines(ctx).has(line) && "foldable",
  ];
  return [...new Set(flags.filter((flag): flag is CursorFlag => Boolean(flag)))];
}
