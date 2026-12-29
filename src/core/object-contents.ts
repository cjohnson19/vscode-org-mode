import { Headline, Item, OrgData, OrgElement } from "./element-types";
import { matchAll } from "./iterate";
import { ObjectNode, OrgObject } from "./object-types";
import { ObjectOptions, flattenObjects, parseObjects } from "./objects";
import { ITEM_PREFIX, escapeRegExp } from "./patterns";
import { Source, lineAt } from "./source";
import { flattenElements } from "./traverse";

/** The elements whose contents are objects, not other elements. */
const OBJECT_CONTAINERS = new Set(["paragraph", "verse-block", "table-row"]);

/** Where a heading's title starts and ends, as org-element delimits it. */
export const titleRange = (
  src: Source,
  headline: Headline,
): { begin: number; end: number } => {
  const line = lineAt(src, headline.begin);
  const prefix = new RegExp(
    String.raw`^\*+[ \t]*` +
      (headline.todoKeyword
        ? `${escapeRegExp(headline.todoKeyword)}[ \\t]*`
        : "") +
      (headline.priority ? String.raw`\[#.\][ \t]*` : "") +
      (headline.commented ? String.raw`COMMENT[ \t]*` : ""),
  ).exec(src.lines[line]);
  const begin = src.starts[line] + (prefix?.[0].length ?? 0);
  return { begin, end: begin + headline.rawValue.length };
};

const tagRange = (
  src: Source,
  item: Item,
): { begin: number; end: number } | null => {
  if (item.tag === null) return null;
  const line = lineAt(src, item.begin);
  const begin =
    src.starts[line] + (ITEM_PREFIX.exec(src.lines[line])?.[0].length ?? 0);
  return { begin, end: begin + item.tag.length };
};

const rangeObjects = (
  src: Source,
  range: { begin: number; end: number },
  container: "paragraph" | "verse-block" | "table-row" | "headline" | "item",
  options: ObjectOptions,
): ObjectNode[] =>
  parseObjects(src.text.slice(range.begin, range.end), container, {
    ...options,
    offset: range.begin,
  });

/** The objects in a heading's title. */
export const titleObjects = (
  src: Source,
  headline: Headline,
  options: ObjectOptions = {},
): ObjectNode[] => rangeObjects(src, titleRange(src, headline), "headline", options);

/** The objects in the tag of a description list item. */
export const tagObjects = (
  src: Source,
  item: Item,
  options: ObjectOptions = {},
): ObjectNode[] => {
  const range = tagRange(src, item);
  return range ? rangeObjects(src, range, "item", options) : [];
};

/**
 * The objects that make up a paragraph, verse block or table row. Other
 * elements hold elements or raw text and give an empty list.
 */
export const elementObjects = (
  src: Source,
  element: OrgElement,
  options: ObjectOptions = {},
): ObjectNode[] =>
  (element.type === "paragraph" ||
    element.type === "verse-block" ||
    element.type === "table-row") &&
  element.contentsBegin !== null &&
  element.contentsEnd !== null
    ? rangeObjects(
        src,
        { begin: element.contentsBegin, end: element.contentsEnd },
        element.type,
        options,
      )
    : [];

const RADIO_TARGET = /<<<([^<>\n \t]|[^<>\n \t][^<>\n]*[^<>\n \t])>>>/g;

/** The text of every `<<<radio target>>>` in the document. */
export const radioTargets = (src: Source, tree: OrgData): string[] =>
  flattenElements(tree).flatMap((element) =>
    OBJECT_CONTAINERS.has(element.type) &&
    element.contentsBegin !== null &&
    element.contentsEnd !== null
      ? matchAll(
          RADIO_TARGET,
          src.text.slice(element.contentsBegin, element.contentsEnd),
        ).map((match) => match[1])
      : [],
  );

/** The objects directly in an element: in a heading's title, an item's tag, or the text of a paragraph or the like. */
export const ownObjects = (
  src: Source,
  element: OrgElement,
  options: ObjectOptions = {},
): ObjectNode[] =>
  element.type === "headline"
    ? titleObjects(src, element, options)
    : element.type === "item"
      ? tagObjects(src, element, options)
      : elementObjects(src, element, options);

/** Every object in the document, in the order the text has them. */
export const documentObjects = (
  src: Source,
  tree: OrgData,
  options: ObjectOptions = {},
): OrgObject[] => {
  const withRadio = { radioTargets: radioTargets(src, tree), ...options };
  return flattenElements(tree)
    .flatMap((element) =>
      flattenObjects(ownObjects(src, element, withRadio)),
    )
    .sort((a, b) => a.begin - b.begin || b.end - a.end);
};
