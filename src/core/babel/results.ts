import { TextChange } from "../edit";
import { lastTextLine } from "../element-lines";
import { ElementType, OrgElement, SrcBlock } from "../element-types";
import { elementPathAt } from "../entry";
import { findIndexFrom, findLastIndexBefore } from "../iterate";
import { escapeRegExp } from "../patterns";
import { Source, indentation, isBlank, lineAt } from "../source";
import {
  BabelDocument,
  BlockInfo,
  beginLine,
  endLine,
  escapeCode,
} from "./blocks";
import { hasParam, paramText } from "./header-args";
import { alignLeadingTable, formatTable, tableRows } from "./table";
import { BabelValue, displayText, isList, lispText } from "./values";

/** `#+RESULTS:` with nothing after it, a cache hash allowed. */
const EMPTY_RESULTS = /^[ \t]*#\+results(?:\[(?:\(.*\) )?[0-9a-f]+\])?:[ \t]*$/i;
const ANY_RESULTS = /^[ \t]*#\+results(?:\[(?:\(.*\) )?[0-9a-f]+\])?:/i;

/** A line that is nothing but a bracket link, which is what a file result looks like. */
const LINK_LINE = /^[ \t]*\[\[(?:[^\][\\]|\\(?:\\\\)*[\][]|\\+[^\][])+\](?:\[[\s\S]+?\])?\][ \t]*$/;

/** What `org-babel-result-end` accepts as the body of a result. */
const RESULT_TYPES: ReadonlySet<ElementType> = new Set<ElementType>([
  "drawer",
  "example-block",
  "export-block",
  "fixed-width",
  "special-block",
  "src-block",
  "item",
  "plain-list",
  "table",
  "latex-environment",
]);

const indentOf = (line: string): string => /^[ \t]*/.exec(line)?.[0] ?? "";

const lineStart = (src: Source, line: number): number =>
  line < src.lines.length ? src.starts[line] : src.text.length;

/** `org-babel-find-named-result`: the line of the `#+RESULTS: name` keyword. */
const namedResultLine = (doc: BabelDocument, name: string): number | null => {
  const pattern = new RegExp(
    `^[ \\t]*#\\+results.*?:[ \\t]*${escapeRegExp(name)}[ \\t]*$`,
    "i",
  );
  const line = doc.src.lines.findIndex((text, index) => {
    if (!pattern.test(text)) return false;
    const offset = doc.src.starts[index];
    const path = elementPathAt(doc.src, doc.tree, offset);
    return (
      path[path.length - 1].type === "keyword" ||
      path.some((element) => element.begin <= offset && offset < element.postAffiliated)
    );
  });
  return line === -1 ? null : line;
};

const parentOf = (doc: BabelDocument, element: OrgElement): OrgElement => {
  const path = elementPathAt(doc.src, doc.tree, element.postAffiliated);
  return path[path.indexOf(element) - 1] ?? doc.tree;
};

/** The empty `#+RESULTS:` line of the element right below an unnamed block. */
const anonymousResultLine = (
  doc: BabelDocument,
  block: SrcBlock,
): number | null => {
  const siblings = parentOf(doc, block).children;
  const next = siblings[siblings.indexOf(block) + 1];
  if (next === undefined) return null;
  const from = lineAt(doc.src, next.begin);
  const line = findIndexFrom(
    doc.src.lines,
    from,
    lineAt(doc.src, next.postAffiliated) + 1,
    (text) => EMPTY_RESULTS.test(text),
  );
  return line === -1 ? null : line;
};

/** `org-babel-where-is-src-block-result`: the line of a block's results keyword. */
export const resultLine = (doc: BabelDocument, info: BlockInfo): number | null =>
  info.name === null
    ? anonymousResultLine(doc, info.block)
    : namedResultLine(doc, info.name);

/** `org-babel-result-end` for a result that would start on `line`. */
const resultEnd = (doc: BabelDocument, line: number): number => {
  const { src } = doc;
  if (line >= src.lines.length) return src.text.length;
  const text = src.lines[line];
  if (isBlank(text)) return src.starts[line];
  if (LINK_LINE.test(text)) return lineStart(src, line + 1);
  const offset = src.starts[line];
  const element = elementPathAt(src, doc.tree, offset).find(
    (candidate) => candidate.postAffiliated === offset,
  );
  return element && RESULT_TYPES.has(element.type)
    ? lineStart(src, lastTextLine(src, element) + 1)
    : offset;
};

