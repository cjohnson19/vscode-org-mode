import { entity as entityNamed } from "../entities";
import { describeLinks, link, uniqueLinks } from "./ascii-links";
import { tableBody, tableCell, tableRow } from "./ascii-table";
import { buildToc, innerTemplate, listOf, template } from "./ascii-template";
import {
  Charset,
  boxString,
  buildTitle,
  charsetOf,
  checkbox,
  currentTextWidth,
  fillString,
  indentString,
  isBlankText,
  isUtf8,
  isWholeNumber,
  justifyElement,
  lowLevelRank,
  sizeOf,
  translated,
  trimText,
  withoutMarks,
} from "./ascii-text";
import { getCaption, plistGet, readAttribute } from "./attributes";
import { HARD_NEWLINE, stringWidth } from "./chars";
import { formatCodeDefault, removeIndentation } from "./code";
import {
  Backend,
  Filter,
  Info,
  Transcoder,
  exportData,
  mapNodes,
  nextElements,
  normalizeString,
  previousElement,
} from "./data";
import { justifyLines } from "./fill";
import { footnoteNumber } from "./footnotes";
import { getOrdinal, itemNumber } from "./links";
import { OptionSpec, isOn, keyword, textOf, variable } from "./options";
import { activateSmartQuotes } from "./smart-quotes";
import { removeBlankLines } from "./strings";
import { headlinesToc } from "./toc";
import { ExportNode, ancestors } from "./tree";
import { UTF8_SMART_QUOTES } from "./utf8-quotes";

const ASCII_OPTIONS: OptionSpec[] = [
  keyword("subtitle", "SUBTITLE", null, "parse"),
  variable("asciiCaptionAbove", false),
  variable("asciiCharset", "ascii", "exportAsciiCharset"),
  variable("asciiGlobalMargin", 0),
  variable("asciiHeadlineSpacing", [1, 2]),
  variable("asciiIndentedLineWidth", "auto"),
  variable("asciiInnerMargin", 2),
  variable("asciiLinksToNotes", true, "exportAsciiLinksToNotes"),
  variable("asciiListMargin", 0),
  variable("asciiParagraphSpacing", "auto"),
  variable("asciiQuoteMargin", 6),
  variable("asciiTableWidenColumns", true),
  variable("asciiTextWidth", 72, "exportAsciiTextWidth"),
  variable("asciiVerbatimFormat", "`%s'"),
];

// `org-ascii-bullets`: what stands before a headline too deep to be one.
const BULLETS: Record<Charset, string> = { ascii: "*+-", latin1: "§¶", "utf-8": "◊" };

const hasCaption = (node: ExportNode): boolean => node.caption.length > 0;

/** `org-ascii--build-caption`. */
const buildCaption = (node: ExportNode, info: Info): string | null => {
  const caption = getCaption(node);
  if (caption.length === 0) return null;
  const label = translated(node.type === "table" ? "Table %d:" : "Listing %d:", info);
  const number = getOrdinal(node, info, [], hasCaption);
  return fillString(
    `${label.replace("%d", String(number))} ${exportData(caption, info)}`,
    currentTextWidth(node, info),
    info,
  );
};

const captioned = (body: string, node: ExportNode, info: Info, separator: string): string => {
  const caption = buildCaption(node, info);
  if (caption === null) return body;
  return isOn(info.options.asciiCaptionAbove)
    ? `${caption}\n${body}`
    : `${body}${separator}${caption}`;
};

const verbatim: Transcoder = (node, _contents, info) =>
  textOf(info.options.asciiVerbatimFormat).replace("%s", () => node.value);

const clock: Transcoder = (node, _contents, info) => {
  const [hours, minutes] = (node.properties.DURATION ?? "").split(":");
  const duration =
    node.properties.DURATION === undefined
      ? ""
      : ` => ${hours.padStart(2)}:${(minutes ?? "").padStart(2)}`;
  return justifyElement(`CLOCK: ${node.value}${duration}`, node, info);
};

const entity: Transcoder = (node, _contents, info) => {
  const forms = entityNamed(node.key);
  if (forms === undefined) return null;
  const charset = charsetOf(info);
  return charset === "utf-8" ? forms.utf8 : forms[charset];
};

const headingSpacing = (info: Info): [before: number, after: number] | null => {
  const spacing = info.options.asciiHeadlineSpacing;
  if (!Array.isArray(spacing)) return null;
  const sizes = spacing.filter((size): size is number => typeof size === "number");
  return [sizes[0] ?? 0, sizes[sizes.length - 1] ?? 0];
};

const headline: Transcoder = (node, contents, info) => {
  if (node.footnoteSection) return null;
  const rank = lowLevelRank(node, info);
  const width = currentTextWidth(node, info);
  const title = buildTitle(node, info, width, { underline: rank === null });
  const blanks = "\n".repeat(headingSpacing(info)?.[0] ?? 0);
  const links = isOn(info.options.asciiLinksToNotes)
    ? describeLinks(uniqueLinks(node, info), width, info)
    : "";
  const section = node.children[0]?.type === "section" ? node.children[0] : null;
  const body = isBlankText(links)
    ? (contents ?? "")
    : [
        section === null ? "" : `${normalizeString(exportData(section, info))}\n\n`,
        links,
        exportData(section === null ? node.children : node.children.slice(1), info),
      ].join("");
  if (rank === null) return `${title}\n${blanks}${body}`;
  const bullets = Array.from(BULLETS[charsetOf(info)]);
  const bullet = `${bullets[(rank - 1) % bullets.length]} `;
  return `${bullet}${title}\n${blanks}${indentString(body, bullet.length)}`;
};

