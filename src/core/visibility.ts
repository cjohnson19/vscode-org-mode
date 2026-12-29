import { firstLine } from "./element-lines";
import { BLOCK_TYPES, Headline, OrgData, OrgElement } from "./element-types";
import { propertyValue } from "./entry";
import { elementFolds } from "./folding";
import { Source } from "./source";
import { flattenElements } from "./traverse";

const isHeadline = (element: OrgElement): element is Headline =>
  element.type === "headline";

const isDrawer = (element: OrgElement): boolean =>
  element.type === "drawer" || element.type === "property-drawer";

const childHeadlines = (element: OrgElement): Headline[] =>
  element.children.filter(isHeadline);

/** Lines of the folds inside `root` whose elements pass `test`. */
const foldLines = (
  src: Source,
  tree: OrgData,
  root: OrgElement,
  test: (element: OrgElement) => boolean,
): number[] =>
  elementFolds(src, tree)
    .filter(
      ({ element }) =>
        element !== root &&
        root.begin <= element.begin &&
        element.end <= root.end &&
        test(element),
    )
    .map(({ start }) => start);

export interface SubtreeCycle {
  /** Nothing under the heading to hide: Org's EMPTY ENTRY. */
  empty: boolean;
  /** Lines of the direct child headings that can fold. */
  children: number[];
  hasChildren: boolean;
  /** Drawers of the entry itself, which Org keeps closed while cycling. */
  entryDrawers: number[];
  /** Every drawer in the subtree. */
  drawers: number[];
}

/** What TAB works with on the heading at `line`; null when there is none. */
export const subtreeCycle = (
  src: Source,
  tree: OrgData,
  line: number,
): SubtreeCycle | null => {
  const headline = flattenElements(tree)
    .filter(isHeadline)
    .find((element) => firstLine(src, element) === line);
  if (headline === undefined) return null;
  const children = childHeadlines(headline);
  const section = headline.children.find((child) => child.type === "section");
  return {
    empty: headline.contentsBegin === null,
    children: foldLines(src, tree, headline, (element) =>
      children.includes(element as Headline),
    ),
    hasChildren: children.length > 0,
    entryDrawers: section ? foldLines(src, tree, section, isDrawer) : [],
    drawers: foldLines(src, tree, headline, isDrawer),
  };
};

export const drawerFolds = (src: Source, tree: OrgData): number[] =>
  foldLines(src, tree, tree, isDrawer);

export const blockFolds = (src: Source, tree: OrgData): number[] =>
  foldLines(src, tree, tree, (element) => BLOCK_TYPES.has(element.type));

/**
 * What to fold, with everything else open, to come as close to Org's CONTENTS
 * view as line folding allows: every heading stays visible, the entries
 * without subheadings close, and so do drawers, blocks and list items.
 * The body text of an entry that has subheadings cannot be hidden without
 * hiding those too, so it stays.
 */
export const contentsFolds = (src: Source, tree: OrgData): number[] =>
  foldLines(
    src,
    tree,
    tree,
    (element) => !isHeadline(element) || childHeadlines(element).length === 0,
  );

/** Folds that leave headings visible down to `level`, as `showNlevels` does. */
export const levelFolds = (
  src: Source,
  tree: OrgData,
  level: number,
): number[] =>
  foldLines(
    src,
    tree,
    tree,
    (element) => !isHeadline(element) || element.level >= level,
  );

export type StartupView =
  | "overview"
  | "content"
  | "showall"
  | "showeverything"
  | "show2levels"
  | "show3levels"
  | "show4levels"
  | "show5levels";

const VIEW_WORDS: Record<string, StartupView> = {
  overview: "overview",
  fold: "overview",
  content: "content",
  showall: "showall",
  nofold: "showall",
  showeverything: "showeverything",
  show2levels: "show2levels",
  show3levels: "show3levels",
  show4levels: "show4levels",
  show5levels: "show5levels",
};

export interface StartupVisibility {
  view: StartupView;
  hideBlocks: boolean;
  hideDrawers: boolean;
}

/** The initial view `#+STARTUP:` words ask for; the last word of a kind wins. */
export const startupVisibility = (
  words: string[],
  fallback: StartupView,
): StartupVisibility => {
  const lastOf = (candidates: string[]): string | undefined =>
    [...words].reverse().find((word) => candidates.includes(word));
  const view = lastOf(Object.keys(VIEW_WORDS));
  return {
    view: view ? VIEW_WORDS[view] : fallback,
    hideBlocks: lastOf(["hideblocks", "nohideblocks"]) === "hideblocks",
    hideDrawers: lastOf(["hidedrawers", "nohidedrawers"]) !== "nohidedrawers",
  };
};

export type EntryVisibility = "folded" | "children" | "content" | "all";

/** Entries with a VISIBILITY property, in document order. */
export const visibilityProperties = (
  src: Source,
  tree: OrgData,
): { line: number; visibility: EntryVisibility }[] =>
  flattenElements(tree)
    .filter(isHeadline)
    .flatMap((headline) => {
      const value = propertyValue(headline, "VISIBILITY")?.toLowerCase();
      return value === "folded" ||
        value === "children" ||
        value === "content" ||
        value === "all"
        ? [{ line: firstLine(src, headline), visibility: value as EntryVisibility }]
        : [];
    });
