import { HARD_MARK, HARD_NEWLINE, columnAfter, charWidth, stringWidth } from "./chars";
import { Info, exportData } from "./data";
import { translate } from "./dictionary";
import { Justification, fillText } from "./fill";
import { headlineNumber, relativeLevel } from "./headlines";
import { Lisp, isOn, textOf } from "./options";
import { prefixLines, tagString, trim } from "./strings";
import { altTitle } from "./toc";
import { ExportNode, ancestors } from "./tree";

export type Charset = "ascii" | "latin1" | "utf-8";

export const charsetOf = (info: Info): Charset => {
  const charset = textOf(info.options.asciiCharset);
  return charset === "latin1" || charset === "utf-8" ? charset : "ascii";
};

export const isUtf8 = (info: Info): boolean => charsetOf(info) === "utf-8";

/** An option that holds a width or a margin; 0 when it holds something else. */
export const sizeOf = (value: Lisp | null | undefined): number =>
  typeof value === "number" ? value : 0;

export const isWholeNumber = (value: Lisp | null | undefined): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

/** `org-ascii--translate`: `text` in the language and charset of the document. */
export const translated = (text: string, info: Info): string =>
  translate(text, textOf(info.options.language), charsetOf(info));

/** The same channel with links written out in place, as templates want them. */
export const withoutNotes = (info: Info): Info => ({
  ...info,
  options: { ...info.options, asciiLinksToNotes: false },
});

/** `text` with its hard newlines as plain ones. */
export const withoutMarks = (text: string): string => text.split(HARD_MARK).join("");

const BLANK = `(?:[ \\t\\n\\r]|${HARD_MARK}\\n)`;
const BLANK_ENDS = new RegExp(`^${BLANK}+|${BLANK}+$`, "g");

/** `org-trim` on text whose line breaks may still carry their mark. */
export const trimText = (text: string): string => text.replace(BLANK_ENDS, "");

const BLANK_LINES = new RegExp(`${HARD_MARK}?\\n(?:[ \\t\\r\\f]*${HARD_MARK}?\\n)+`, "g");

/** `org-remove-blank-lines`; the newline left in their place is not a hard one. */
export const removeBlankLines = (text: string): string => text.replace(BLANK_LINES, "\n");

/** True for text `org-string-nw-p` finds nothing in. */
export const isBlankText = (text: string | null): boolean =>
  text === null || trim(withoutMarks(text)) === "";

/** `org-ascii--fill-string`. */
export const fillString = (
  text: string,
  width: number,
  info: Info,
  justify: Justification = "left",
): string =>
  fillText(
    isOn(info.options.preserveBreaks)
      ? withoutMarks(text).replace(/\n/g, HARD_NEWLINE)
      : text,
    width,
    justify,
  );

const LINE_WITH_TEXT = new RegExp(`(?<=^|\\n)(?=[ \\t]*[^\\s\\u200b${HARD_MARK}])`, "g");

/** `org-ascii--indent-string`: `width` blanks before every line that is not empty. */
export const indentString = (text: string, width: number): string =>
  text.replace(LINE_WITH_TEXT, " ".repeat(width));

/** `org-ascii--box-string`: `text` in the frame code is shown in. */
export const boxString = (text: string, info: Info): string => {
  const [top, side, bottom] = isUtf8(info) ? ["┌────", "│ ", "└────"] : [",----", "| ", "`----"];
  return `${top}\n${prefixLines(text.replace(/\n[ \t]*$/, ""), side)}\n${bottom}`;
};

/** `org-export-low-level-p`: how many levels below the last heading level, or null. */
export const lowLevelRank = (headline: ExportNode, info: Info): number | null => {
  const limit = info.options.headlineLevels;
  const level = relativeLevel(headline, info);
  return isWholeNumber(limit) && level > limit ? level - limit : null;
};

/** `org-ascii--checkbox`. */
export const checkbox = (item: ExportNode, info: Info): string => {
  if (item.checkbox === null) return "";
  const boxes = isUtf8(info)
    ? { on: "☑ ", off: "☐ ", trans: "☒ " }
    : { on: "[X] ", off: "[ ] ", trans: "[-] " };
  return boxes[item.checkbox];
};

const itemIndentation = (item: ExportNode, info: Info): number =>
  item.parent?.listType === "descriptive"
    ? sizeOf(info.options.asciiQuoteMargin)
    : stringWidth(checkbox(item, info)) + stringWidth(item.bullet);

