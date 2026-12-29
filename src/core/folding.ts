import { firstLine, lastLine, lastTextLine } from "./element-lines";
import {
  BLOCK_TYPES,
  ElementType,
  OrgData,
  OrgElement,
} from "./element-types";
import { HEADLINE } from "./patterns";
import { Source } from "./source";
import { flattenElements } from "./traverse";

/** Lines `start + 1` through `end` hide behind line `start` when it folds. */
export interface FoldRange {
  start: number;
  end: number;
}

// What TAB folds in Org besides subtrees: drawers and blocks through
// `org-fold--hide-wrapper-toggle`, list items through
// `org-cycle-internal-local`. Each hides up to its last line that is not blank.
// For items Org measures that with org-list.el, which reads some malformed
// lists (an unclosed drawer or block beside an item, a space before a tab in
// the indentation) differently from org-element.el. Ranges here follow
// org-element.el, like everything else built on the parse.
const FOLDS_TO_LAST_TEXT_LINE: ReadonlySet<ElementType> = new Set<ElementType>([
  ...BLOCK_TYPES,
  "drawer",
  "property-drawer",
  "item",
]);

/**
 * `org-cycle-separator-lines`: with this many blank lines between a subtree
 * and the next heading, folding the subtree leaves one of them visible.
 */
const SEPARATOR_LINES = 2;

const subtreeEnd = (src: Source, headline: OrgElement): number => {
  const last = lastLine(src, headline);
  const lastText = lastTextLine(src, headline);
  if (headline.end === src.text.length) {
    // Org never hides the blank lines that end a file after its last heading,
    // whichever of that heading's ancestors is folded.
    return HEADLINE.test(src.lines[lastText]) ? lastText : last;
  }
  return last - lastText >= SEPARATOR_LINES ? last - 1 : last;
};

const foldRange = (src: Source, element: OrgElement): FoldRange[] => {
  const start = firstLine(src, element);
  if (element.type === "headline") {
    // Org does not fold a heading that has only blank lines under it.
    return element.contentsBegin === null
      ? []
      : [{ start, end: subtreeEnd(src, element) }];
  }
  return FOLDS_TO_LAST_TEXT_LINE.has(element.type)
    ? [{ start, end: lastTextLine(src, element) }]
    : [];
};

/** A fold range with the element it folds. */
export interface ElementFold extends FoldRange {
  element: OrgElement;
}

/**
 * What Org's visibility cycling can fold, outermost first: subtrees, drawers,
 * blocks and list items, wherever they run over more than one line.
 */
export const elementFolds = (src: Source, tree: OrgData): ElementFold[] =>
  flattenElements(tree)
    .flatMap((element) =>
      foldRange(src, element).map((range) => ({ ...range, element })),
    )
    .filter(({ start, end }) => start < end);

export const foldingRanges = (src: Source, tree: OrgData): FoldRange[] =>
  elementFolds(src, tree).map(({ start, end }) => ({ start, end }));
