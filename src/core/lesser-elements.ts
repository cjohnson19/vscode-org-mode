import {
  BabelCall,
  Clock,
  Comment,
  DiarySexp,
  ElementBase,
  FixedWidth,
  HorizontalRule,
  Keyword,
  LatexEnvironment,
  NodeProperty,
  OrgElement,
  Paragraph,
  Planning,
  TableRow,
} from "./element-types";
import { findIndexFrom } from "./iterate";
import {
  BLOCK_BEGIN,
  COMMENT,
  DRAWER,
  DRAWER_END,
  DUAL_KEYWORDS,
  DUAL_KEYWORD_LINE,
  FIXED_WIDTH,
  KEYWORD_PARTS,
  LATEX_BEGIN,
  NODE_PROPERTY,
  PARAGRAPH_SEPARATOR,
  PLANNING_KEYWORD,
  TABLE_RULE,
  blockEnd,
  latexEnd,
} from "./patterns";
import {
  Source,
  contentEnd,
  endsWithNewline,
  hasLine,
  skipBlank,
} from "./source";
import { timestampAt } from "./timestamp";

/** Where an element sits, in line numbers. */
export interface At {
  /** First affiliated keyword line, or `start` when there are none. */
  begin: number;
  /** First line of the element proper. */
  start: number;
  /** Line the element must end before. */
  limit: number;
}

export interface Parsed<T extends OrgElement = OrgElement> {
  node: T;
  /** Line the next sibling starts on. */
  next: number;
}

export const alone = (line: number, limit: number): At => ({
  begin: line,
  start: line,
  limit,
});

/**
 * Positions shared by every element: it runs from `at.begin` through the
 * blank lines that follow `bodyEnd`, the line after its last own line.
 */
export const frame = (
  src: Source,
  at: At,
  bodyEnd: number,
  next = skipBlank(src, bodyEnd, at.limit),
): { base: ElementBase; next: number } => ({
  next,
  base: {
    begin: src.starts[at.begin],
    end: src.starts[next],
    postAffiliated: src.starts[at.start],
    contentsBegin: null,
    contentsEnd: null,
    postBlank: next - bodyEnd,
    children: [],
  },
});

/**
 * Clock and planning lines take the blank lines after them like any element,
 * except a last line of bare whitespace with no newline, which Org leaves to
 * become a paragraph of its own.
 */
const lineFrame = (src: Source, line: number, limit: number) => {
  const next = skipBlank(src, line + 1, limit);
  const stopsShort =
    next === src.lines.length &&
    next > line + 1 &&
    !endsWithNewline(src, next - 1);
  return frame(
    src,
    alone(line, limit),
    line + 1,
    stopsShort ? next - 1 : next,
  );
};

/** Line where the run of lines matching `pattern` from `from` stops. */
const runEnd = (
  src: Source,
  from: number,
  limit: number,
  pattern: RegExp,
): number => {
  const index = findIndexFrom(
    src.lines,
    from,
    limit,
    (line) => !pattern.test(line),
  );
  return index === -1 ? limit : index;
};

/**
 * Whether `line` really ends a paragraph. A line that opens a drawer, block or
 * LaTeX environment only does when that construct is closed further down, and
 * `#+KEY[x]:` only for the keywords that take a bracketed value.
 */
const isSeparator = (src: Source, line: number, limit: number): boolean => {
  const text = src.lines[line];
  if (!PARAGRAPH_SEPARATOR.test(text)) return false;
  if (DRAWER.test(text)) return hasLine(src, line + 1, limit, DRAWER_END);
  const block = BLOCK_BEGIN.exec(text);
  if (block) return hasLine(src, line + 1, limit, blockEnd(block[1]));
  const latex = LATEX_BEGIN.exec(text);
  if (latex) return hasLine(src, line, limit, latexEnd(latex[1]));
  const bracketed = DUAL_KEYWORD_LINE.exec(text);
  if (bracketed) return DUAL_KEYWORDS.includes(bracketed[1].toUpperCase());
  return true;
};

