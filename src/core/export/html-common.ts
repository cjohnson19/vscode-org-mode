import { Info } from "./data";
import { translate } from "./dictionary";
import { HTML_SMART_QUOTES } from "./html-quotes";
import { isOn, textOf } from "./options";
import { activateSmartQuotes } from "./smart-quotes";
import { ExportNode } from "./tree";

export const isXhtml = (info: Info): boolean =>
  textOf(info.options.htmlDoctype).toLowerCase().includes("xhtml");

export const isHtml5 = (info: Info): boolean =>
  ["html5", "xhtml5", "<!doctype html>"].includes(
    textOf(info.options.htmlDoctype).toLowerCase(),
  );

export const isFancy = (info: Info): boolean =>
  isOn(info.options.htmlHtml5Fancy) && isHtml5(info);

/** `org-html-close-tag`: an empty element, closed the way the doctype wants. */
export const closeTag = (tag: string, attributes: string, info: Info): string =>
  `<${tag}${attributes.trim() === "" ? "" : ` ${attributes}`}${isXhtml(info) ? " />" : ">"}`;

/** `org-html-encode-plain-text`. */
export const encode = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const SPECIAL_STRINGS: Array<[RegExp, string]> = [
  [/\\-/g, "&#x00ad;"],
  [/---([^-])/g, "&#x2014;$1"],
  [/--([^-])/g, "&#x2013;$1"],
  [/\.\.\./g, "&#x2026;"],
];

/** `org-html-convert-special-strings`. */
export const convertSpecialStrings = (text: string): string =>
  SPECIAL_STRINGS.reduce(
    (output, [pattern, replacement]) => output.replace(pattern, replacement),
    text,
  );

/** The quotes of `output`, the text of `node` after encoding, as HTML entities. */
export const smartQuotes = (output: string, info: Info, node?: ExportNode): string =>
  node !== undefined && isOn(info.options.withSmartQuotes)
    ? activateSmartQuotes(output, node, info, HTML_SMART_QUOTES)
    : output;

/** `org-html-plain-text`. */
export const plainText = (text: string, info: Info, node?: ExportNode): string => {
  const quoted = smartQuotes(encode(text), info, node);
  const special = isOn(info.options.withSpecialStrings)
    ? convertSpecialStrings(quoted)
    : quoted;
  return isOn(info.options.preserveBreaks)
    ? special.replace(/(?:\\\\)?[ \t]*\n/g, `${closeTag("br", "", info)}\n`)
    : special;
};

/** `org-html--translate`: `text` in the language of the document. */
export const translated = (text: string, info: Info): string =>
  translate(text, textOf(info.options.language), "html");
