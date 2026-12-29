import { firstLine, lastLine, lastTextLine } from "./element-lines";
import { BLOCK_TYPES, Headline, OrgData, OrgElement } from "./element-types";
import { BLOCK_OPENER, BRACKET_LINK } from "./patterns";
import { Source, lineEnd } from "./source";

export interface OutlineSymbol {
  kind: "heading" | "block";
  name: string;
  /** For a heading, what its line says besides the title. */
  detail: string;
  /** Offsets of everything the symbol covers. */
  begin: number;
  end: number;
  /** Offsets of the line that names the symbol, inside [begin, end]. */
  nameBegin: number;
  nameEnd: number;
  children: OutlineSymbol[];
}

/** A title as `org-imenu-get-tree` lists it: a link shows as its description. */
const displayTitle = (title: string): string =>
  title.replace(
    BRACKET_LINK,
    (_, target: string, description?: string) => description ?? target,
  );

const headingDetail = (headline: Headline): string =>
  [
    headline.todoKeyword,
    headline.priority && `[#${headline.priority}]`,
    headline.commented && "COMMENT",
    headline.tags.length > 0 && `:${headline.tags.join(":")}:`,
  ]
    .filter(Boolean)
    .join(" ");

const nameRange = (
  src: Source,
  element: OrgElement,
): Pick<OutlineSymbol, "nameBegin" | "nameEnd"> => ({
  nameBegin: element.postAffiliated,
  nameEnd: lineEnd(src, firstLine(src, element)),
});

const headingSymbol = (
  src: Source,
  headline: Headline,
  children: OutlineSymbol[],
): OutlineSymbol => ({
  kind: "heading",
  name: displayTitle(headline.rawValue) || "*".repeat(headline.level),
  detail: headingDetail(headline),
  begin: headline.begin,
  // A subtree owns the blank lines after it, and the last one in the text
  // runs to the very end, so text typed there shows as part of it.
  end:
    headline.end === src.text.length
      ? headline.end
      : lineEnd(src, lastLine(src, headline)),
  ...nameRange(src, headline),
  children,
});

const blockSymbol = (
  src: Source,
  block: OrgElement,
  children: OutlineSymbol[],
): OutlineSymbol => {
  const range = nameRange(src, block);
  return {
    kind: "block",
    name: src.text
      .slice(range.nameBegin, range.nameEnd)
      .replace(BLOCK_OPENER, "")
      .trimEnd(),
    detail: "",
    begin: block.begin,
    end: lineEnd(src, lastTextLine(src, block)),
    ...range,
    children,
  };
};

const symbols = (src: Source, element: OrgElement): OutlineSymbol[] => {
  const children = element.children.flatMap((child) => symbols(src, child));
  if (element.type === "headline") {
    return [headingSymbol(src, element, children)];
  }
  return BLOCK_TYPES.has(element.type)
    ? [blockSymbol(src, element, children)]
    : children;
};

/** Headings as a tree, each with the blocks found in its own text. */
export const outlineSymbols = (src: Source, tree: OrgData): OutlineSymbol[] =>
  symbols(src, tree);
