import {
  buildTitle,
  currentTextWidth,
  fillString,
  indentString,
  isBlankText,
  isUtf8,
  isWholeNumber,
  ruled,
  sizeOf,
  translated,
  trimText,
  withoutNotes,
} from "./ascii-text";
import { getListCaption } from "./attributes";
import { stringWidth } from "./chars";
import { Info, exportData, mapNodes, normalizeString } from "./data";
import { justifyLines } from "./fill";
import { collectFootnotes } from "./footnotes";
import { collectHeadlines, relativeLevel } from "./headlines";
import { isOn, textOf } from "./options";
import { ExportNode, adopt, isObject, textNode } from "./tree";

/** `org-ascii--build-toc`. */
export const buildToc = (
  info: Info,
  depth: number | null,
  keyword: ExportNode | null = null,
  scope: ExportNode | null = null,
): string => {
  const { options } = info;
  const title =
    scope === null ? `${ruled(translated("Table of Contents", info), info)}\n\n` : "";
  const width =
    keyword === null
      ? sizeOf(options.asciiTextWidth) - sizeOf(options.asciiGlobalMargin)
      : currentTextWidth(keyword, info);
  const noTags = !isOn(options.withTags) || options.withTags === "not-in-toc";
  const entries = collectHeadlines(info, depth, scope).map((headline) => {
    const indent = (relativeLevel(headline, info) - 1) * 3;
    const dots = indent === 0 ? "" : `${".".repeat(indent - 1)} `;
    return dots + buildTitle(headline, info, width - indent, { noTags, toc: true });
  });
  return title + entries.join("\n");
};

/** `org-ascii--list-listings` and `org-ascii--list-tables`. */
export const listOf = (
  type: "src-block" | "table",
  keyword: ExportNode,
  info: Info,
): string => {
  const [title, label] =
    type === "table" ? ["List of Tables", "Table %d:"] : ["List of Listings", "Listing %d:"];
  const width = currentTextWidth(keyword, info);
  const entries = mapNodes(info.tree, info)
    .filter((node) => node.type === type && node.caption.length > 0)
    .map((node, index) => {
      const initial = translated(label, info).replace("%d", String(index + 1));
      const initialWidth = stringWidth(initial);
      const caption = fillString(
        exportData(getListCaption(node), info),
        width - initialWidth,
        info,
      );
      return `${initial} ${trimText(indentString(caption, initialWidth))}`;
    });
  return `${ruled(translated(title, info), info)}\n\n${entries.join("\n")}`;
};

const spread = (left: string, right: string, width: number): string =>
  left + " ".repeat(Math.max(0, width - stringWidth(right) - stringWidth(left))) + right;

/** The lines above the document when it has no title: who wrote it and when. */
const byline = (
  author: string | null,
  email: string | null,
  date: string | null,
  width: number,
): string => {
  const [hasAuthor, hasEmail, hasDate] = [author, email, date].map((text) => !isBlankText(text));
  if (hasDate && hasAuthor) {
    return `${spread(author ?? "", date ?? "", width)}${hasEmail ? `\n${email}` : ""}\n\n\n`;
  }
  if (hasDate && hasEmail) return `${spread(email ?? "", date ?? "", width)}\n\n\n`;
  if (hasDate) return `${justifyLines(date ?? "", width, "right")}\n\n\n`;
  if (hasAuthor && hasEmail) return `${author}\n${email}\n\n\n`;
  if (hasAuthor) return `${author}\n\n\n`;
  return hasEmail ? `${email}\n\n\n` : "";
};

/** `upcase`, which leaves the two letters without a capital of their own alone. */
const upcase = (text: string): string =>
  text.replace(/[^ıſ]+/g, (run) => run.toUpperCase());

/** `org-ascii-template--document-title`. */
const documentTitle = (channel: Info): string => {
  const info = withoutNotes(channel);
  const { options, parsed } = info;
  const width = sizeOf(options.asciiTextWidth);
  const withTitle = isOn(options.withTitle);
  const title = withTitle ? exportData(parsed.title ?? [], info) : "";
  const subtitle = withTitle ? exportData(parsed.subtitle ?? [], info) : "";
  const author =
    isOn(options.withAuthor) && parsed.author ? exportData(parsed.author, info) : null;
  const email = isOn(options.withEmail)
    ? exportData(textNode(textOf(options.email)), info)
    : null;
  const date = isOn(options.withDate) ? exportData(parsed.date ?? [], info) : null;
  if (title === "") return byline(author, email, date, width);
  const utf8 = isUtf8(info);
  const titleWidth = Math.min(
    Math.max(...`${title}\n${subtitle}`.split("\n").map(stringWidth)),
    Math.floor((2 * width) / 3),
  );
  const line = (utf8 ? "━" : "_").repeat(
    Math.min(Math.max(titleWidth, stringWidth(author ?? ""), stringWidth(email ?? "")) + 2, width),
  );
  const names = [author, email].filter((text): text is string => !isBlankText(text));
  return justifyLines(
    [
      `${line}\n`,
      utf8 ? "" : "\n",
      upcase(fillString(title, titleWidth, info)),
      isBlankText(subtitle) ? "" : `\n${fillString(subtitle, titleWidth, info)}`,
      names.length > 0 ? `\n\n${names.join("\n")}` : "",
      `\n${line}`,
      isBlankText(date) ? "" : `\n\n\n${date}`,
      "\n\n\n",
    ].join(""),
    width,
    "center",
  );
};

/** One footnote of the list at the end: its number, then the definition. */
const footnote = (number: number, definition: ExportNode[], width: number, info: Info): string => {
  const id = `[${number}] `;
  const [first] = definition;
  if (definition.every(isObject)) {
    return trimText(fillString(id + exportData(definition, info), width, info));
  }
  if (first.type !== "paragraph") return trimText(`${id}\n${exportData(definition, info)}`);
  // The number is filled with the paragraph it starts.
  adopt(first, [textNode(id), ...first.children]);
  return trimText(exportData(definition, info));
};

const footnoteSection = (channel: Info): string => {
  const definitions = collectFootnotes(channel);
  if (definitions.length === 0) return "";
  const info = withoutNotes(channel);
  const width = sizeOf(info.options.asciiTextWidth) - sizeOf(info.options.asciiGlobalMargin);
  const notes = definitions.map(({ number, definition }) =>
    footnote(number, definition, width, info),
  );
  return `\n\n\n${ruled(translated("Footnotes", info), info)}\n\n${notes.join("\n\n")}`;
};

/** `org-ascii-inner-template`: the contents, then the footnotes. */
export const innerTemplate = (contents: string, info: Info): string =>
  normalizeString(
    indentString(contents + footnoteSection(info), sizeOf(info.options.asciiGlobalMargin)),
  );

/** `org-ascii-template`: a title block and a table of contents before, the creator after. */
export const template = (contents: string, info: Info): string => {
  const { options } = info;
  const margin = sizeOf(options.asciiGlobalMargin);
  const depth = options.withToc;
  const toc = isOn(depth) ? `${buildToc(info, isWholeNumber(depth) ? depth : null)}\n\n\n` : "";
  const creator = isOn(options.withCreator)
    ? indentString(
        `\n\n\n${fillString(textOf(options.creator), sizeOf(options.asciiTextWidth) - margin, info, "right")}`,
        margin,
      )
    : "";
  return indentString(documentTitle(info) + toc, margin) + contents + creator;
};