/** `org-babel-result-to-file`. */
export const fileLink = (file: string, description: string | null): string =>
  `[[file:${file}]${description === null ? "" : `[${description}]`}]`;

const fileDescription = (info: BlockInfo, result: string): string | null =>
  hasParam(info.params, "file-desc")
    ? (paramText(info.params, "file-desc") ?? result)
    : null;

const withFinalNewline = (text: string): string =>
  text.trim() !== "" && !text.endsWith("\n") ? `${text}\n` : text;

const linesOf = (text: string): string[] => text.replace(/\n$/, "").split("\n");

const listItem = (entry: BabelValue): string =>
  typeof entry === "string"
    ? entry
    : isList(entry)
      ? entry
          .map((part) => (typeof part === "string" ? part : lispText(part)))
          .join("\n  ")
      : lispText(entry);

/** A result written as an unordered list, one item per line or list element. */
const listText = (result: string | BabelValue[]): string => {
  const items = isList(result)
    ? result.map(listItem)
    : result.split("\n").filter((line) => line !== "");
  return `${items.map((item) => `- ${item}`).join("\n").trim()}\n`;
};

/** `org-babel-min-lines-for-block-output`. */
const DEFAULT_MIN_BLOCK_LINES = 10;

/** `org-babel-examplify-region`: `: ` lines for short output, an example block for long. */
const examplify = (text: string, switches: string, minBlockLines: number): string => {
  if (text === "") return "";
  const lines = linesOf(text);
  return lines.length < minBlockLines
    ? `${lines.map((line) => `: ${line}`).join("\n")}\n`
    : `#+begin_example${switches}\n${escapeCode(text)}#+end_example\n`;
};

interface Wrapper {
  open: string;
  close: string;
  escape: boolean;
}

const wrapperOf = (
  info: BlockInfo,
  params: string[],
  switches: string,
): Wrapper | null => {
  if (hasParam(info.params, "wrap")) {
    const full = paramText(info.params, "wrap") ?? "results";
    const type = full.split(/\s+/)[0];
    return {
      open: `#+begin_${full}`,
      close: `#+end_${type}`,
      escape: /^(?:export|example|src)$/i.test(type),
    };
  }
  if (params.includes("html")) {
    return { open: "#+begin_export html", close: "#+end_export", escape: true };
  }
  if (params.includes("latex")) {
    return { open: "#+begin_export latex", close: "#+end_export", escape: true };
  }
  if (params.includes("org")) {
    return { open: "#+begin_src org", close: "#+end_src", escape: true };
  }
  if (params.includes("code")) {
    return {
      open: `#+begin_src ${info.language ?? "none"}${switches}`,
      close: "#+end_src",
      escape: true,
    };
  }
  if (params.includes("raw")) return null;
  if (params.includes("drawer") || params.includes("wrap")) {
    return { open: ":results:", close: ":end:", escape: false };
  }
  return null;
};

const alignsTable = (info: BlockInfo, params: string[]): boolean =>
  !hasParam(info.params, "wrap") &&
  !params.includes("html") &&
  !params.includes("latex") &&
  (params.includes("org") ||
    (!params.includes("code") &&
      (params.includes("raw") || params.includes("drawer") || params.includes("wrap"))));

const isPlain = (info: BlockInfo, params: string[]): boolean =>
  !hasParam(info.params, "wrap") &&
  !["html", "latex", "org", "code", "raw", "drawer", "wrap"].some((word) =>
    params.includes(word),
  );

