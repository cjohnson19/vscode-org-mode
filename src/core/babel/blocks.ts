import { Config } from "../config";
import { lastTextLine } from "../element-lines";
import { OrgData, OrgElement, SrcBlock } from "../element-types";
import { elementPathAt, headlinesAt } from "../entry";
import { FileSettings } from "../file-settings";
import { Source, indentation, isBlank, lineAt } from "../source";
import { flattenElements } from "../traverse";
import {
  DEFAULT_HEADER_ARGS,
  Param,
  hasParam,
  mergeParams,
  paramText,
  paramsFromProperties,
  parseHeaderArguments,
} from "./header-args";

/** What the Babel functions need to know about the document. */
export interface BabelDocument {
  src: Source;
  tree: OrgData;
  settings: FileSettings;
  config: Config;
}

/** `org-babel-get-src-block-info`: a block with its header arguments resolved. */
export interface BlockInfo {
  block: SrcBlock;
  language: string | null;
  /** The code, unescaped and without the block's own indentation. */
  body: string;
  params: Param[];
  switches: string;
  name: string | null;
}

const BEGIN_SRC = new RegExp(
  String.raw`^[ \t]*#\+BEGIN_SRC(?: +(\S+))?` +
    String.raw`((?: +(?:-(?:l ".+"|[ikr])|[-+]n(?: *[0-9]+)?))+)?(.*)[ \t]*$`,
  "i",
);

const AFFILIATED_LINE = /^[ \t]*#\+(\S+?)(?:\[.*\])?:[ \t]*(.*?)[ \t]*$/;

/** The `#+KEY: value` lines attached to an element, keys in upper case. */
export const affiliatedKeywords = (
  src: Source,
  element: OrgElement,
): { key: string; value: string }[] =>
  src.lines
    .slice(lineAt(src, element.begin), lineAt(src, element.postAffiliated))
    .flatMap((line) => {
      const match = AFFILIATED_LINE.exec(line);
      return match ? [{ key: match[1].toUpperCase(), value: match[2] }] : [];
    });

/** An element's `#+NAME:`. */
export const elementName = (src: Source, element: OrgElement): string | null =>
  affiliatedKeywords(src, element)
    .filter(({ key }) => key === "NAME")
    .map(({ value }) => value)
    .slice(-1)[0] ?? null;

/** The source block the offset is in, its keywords and the blank lines after it included. */
export const srcBlockAt = (
  src: Source,
  tree: OrgData,
  offset: number,
): SrcBlock | null =>
  elementPathAt(src, tree, offset).find(
    (element): element is SrcBlock => element.type === "src-block",
  ) ?? null;

export const srcBlocks = (tree: OrgData): SrcBlock[] =>
  flattenElements(tree).filter(
    (element): element is SrcBlock => element.type === "src-block",
  );

export const beginLine = (src: Source, block: OrgElement): number =>
  lineAt(src, block.postAffiliated);

export const endLine = (src: Source, block: OrgElement): number =>
  lastTextLine(src, block);

export const blockSwitches = (src: Source, block: SrcBlock): string =>
  BEGIN_SRC.exec(src.lines[beginLine(src, block)])?.[2]?.trim() ?? "";