/** `org-ascii--current-text-width`: the columns left for the text of `node`. */
export const currentTextWidth = (node: ExportNode, info: Info): number => {
  const { options } = info;
  const textWidth = sizeOf(options.asciiTextWidth);
  if (node.type === "headline") {
    const rank = lowLevelRank(node, info);
    return textWidth - (rank === null ? sizeOf(options.asciiGlobalMargin) : rank * 2);
  }
  const above = ancestors(node);
  const lineage = [node, ...above];
  const headline = above.find((ancestor) => ancestor.type === "headline");
  const rank = headline ? lowLevelRank(headline, info) : null;
  const headlineMargin =
    headline === undefined ? 0 : rank === null ? sizeOf(options.asciiInnerMargin) : rank * 2;
  const quotes = lineage.filter(({ type }) => type === "quote-block" || type === "verse-block");
  const lists = lineage.filter(
    ({ type, parent }) => type === "plain-list" && parent?.type !== "item",
  );
  return (
    textWidth -
    sizeOf(options.asciiGlobalMargin) -
    headlineMargin -
    quotes.length * 2 * sizeOf(options.asciiQuoteMargin) -
    lists.length * sizeOf(options.asciiListMargin) -
    lineage
      .filter(({ type }) => type === "item")
      .reduce((total, item) => total + itemIndentation(item, info), 0)
  );
};

/** `org-ascii--current-justification`: what the blocks around `node` ask for. */
export const currentJustification = (node: ExportNode): Justification =>
  ancestors(node)
    .map((ancestor): Justification | null => {
      if (ancestor.type === "center-block") return "center";
      if (ancestor.type !== "special-block") return null;
      if (ancestor.key === "JUSTIFYRIGHT") return "right";
      return ancestor.key === "JUSTIFYLEFT" ? "left" : null;
    })
    .find((how) => how !== null) ?? "left";

const isEmptyLine = (line: string): boolean => /^[ \t]*$/.test(line);

/**
 * `org-ascii--justify-element`: a paragraph is filled; anything else moves as
 * one block to the middle or the right when all of it fits.
 */
export const justifyElement = (
  contents: string | null,
  node: ExportNode,
  info: Info,
): string | null => {
  if (contents === null || isBlankText(contents)) return contents;
  const width = currentTextWidth(node, info);
  const how = currentJustification(node);
  if (node.type === "paragraph") return fillString(contents, width, info, how);
  if (how === "left") return contents;
  const lines = contents.split("\n");
  const widest = Math.max(
    0,
    ...lines.filter((line) => !isEmptyLine(line)).map((line) => columnAfter(Array.from(line))),
  );
  const offset = Math.trunc((width - widest) / (how === "right" ? 1 : 2));
  if (widest >= width || offset === 0) return contents;
  return lines
    .map((line) => (isEmptyLine(line) ? line : " ".repeat(offset) + line))
    .join("\n");
};

const UNDERLINES: Record<Charset, string> = {
  ascii: "=~-",
  latin1: "=~-",
  "utf-8": "═─╌┄┈",
};

/** The line under the title of a table of contents or the footnotes. */
export const ruled = (title: string, info: Info): string =>
  `${title}\n${(isUtf8(info) ? "─" : "_").repeat(stringWidth(title))}`;

interface TitleOptions {
  underline?: boolean;
  noTags?: boolean;
  /** For a table of contents: the alternative title after the last number only. */
  toc?: boolean;
}

/** `org-ascii--build-title`. */
export const buildTitle = (
  headline: ExportNode,
  info: Info,
  textWidth: number,
  { underline = false, noTags = false, toc = false }: TitleOptions = {},
): string => {
  const { options } = info;
  const numbering = headlineNumber(headline, info);
  const numbers =
    numbering === null
      ? ""
      : toc
        ? `${numbering[numbering.length - 1]}. `
        : `${numbering.join(".")} `;
  const text = trimText(exportData(toc ? altTitle(headline) : headline.secondary, info));
  const todo =
    isOn(options.withTodoKeywords) && headline.todoKeyword !== null
      ? `${info.backend.plainText?.(headline.todoKeyword, info) ?? headline.todoKeyword} `
      : "";
  const tags =
    !noTags && isOn(options.withTags) && headline.tags.length > 0
      ? tagString(headline.tags)
      : null;
  const priority =
    isOn(options.withPriority) && headline.priority !== null ? `(#${headline.priority}) ` : "";
  const first = numbers + todo + priority + text;
  const tagField =
    tags === null
      ? ""
      : ` ${" ".repeat(Math.max(0, textWidth - (1 + stringWidth(first)) - stringWidth(tags)))}${tags}`;
  const mark = Array.from(UNDERLINES[charsetOf(info)])[relativeLevel(headline, info) - 1];
  const line =
    underline && mark !== undefined
      ? `\n${mark.repeat(Math.floor(stringWidth(first) / charWidth(mark)))}`
      : "";
  return first + tagField + line;
};