const horizontalRule: Transcoder = (node, _contents, info) => {
  const width = currentTextWidth(node, info);
  const asked = plistGet(readAttribute(node, "ASCII"), "width");
  const length = asked !== null && /^[0-9]+$/.test(asked) ? Number(asked) : width;
  return justifyLines((isUtf8(info) ? "―" : "-").repeat(length), width, "center");
};

/** `org-list-bullet-string`: one blank after the bullet. */
const bulletString = (bullet: string): string => bullet.replace(/^(\S+)[ \t]*/, "$1 ");

const itemBullet = (node: ExportNode, info: Info): string => {
  const type = node.parent?.listType;
  if (type === "descriptive") return checkbox(node, info) + exportData(node.secondary, info);
  const bullet = bulletString(node.bullet);
  if (type === "ordered") return bullet.replace(/[0-9A-Za-z]+/g, String(itemNumber(node)));
  return isUtf8(info)
    ? bullet.replace(/\*/g, "‣").replace(/\+/g, "⁃").replace(/-/g, "•")
    : bullet;
};

const item: Transcoder = (node, contents, info) => {
  const descriptive = node.parent?.listType === "descriptive";
  const bullet = itemBullet(node, info);
  const body =
    contents === null
      ? null
      : indentString(
          contents,
          descriptive ? sizeOf(info.options.asciiQuoteMargin) : stringWidth(bullet),
        );
  const firstShown = node.children.find((child) => !isBlankText(exportData(child, info)));
  const sameLine =
    !descriptive && body !== null && !isBlankText(body) && firstShown?.type === "paragraph";
  return `${bullet}${checkbox(node, info)}${sameLine ? trimText(body) : `\n${body ?? ""}`}`;
};

const keywordLine: Transcoder = (node, _contents, info) => {
  if (node.key === "ASCII") return justifyElement(node.value, node, info);
  if (node.key !== "TOC") return null;
  const toc = headlinesToc(node.value);
  if (toc !== null) {
    return justifyElement(
      buildToc(info, toc.depth, node, toc.local ? node : null),
      node,
      info,
    );
  }
  if (/\btables\b/i.test(node.value)) return justifyElement(listOf("table", node, info), node, info);
  return /\blistings\b/i.test(node.value)
    ? justifyElement(listOf("src-block", node, info), node, info)
    : null;
};

const paragraph: Transcoder = (node, contents, info) => {
  const text = removeBlankLines(contents ?? "");
  const indent = info.options.asciiIndentedLineWidth;
  if (!isWholeNumber(indent)) return justifyElement(text, node, info);
  const startsSection =
    previousElement(node, info) === null && node.parent?.type === "section";
  return justifyElement(
    (startsSection ? "" : " ".repeat(indent)) + text.replace(/^[ \t]+/, ""),
    node,
    info,
  );
};

const plainList: Transcoder = (node, contents, info) => {
  const margin = sizeOf(info.options.asciiListMargin);
  return contents === null || margin < 1 || node.parent?.type === "item"
    ? contents
    : indentString(contents, margin);
};

/** `org-ascii-plain-text`. */
const plainText = (text: string, info: Info, node?: ExportNode): string => {
  const utf8 = isUtf8(info);
  const quoted =
    utf8 && node !== undefined && isOn(info.options.withSmartQuotes)
      ? activateSmartQuotes(text, node, info, UTF8_SMART_QUOTES)
      : text;
  if (!isOn(info.options.withSpecialStrings)) return quoted;
  const unhyphenated = quoted.replace(/\\-/g, "");
  return utf8
    ? unhyphenated.replace(/---/g, "—").replace(/--/g, "–").replace(/\.\.\./g, "…")
    : unhyphenated;
};

const planning: Transcoder = (node, _contents, info) =>
  justifyElement(
    ["CLOSED", "DEADLINE", "SCHEDULED"]
      .filter((key) => key in node.properties)
      .map((key) => `${key}: ${node.properties[key]}`)
      .join(" "),
    node,
    info,
  );

const section: Transcoder = (node, contents, info) => {
  const above = ancestors(node).find((ancestor) => ancestor.type === "headline");
  const links =
    isOn(info.options.asciiLinksToNotes) && above === undefined
      ? describeLinks(uniqueLinks(node, info), currentTextWidth(node, info), info)
      : "";
  const body = isBlankText(links) ? contents : `${normalizeString(contents ?? "")}\n\n${links}`;
  const margin =
    above === undefined || lowLevelRank(above, info) !== null
      ? 0
      : sizeOf(info.options.asciiInnerMargin);
  return body === null ? null : indentString(body, margin);
};