/** `org-unescape-code-in-string`: drops the comma that protects `*` and `#+` lines. */
export const unescapeCode = (code: string): string =>
  code.replace(/^([ \t]*),(,*(?:\*|#\+))/gm, "$1$2");

/** `org-escape-code-in-string`: a comma before `*` and `#+` lines so Org does not read them. */
export const escapeCode = (code: string): string =>
  code.replace(/^([ \t]*)(,*(?:\*|#\+))/gm, "$1,$2");

/** `line` without its first `columns` columns of indentation; tabs count 8. */
const dropColumns = (line: string, columns: number): string => {
  const step = (rest: string, left: number): string => {
    if (left <= 0) return rest;
    if (rest[0] === " ") return step(rest.slice(1), left - 1);
    if (rest[0] === "\t") {
      return left >= 8 ? step(rest.slice(1), left - 8) : " ".repeat(8 - left) + rest.slice(1);
    }
    return rest;
  };
  return step(line, columns);
};

/** `org-remove-indentation`: takes away the indentation every line has in common. */
export const removeIndentation = (code: string): string => {
  const lines = code.split("\n");
  const common = lines
    .filter((line) => !isBlank(line))
    .reduce((least, line) => Math.min(least, indentation(line)), Infinity);
  if (common === 0 || common === Infinity) return code;
  return lines
    .map((line) => (isBlank(line) && indentation(line) < common ? "" : dropColumns(line, common)))
    .join("\n");
};

/** Whether the block's `-i` switch or the setting says to keep its indentation. */
export const preservesIndentation = (
  doc: BabelDocument,
  block: OrgElement,
): boolean =>
  (block.type === "src-block" && /(?:^|\s)-i(?:\s|$)/.test(blockSwitches(doc.src, block))) ||
  doc.config.get("src.preserveIndentation", false);

/** The lines between a block's `#+begin` and `#+end` lines, as written. */
export const rawBody = (src: Source, block: OrgElement): string =>
  src.lines.slice(beginLine(src, block) + 1, endLine(src, block)).join("\n");

/** `org-babel--normalize-body`. */
export const blockBody = (doc: BabelDocument, block: SrcBlock): string => {
  const body = unescapeCode(rawBody(doc.src, block));
  return preservesIndentation(doc, block) ? body : removeIndentation(body);
};

/** `org.babel.defaultHeaderArgs`, an object of header name to value, as params. */
const configuredDefaults = (config: Config): Param[] =>
  Object.entries(
    config.get<Record<string, string | number>>("babel.defaultHeaderArgs", {}),
  ).map(([key, value]) => ({
    key: key.startsWith(":") ? key : `:${key}`,
    value,
  }));

/** `org-babel-generate-file-param`: `:file` from the block name and `:file-ext`. */
const withFileParam = (name: string | null, params: Param[]): Param[] => {
  const directory = paramText(params, "output-dir");
  const prefix = directory === null ? "" : directory.replace(/\/?$/, "/");
  if (hasParam(params, "file")) {
    return directory === null
      ? params
      : params.map((entry) =>
          entry.key === ":file" && entry.value !== null
            ? { key: ":file", value: prefix + String(entry.value) }
            : entry,
        );
  }
  const extension = paramText(params, "file-ext");
  return name !== null && extension !== null
    ? [{ key: ":file", value: `${prefix}${name}.${extension}` }, ...params]
    : params;
};

/**
 * A block's header arguments from every place Org reads them, weakest first:
 * the defaults, `header-args` properties (file, then outline), the block
 * line, then `#+HEADER:` lines.
 */
export const blockInfo = (doc: BabelDocument, block: SrcBlock): BlockInfo => {
  const { src, tree, settings } = doc;
  const name = elementName(src, block);
  const headers = affiliatedKeywords(src, block)
    .filter(({ key }) => key === "HEADER" || key === "HEADERS")
    .map(({ value }) => value);
  const params = mergeParams(
    DEFAULT_HEADER_ARGS,
    configuredDefaults(doc.config),
    ...paramsFromProperties(src, tree, settings, block.begin, block.language),
    parseHeaderArguments(block.parameters),
    ...headers.map(parseHeaderArguments),
  );
  return {
    block,
    language: block.language,
    body: blockBody(doc, block),
    params: withFileParam(name, params),
    switches: blockSwitches(src, block),
    name,
  };
};

/** Whether `offset` is under a heading marked COMMENT or, with `archived`, tagged ARCHIVE. */
export const inSkippedHeading = (
  doc: BabelDocument,
  offset: number,
  archived = false,
): boolean =>
  headlinesAt(doc.src, doc.tree, offset).some(
    (headline) => headline.commented || (archived && headline.archived),
  );

/** The first source block named `name` outside commented headings. */
export const namedSrcBlock = (
  doc: BabelDocument,
  name: string,
): SrcBlock | null =>
  srcBlocks(doc.tree).find(
    (block) =>
      elementName(doc.src, block) === name &&
      !inSkippedHeading(doc, block.begin),
  ) ?? null;