/** `startOffset` is given when the paragraph starts mid-line, as in an item. */
export const paragraph = (
  src: Source,
  at: At,
  startOffset?: number,
): Parsed<Paragraph> => {
  const separator = findIndexFrom(
    src.lines,
    at.start + 1,
    at.limit,
    (_, line) => isSeparator(src, line, at.limit),
  );
  // Only the first line inside a drawer or block can be empty, and Org then
  // makes a paragraph of that line and the blank lines after it.
  const startsEmpty = src.lines[at.start] === "";
  const bodyEnd = startsEmpty
    ? at.start
    : separator === -1
      ? at.limit
      : separator;
  const { base, next } = frame(src, at, bodyEnd);
  const begin = startOffset ?? base.begin;
  const contentsBegin = startOffset ?? base.postAffiliated;
  return {
    next,
    node: {
      ...base,
      type: "paragraph",
      begin,
      postAffiliated: contentsBegin,
      contentsBegin,
      contentsEnd: src.starts[contentEnd(src, bodyEnd, at.start + 1)],
    },
  };
};

export const keyword = (src: Source, at: At): Parsed<Keyword> => {
  const match = KEYWORD_PARTS.exec(src.lines[at.start]);
  const { base, next } = frame(src, at, at.start + 1);
  return {
    next,
    node: {
      ...base,
      type: "keyword",
      key: (match?.[1] ?? "").toUpperCase(),
      value: (match?.[2] ?? "").trim(),
    },
  };
};

export const comment = (
  src: Source,
  line: number,
  limit: number,
): Parsed<Comment> => {
  const bodyEnd = runEnd(src, line, limit, COMMENT);
  const { base, next } = frame(src, alone(line, limit), bodyEnd);
  const value = src.lines
    .slice(line, bodyEnd)
    .map((text) => text.replace(COMMENT, ""))
    .join("\n");
  return { next, node: { ...base, type: "comment", value } };
};

export const fixedWidth = (src: Source, at: At): Parsed<FixedWidth> => {
  const bodyEnd = runEnd(src, at.start, at.limit, FIXED_WIDTH);
  const { base, next } = frame(src, at, bodyEnd);
  const value = src.lines
    .slice(at.start, bodyEnd)
    .map((text) => text.replace(/^[ \t]*: ?/, ""))
    .join("\n");
  // Org 9.7 counts from the end of the area's last line, not the start of
  // the next one, so that line's own newline adds one to post-blank.
  const ownNewline = endsWithNewline(src, bodyEnd - 1) ? 1 : 0;
  const postBlank = base.postBlank + ownNewline;
  return { next, node: { ...base, type: "fixed-width", postBlank, value } };
};

export const horizontalRule = (src: Source, at: At): Parsed<HorizontalRule> => {
  const { base, next } = frame(src, at, at.start + 1);
  return { next, node: { ...base, type: "horizontal-rule" } };
};

/**
 * Org's own parser runs a call without brackets, like `#+CALL: name`, on
 * through the following line. That is a bug there and is not reproduced.
 */
export const babelCall = (src: Source, at: At): Parsed<BabelCall> => {
  const text = src.lines[at.start];
  const { base, next } = frame(src, at, at.start + 1);
  const value = text.slice(text.indexOf(":") + 1).trim();
  return { next, node: { ...base, type: "babel-call", value } };
};

export const diarySexp = (src: Source, at: At): Parsed<DiarySexp> => {
  const { base, next } = frame(src, at, at.start + 1);
  return {
    next,
    node: { ...base, type: "diary-sexp", value: src.lines[at.start] },
  };
};

export const latexEnvironment = (
  src: Source,
  at: At,
): Parsed<LatexEnvironment | Paragraph> => {
  const name = LATEX_BEGIN.exec(src.lines[at.start])?.[1] ?? "";
  const closing = latexEnd(name);
  const end = findIndexFrom(src.lines, at.start, at.limit, (line) =>
    closing.test(line),
  );
  if (end === -1) return paragraph(src, at);
  const { base, next } = frame(src, at, end + 1);
  return { next, node: { ...base, type: "latex-environment" } };
};

