import { Info, mapNodes } from "./data";
import { isOn } from "./options";
import { ExportNode, ancestors } from "./tree";

const isWholeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

export const relativeLevel = (headline: ExportNode, info: Info): number =>
  headline.level + info.headlineOffset;

/** `org-export-low-level-p`: too deep to be a heading, exported as a list item. */
export const isLowLevel = (headline: ExportNode, info: Info): boolean => {
  const limit = info.options.headlineLevels;
  return isWholeNumber(limit) && relativeLevel(headline, info) > limit;
};

const enclosingHeadlines = (node: ExportNode): ExportNode[] =>
  [node, ...ancestors(node)].filter((ancestor) => ancestor.type === "headline");

/** `org-export-get-node-property` with inheritance from the headlines above. */
export const inheritedProperty = (node: ExportNode, key: string): string | null =>
  enclosingHeadlines(node).find((headline) => key in headline.properties)
    ?.properties[key] ?? null;

/** `org-export-numbered-headline-p`. */
export const isNumbered = (headline: ExportNode, info: Info): boolean => {
  const unnumbered = inheritedProperty(headline, "UNNUMBERED");
  if (unnumbered !== null && unnumbered !== "nil") return false;
  const setting = info.options.sectionNumbers;
  return isWholeNumber(setting)
    ? relativeLevel(headline, info) <= setting
    : isOn(setting);
};

export const headlineNumber = (headline: ExportNode, info: Info): number[] | null =>
  isNumbered(headline, info) ? (info.numbering.get(headline) ?? null) : null;

/** `org-export--get-min-level`, as the offset that makes it level 1. */
export const headlineOffset = (tree: ExportNode, info: Info): number => {
  const levels = tree.children
    .filter(
      (node) =>
        node.type === "headline" && !node.footnoteSection && !info.ignored.has(node),
    )
    .map((headline) => headline.level);
  return 1 - (levels.length > 0 ? Math.min(...levels) : 1);
};

/** `org-export--collect-headline-numbering`. */
export const collectNumbering = (
  tree: ExportNode,
  info: Info,
): Map<ExportNode, number[]> =>
  mapNodes(tree, info)
    .filter(
      (node) =>
        node.type === "headline" && !node.footnoteSection && isNumbered(node, info),
    )
    .reduce(
      (state, headline) => {
        const depth = relativeLevel(headline, info) - 1;
        const above = Array.from({ length: depth }, (_, index) => state.counters[index] ?? 0);
        const counters = [...above, (state.counters[depth] ?? 0) + 1];
        state.numbers.set(headline, counters);
        return { numbers: state.numbers, counters };
      },
      { numbers: new Map<ExportNode, number[]>(), counters: [] as number[] },
    ).numbers;

/** `org-export-collect-headlines`: the headlines a table of contents lists. */
export const collectHeadlines = (
  info: Info,
  depth: number | null,
  scope: ExportNode | null = null,
): ExportNode[] => {
  const root =
    scope === null
      ? info.tree
      : (enclosingHeadlines(scope)[0] ?? info.tree);
  const limit = isWholeNumber(info.options.headlineLevels)
    ? info.options.headlineLevels
    : Infinity;
  const deepest =
    depth === null
      ? limit
      : Math.min(root.type === "org-data" ? depth : relativeLevel(root, info) + depth, limit);
  return root.children
    .flatMap((child) => mapNodes(child, info))
    .filter(
      (node) =>
        node.type === "headline" &&
        !node.footnoteSection &&
        inheritedProperty(node, "UNNUMBERED") !== "notoc" &&
        relativeLevel(node, info) <= deepest,
    );
};

export const isFirstSibling = (node: ExportNode, previous: ExportNode | null): boolean =>
  previous === null || previous.type === "section";