const srcBlock: Transcoder = (node, _contents, info) => {
  const code = formatCodeDefault(node, info);
  return code === ""
    ? ""
    : justifyElement(captioned(boxString(code, info), node, info, "\n"), node, info);
};

const script =
  (mark: string): Transcoder =>
  (node, contents) =>
    node.useBrackets ? `${mark}{${contents}}` : `${mark}${contents}`;

const contentsOnly: Transcoder = (_node, contents) => contents;

const transcoders: Backend["transcoders"] = {
  bold: (_node, contents) => `*${contents}*`,
  "center-block": contentsOnly,
  clock,
  code: verbatim,
  drawer: contentsOnly,
  "dynamic-block": contentsOnly,
  entity,
  "example-block": (node, _contents, info) =>
    justifyElement(boxString(formatCodeDefault(node, info), info), node, info),
  "export-block": (node, _contents, info) =>
    node.key === "ASCII" ? justifyElement(node.value, node, info) : null,
  "export-snippet": (node) => (node.key === "ascii" ? node.value : null),
  "fixed-width": (node, _contents, info) =>
    justifyElement(boxString(removeIndentation(node.value), info), node, info),
  "footnote-reference": (node, _contents, info) => `[${footnoteNumber(node, info)}]`,
  headline,
  "horizontal-rule": horizontalRule,
  "inline-src-block": verbatim,
  italic: (_node, contents) => `/${contents}/`,
  item,
  keyword: keywordLine,
  "latex-environment": (node, _contents, info) =>
    isOn(info.options.withLatex)
      ? justifyElement(removeIndentation(node.value), node, info)
      : null,
  "latex-fragment": (node, _contents, info) =>
    isOn(info.options.withLatex) ? node.value : null,
  "line-break": () => HARD_NEWLINE,
  link,
  "node-property": (node) => `${node.key}:${node.value === "" ? "" : ` ${node.value}`}`,
  paragraph,
  "plain-list": plainList,
  planning,
  "property-drawer": (node, contents, info) =>
    isBlankText(contents) ? null : justifyElement(contents, node, info),
  "quote-block": (_node, contents, info) =>
    contents === null ? null : indentString(contents, sizeOf(info.options.asciiQuoteMargin)),
  "radio-target": contentsOnly,
  section,
  "special-block": contentsOnly,
  "src-block": srcBlock,
  "statistics-cookie": (node) => node.value,
  "strike-through": (_node, contents) => `+${contents}+`,
  subscript: script("_"),
  superscript: script("^"),
  table: (node, contents, info) =>
    justifyElement(captioned(tableBody(node, contents), node, info, ""), node, info),
  "table-cell": tableCell,
  "table-row": tableRow,
  timestamp: (node, _contents, info) => plainText(node.value, info),
  underline: (_node, contents) => `_${contents}_`,
  verbatim,
  "verse-block": (node, contents, info) => {
    const justified = justifyElement(contents, node, info);
    return justified === null
      ? null
      : indentString(justified, sizeOf(info.options.asciiQuoteMargin));
  },
};

/** `org-ascii-filter-headline-blank-lines`: as many blank lines after every section. */
const blankLinesAfter: Filter = (output, info) => {
  const spacing = headingSpacing(info);
  return spacing === null
    ? output
    : output.replace(/\n(?:\n[ \t]*)*$/, "\n".repeat(spacing[1] + 1));
};

/** `org-ascii-filter-paragraph-spacing`. */
const spaceParagraphs = (tree: ExportNode, info: Info): void => {
  const spacing = info.options.asciiParagraphSpacing;
  if (!isWholeNumber(spacing)) return;
  mapNodes(tree, { ...info, ignored: new Set() })
    .filter(
      (node) => node.type === "paragraph" && nextElements(node, info)[0]?.type === "paragraph",
    )
    .forEach((node) => {
      node.postBlank = spacing;
    });
};

const charsetAction = (
  key: string,
  label: string,
  target: "buffer" | "file",
  asciiCharset: Charset,
): Backend["menu"]["actions"][number] => ({ key, label, target, options: { asciiCharset } });

/** The back-end that follows ox-ascii.el: plain text in one of three charsets. */
export const asciiBackend: Backend = {
  name: "ascii",
  extension: "txt",
  languageId: "plaintext",
  menu: {
    key: "t",
    label: "Export to Plain Text",
    actions: [
      charsetAction("A", "As ASCII buffer", "buffer", "ascii"),
      charsetAction("a", "As ASCII file", "file", "ascii"),
      charsetAction("L", "As Latin1 buffer", "buffer", "latin1"),
      charsetAction("l", "As Latin1 file", "file", "latin1"),
      charsetAction("U", "As UTF-8 buffer", "buffer", "utf-8"),
      charsetAction("u", "As UTF-8 file", "file", "utf-8"),
    ],
  },
  options: ASCII_OPTIONS,
  transcoders,
  plainText,
  innerTemplate,
  template,
  filterTree: spaceParagraphs,
  filters: { headline: blankLinesAfter, section: blankLinesAfter },
  finalOutput: withoutMarks,
};