export const planning = (
  src: Source,
  line: number,
  limit: number,
): Parsed<Planning> => {
  const text = src.lines[line];
  const { base, next } = lineFrame(src, line, limit);
  const stamps = [...text.matchAll(PLANNING_KEYWORD)].reduce(
    (found, match) => ({
      ...found,
      [match[1]]: timestampAt(
        text.slice((match.index ?? 0) + match[0].length),
      ),
    }),
    {} as Record<string, string | null>,
  );
  return {
    next,
    node: {
      ...base,
      type: "planning",
      scheduled: stamps["SCHEDULED:"] ?? null,
      deadline: stamps["DEADLINE:"] ?? null,
      closed: stamps["CLOSED:"] ?? null,
    },
  };
};

export const clock = (
  src: Source,
  line: number,
  limit: number,
): Parsed<Clock> => {
  const afterKeyword = src.lines[line].replace(/^[ \t]*CLOCK:[ \t]*/i, "");
  const arrow = afterKeyword.indexOf("=> ");
  const afterArrow = arrow === -1 ? "" : afterKeyword.slice(arrow + 3);
  const duration = /^[ \t]*(\S+)[ \t]*$/.exec(afterArrow)?.[1] ?? null;
  const { base, next } = lineFrame(src, line, limit);
  return {
    next,
    node: {
      ...base,
      type: "clock",
      value: timestampAt(afterKeyword),
      duration,
      status: duration === null ? "running" : "closed",
    },
  };
};

export const nodeProperty = (src: Source, line: number): NodeProperty => {
  const match = NODE_PROPERTY.exec(src.lines[line]);
  return {
    type: "node-property",
    begin: src.starts[line],
    end: src.starts[line + 1],
    postAffiliated: src.starts[line],
    contentsBegin: null,
    contentsEnd: null,
    postBlank: 0,
    children: [],
    key: match?.[1] ?? "",
    value: match?.[2] ?? "",
  };
};

export const tableRow = (src: Source, line: number): TableRow => {
  const text = src.lines[line];
  const begin = src.starts[line];
  const isRule = TABLE_RULE.test(text);
  return {
    type: "table-row",
    begin,
    end: src.starts[line + 1],
    postAffiliated: begin,
    contentsBegin: isRule ? null : begin + text.indexOf("|") + 1,
    contentsEnd: isRule ? null : begin + text.replace(/[ \t]+$/, "").length,
    postBlank: 0,
    children: [],
    rowType: isRule ? "rule" : "standard",
  };
};

const SRC_BEGIN = new RegExp(
  String.raw`^[ \t]*#\+BEGIN_SRC(?: +(\S+))?` +
    String.raw`((?: +(?:-(?:l ".+"|[ikr])|[-+]n(?: *[0-9]+)?))+)?(.*)[ \t]*$`,
  "i",
);
const EXPORT_BEGIN = /^[ \t]*#\+BEGIN_EXPORT(?:[ \t]+(\S+))?[ \t]*$/i;

/** A block whose body is not parsed as elements; `end` is its `#+END_` line. */
export const lesserBlock = (
  src: Source,
  at: At,
  end: number,
  name: "COMMENT" | "EXAMPLE" | "EXPORT" | "SRC" | "VERSE",
): Parsed => {
  const { base, next } = frame(src, at, end + 1);
  const text = src.lines[at.start];
  switch (name) {
    case "COMMENT":
      return { next, node: { ...base, type: "comment-block" } };
    case "EXAMPLE":
      return { next, node: { ...base, type: "example-block" } };
    case "EXPORT":
      return {
        next,
        node: {
          ...base,
          type: "export-block",
          backend: EXPORT_BEGIN.exec(text)?.[1]?.toUpperCase() ?? null,
        },
      };
    case "SRC": {
      const match = SRC_BEGIN.exec(text);
      return {
        next,
        node: {
          ...base,
          type: "src-block",
          language: match?.[1] ?? null,
          parameters: match?.[3]?.trim() || null,
        },
      };
    }
    case "VERSE":
      return {
        next,
        node: {
          ...base,
          type: "verse-block",
          contentsBegin: src.starts[at.start + 1],
          contentsEnd: src.starts[end],
        },
      };
  }
};