/** The text `org-babel-insert-result` writes below the results keyword. */
const resultText = (
  doc: BabelDocument,
  info: BlockInfo,
  result: string | BabelValue[] | null,
  params: string[],
): string => {
  if (result === null) return "";
  const asList = params.includes("list");
  const raw = asList
    ? listText(result)
    : isList(result)
      ? `${formatTable(tableRows(result)).join("\n")}\n`
      : result;
  const switchesParam = paramText(info.params, "results_switches");
  const switches = switchesParam ? ` ${switchesParam}` : "";
  if (isPlain(info, params)) {
    // Org only spares lists from this, so `:results list` on plain text
    // comes out as fixed-width lines that hold the list.
    return isList(result) || params.includes("file")
      ? raw
      : examplify(
          raw,
          switches,
          doc.config.get("babel.minLinesForBlockOutput", DEFAULT_MIN_BLOCK_LINES),
        );
  }
  const aligned =
    alignsTable(info, params) && raw !== ""
      ? `${alignLeadingTable(linesOf(raw)).join("\n")}\n`
      : raw;
  const wrapper = wrapperOf(info, params, switches);
  return wrapper === null
    ? aligned
    : `${wrapper.open}\n${wrapper.escape ? escapeCode(aligned) : aligned}${wrapper.close}\n`;
};

/** `indent-rigidly`: every line with text moves right by `columns`. */
const indented = (text: string, columns: number): string =>
  columns === 0
    ? text
    : text.replace(/^(?=[^\n])/gm, " ".repeat(columns));

export interface InsertedResult {
  changes: TextChange[];
  message: string;
}

const completionMessage = (result: unknown, params: string[]): string => {
  if (result !== null) return "Code block evaluation complete.";
  return params.includes("value")
    ? "Code block returned no value."
    : "Code block produced no output.";
};

/**
 * `org-babel-insert-result`: writes `result` under the block's `#+RESULTS:`
 * keyword, which is added below the block when it has none, in the form the
 * words of `:results` in `params` ask for.
 */
export const insertResult = (
  doc: BabelDocument,
  info: BlockInfo,
  result: BabelValue,
  params: string[],
): InsertedResult => {
  const { src } = doc;
  const normal: string | BabelValue[] | null =
    typeof result === "string"
      ? params.includes("file")
        ? fileLink(result, fileDescription(info, result))
        : result
      : isList(result)
        ? result
        : result === null
          ? null
          : displayText(result);
  if (params.includes("silent")) {
    return { changes: [], message: normal === null ? "nil" : lispText(normal) };
  }
  const message = completionMessage(normal, params);
  const text =
    typeof normal === "string"
      ? resultText(doc, info, withFinalNewline(normal), params)
      : resultText(doc, info, normal, params);
  const keeps = isList(normal) && params.includes("append");
  const existing = resultLine(doc, info);
  if (existing === null) {
    const after = endLine(src, info.block) + 1;
    const at = lineStart(src, after);
    const indent = indentOf(src.lines[beginLine(src, info.block)]);
    const keyword = `${indent}#+RESULTS:${info.name === null ? "" : ` ${info.name}`}\n`;
    const body = keeps ? text : indented(text, indentation(indent));
    const opening = after >= src.lines.length && !src.text.endsWith("\n") ? "\n\n" : "\n";
    const closing = after < src.lines.length && !isBlank(src.lines[after]) ? "\n" : "";
    return {
      changes: [{ start: at, end: at, text: opening + keyword + body + closing }],
      message,
    };
  }
  const body = keeps
    ? text
    : indented(text, indentation(src.lines[existing]));
  const first = existing + 1;
  const begin = lineStart(src, first);
  const newline = first >= src.lines.length && !src.text.endsWith("\n") ? "\n" : "";
  const end = resultEnd(doc, first);
  const change: TextChange = params.includes("replace")
    ? { start: begin, end, text: newline + body }
    : params.includes("append")
      ? { start: end, end, text: newline + body }
      : { start: begin, end: begin, text: newline + body };
  return {
    changes: change.start === change.end && change.text === "" ? [] : [change],
    message,
  };
};

/** `org-babel-remove-result`: takes away a block's results keyword and what it holds. */
export const removeResult = (
  doc: BabelDocument,
  info: BlockInfo,
): TextChange[] => {
  const { src } = doc;
  const line = resultLine(doc, info);
  if (line === null || !ANY_RESULTS.test(src.lines[line])) return [];
  const previous = findLastIndexBefore(src.lines, line, 0, (text) => !isBlank(text));
  const start = lineStart(src, previous + 1);
  const end = resultEnd(doc, line + 1);
  return [{ start, end, text: "" }];
};
