import {
  ElementType,
  FootnoteDefinition,
  Item,
  OrgElement,
  PlainList,
  PropertyDrawer,
  Table,
} from "./element-types";
import { findIndexFrom, iterate, unfold } from "./iterate";
import {
  At,
  Parsed,
  alone,
  babelCall,
  clock,
  comment,
  diarySexp,
  fixedWidth,
  frame,
  horizontalRule,
  keyword,
  latexEnvironment,
  lesserBlock,
  nodeProperty,
  paragraph,
  planning,
  tableRow,
} from "./lesser-elements";
import { ListStructure, listStructure } from "./list-structure";
import {
  AFFILIATED,
  BABEL_CALL,
  BLOCK_BEGIN,
  CLOCK,
  CLOCK_PREFIX,
  COMMENT,
  DIARY_SEXP,
  DRAWER,
  DRAWER_END,
  DYNAMIC_BLOCK,
  DYNAMIC_BLOCK_END,
  FIXED_WIDTH,
  FOOTNOTE_DEFINITION,
  FULL_ITEM,
  HEADLINE,
  HORIZONTAL_RULE,
  ITEM,
  ITEM_PREFIX,
  KEYWORD,
  LATEX_BEGIN,
  PLANNING,
  PROPERTIES,
  PROPERTY_LINE,
  TABLE,
  TABLE_EL_END,
  TABLE_EL_RULE,
  TABLE_END,
  TBLFM,
  blockEnd,
} from "./patterns";
import {
  Source,
  contentEnd,
  endsWithNewline,
  isBlank,
  skipBlank,
} from "./source";

/**
 * What the previous sibling allows next, as in org-element--next-mode: a
 * planning line only directly under a headline, a property drawer only after
 * that, and at the top of a file only after comments.
 */
export type Mode = "planning" | "property-drawer" | "top-comment" | null;

const nextMode = (mode: Mode, type: ElementType): Mode =>
  (mode === "planning" && type === "planning") ||
  (mode === "top-comment" && type === "comment")
    ? "property-drawer"
    : null;

const CHECKBOXES: Record<string, Item["checkbox"]> = {
  "[ ]": "off",
  "[X]": "on",
  "[-]": "trans",
};

export function parseElements(
  src: Source,
  from: number,
  limit: number,
  mode: Mode,
  structure?: ListStructure,
): OrgElement[] {
  return unfold({ line: from, mode }, (state) => {
    if (state.line >= limit) return undefined;
    const { node, next } = elementAt(
      src,
      state.line,
      limit,
      state.mode,
      structure,
    );
    return [
      node,
      {
        line: Math.max(next, state.line + 1),
        mode: nextMode(state.mode, node.type),
      },
    ];
  });
}

/** Contents that may start mid-line, after a bullet or a footnote label. */
const parseContents = (
  src: Source,
  line: number,
  offset: number,
  limit: number,
  structure?: ListStructure,
): OrgElement[] => {
  if (offset === src.starts[line]) {
    return parseElements(src, line, limit, null, structure);
  }
  const first = paragraph(src, alone(line, limit), offset);
  return [
    first.node,
    ...parseElements(src, first.next, limit, null, structure),
  ];
};

/**
 * Line the element proper starts on, past any affiliated keywords. Keywords
 * with nothing to attach to are not affiliated, so `line` itself is returned.
 */
const skipAffiliated = (src: Source, line: number, limit: number): number => {
  const after = findIndexFrom(
    src.lines,
    line,
    limit,
    (text) => !AFFILIATED.test(text),
  );
  const start = after === -1 ? limit : after;
  const text = src.lines[start];
  const orphaned =
    text === undefined ||
    isBlank(text) ||
    COMMENT.test(text) ||
    CLOCK_PREFIX.test(text) ||
    HEADLINE.test(text);
  return orphaned ? line : start;
};

const propertyDrawerAllowed = (
  src: Source,
  line: number,
  mode: Mode,
): boolean => {
  const previous: string | undefined = src.lines[line - 1];
  if (mode === "planning") return previous?.startsWith("*") ?? false;
  if (mode === null) return false;
  return (
    previous === undefined ||
    !isBlank(previous) ||
    skipBlank(src, 0, line) === line
  );
};

/** The `:END:` line of the property drawer opening at `line`, or -1. */
const propertyDrawerEnd = (
  src: Source,
  line: number,
  limit: number,
): number => {
  if (!PROPERTIES.test(src.lines[line])) return -1;
  const stop = findIndexFrom(
    src.lines,
    line + 1,
    limit,
    (text) => DRAWER_END.test(text) || !PROPERTY_LINE.test(text),
  );
  return stop !== -1 && DRAWER_END.test(src.lines[stop]) ? stop : -1;
};

const propertyDrawer = (
  src: Source,
  line: number,
  end: number,
  limit: number,
): Parsed<PropertyDrawer> => {
  const { base, next } = frame(src, alone(line, limit), end + 1);
  const properties = Array.from({ length: end - line - 1 }, (_, index) =>
    nodeProperty(src, line + 1 + index),
  );
  return {
    next,
    node: {
      ...base,
      type: "property-drawer",
      contentsBegin: properties.length > 0 ? src.starts[line + 1] : null,
      contentsEnd: properties.length > 0 ? src.starts[end] : null,
      children: properties,
    },
  };
};

/** An opening line, elements as contents, and a closing line at `end`. */
const container = (src: Source, at: At, end: number) => {
  const { base, next } = frame(src, at, end + 1);
  const hasContents = at.start + 1 < end;
  return {
    next,
    base: {
      ...base,
      contentsBegin: hasContents ? src.starts[at.start + 1] : null,
      contentsEnd: hasContents ? src.starts[end] : null,
      children: hasContents ? parseElements(src, at.start + 1, end, null) : [],
    },
  };
};

const closingLine = (src: Source, at: At, pattern: RegExp): number =>
  findIndexFrom(src.lines, at.start + 1, at.limit, (text) =>
    pattern.test(text),
  );

const drawer = (src: Source, at: At): Parsed => {
  const end = closingLine(src, at, DRAWER_END);
  if (end === -1) return paragraph(src, at);
  const { base, next } = container(src, at, end);
  const name = DRAWER.exec(src.lines[at.start])?.[1] ?? "";
  return { next, node: { ...base, type: "drawer", name } };
};

const dynamicBlock = (src: Source, at: At): Parsed => {
  const end = closingLine(src, at, DYNAMIC_BLOCK_END);
  if (end === -1) return paragraph(src, at);
  const { base, next } = container(src, at, end);
  const match = DYNAMIC_BLOCK.exec(src.lines[at.start]);
  return {
    next,
    node: {
      ...base,
      type: "dynamic-block",
      blockName: match?.[1] ?? "",
      arguments: match?.[2] ?? null,
    },
  };
};

const block = (src: Source, at: At): Parsed => {
  const text = src.lines[at.start];
  const name = BLOCK_BEGIN.exec(text)?.[1] ?? "";
  const end = closingLine(src, at, blockEnd(name));
  if (end === -1) return paragraph(src, at);
  const kind = name.toUpperCase();
  switch (kind) {
    case "COMMENT":
    case "EXAMPLE":
    case "EXPORT":
    case "SRC":
    case "VERSE":
      return lesserBlock(src, at, end, kind);
  }
  const { base, next } = container(src, at, end);
  if (kind === "CENTER") {
    return { next, node: { ...base, type: "center-block" } };
  }
  if (kind === "QUOTE") {
    return { next, node: { ...base, type: "quote-block" } };
  }
  const parameters = text.replace(BLOCK_BEGIN, "").trim();
  return {
    next,
    node: {
      ...base,
      type: "special-block",
      blockType: name,
      parameters: parameters || null,
    },
  };
};

/**
 * A footnote definition runs to the next definition, the next headline, or two
 * blank lines. Keywords affiliated with the next definition are left to it.
 */
const footnoteEnd = (src: Source, at: At): number => {
  const stop = findIndexFrom(
    src.lines,
    at.start + 1,
    at.limit,
    (text, line) =>
      HEADLINE.test(text) ||
      FOOTNOTE_DEFINITION.test(text) ||
      (isBlank(text) &&
        line + 2 <= at.limit &&
        isBlank(src.lines[line + 1]) &&
        endsWithNewline(src, line + 1)),
  );
  if (stop === -1) return at.limit;
  if (isBlank(src.lines[stop])) return skipBlank(src, stop, at.limit);
  if (HEADLINE.test(src.lines[stop])) return stop;
  return iterate(stop, (line) =>
    line - 1 > at.start && AFFILIATED.test(src.lines[line - 1])
      ? line - 1
      : undefined,
  );
};

/** First non-blank position from `offset` on `line`, up to line `limit`. */
const contentsStart = (
  src: Source,
  line: number,
  offset: number,
  limit: number,
): { line: number; offset: number } | null => {
  const rest = src.lines[line].slice(offset - src.starts[line]);
  const inline = rest.search(/[^ \t]/);
  if (inline !== -1) return { line, offset: offset + inline };
  const below = skipBlank(src, line + 1, limit);
  return below < limit ? { line: below, offset: src.starts[below] } : null;
};

const footnoteDefinition = (
  src: Source,
  at: At,
): Parsed<FootnoteDefinition> => {
  const text = src.lines[at.start];
  const end = footnoteEnd(src, at);
  const bodyEnd = contentEnd(src, end, at.start + 1);
  const start = contentsStart(
    src,
    at.start,
    src.starts[at.start] + text.indexOf("]") + 1,
    end,
  );
  return {
    next: end,
    node: {
      type: "footnote-definition",
      begin: src.starts[at.begin],
      end: src.starts[end],
      postAffiliated: src.starts[at.start],
      contentsBegin: start ? start.offset : null,
      contentsEnd: start ? src.starts[bodyEnd] : null,
      postBlank: end - bodyEnd,
      children: start
        ? parseContents(src, start.line, start.offset, bodyEnd)
        : [],
      label: FOOTNOTE_DEFINITION.exec(text)?.[1] ?? "",
    },
  };
};

const counterValue = (counter: string | undefined): number | null => {
  if (counter === undefined) return null;
  return /[A-Za-z]/.test(counter)
    ? counter.toUpperCase().charCodeAt(0) - 64
    : parseInt(counter, 10);
};

const item = (
  src: Source,
  structure: ListStructure,
  line: number,
  limit: number,
): Parsed<Item> => {
  const text = src.lines[line];
  const entry = structure.get(line);
  const end = Math.min(limit, entry?.end ?? line + 1);
  const match = FULL_ITEM.exec(text);
  const bullet = match?.[1] ?? "";
  // "1. tag :: text" has no tag: only unordered items are descriptive.
  const metadataLength =
    match?.[4] !== undefined && /[.)]/.test(bullet)
      ? (ITEM_PREFIX.exec(text)?.[0].length ?? 0)
      : (match?.[0].length ?? 0);
  const start = contentsStart(
    src,
    line,
    src.starts[line] + metadataLength,
    end,
  );
  const bodyEnd = contentEnd(src, end, line + 1);
  return {
    next: end,
    node: {
      type: "item",
      begin: src.starts[line],
      end: src.starts[end],
      postAffiliated: src.starts[line],
      contentsBegin: start ? start.offset : null,
      contentsEnd: start ? src.starts[bodyEnd] : null,
      postBlank: end - (start ? bodyEnd : line),
      children: start
        ? parseContents(src, start.line, start.offset, bodyEnd, structure)
        : [],
      bullet,
      checkbox: CHECKBOXES[match?.[3] ?? ""] ?? null,
      counter: counterValue(match?.[2]),
      tag: entry?.tag ?? null,
    },
  };
};

const plainList = (
  src: Source,
  at: At,
  inherited?: ListStructure,
): Parsed<PlainList> => {
  const structure = inherited?.has(at.start)
    ? inherited
    : listStructure(src, at.start, at.limit);
  const first = structure.get(at.start);
  const lastSiblingEnd = iterate(first?.end ?? at.start + 1, (line) => {
    const sibling = structure.get(line);
    return sibling && sibling.indent === first?.indent
      ? sibling.end
      : undefined;
  });
  const bodyEnd = contentEnd(src, lastSiblingEnd, at.start + 1);
  const { base, next } = frame(src, at, bodyEnd);
  const items = unfold(at.start, (line) => {
    if (line >= bodyEnd || !structure.has(line)) return undefined;
    const parsed = item(src, structure, line, bodyEnd);
    return [parsed.node, Math.max(parsed.next, line + 1)];
  });
  const listType = /^[ \t]*[A-Za-z0-9]/.test(src.lines[at.start])
    ? "ordered"
    : first?.tag != null
      ? "descriptive"
      : "unordered";
  return {
    next,
    node: {
      ...base,
      type: "plain-list",
      contentsBegin: base.postAffiliated,
      contentsEnd: src.starts[bodyEnd],
      children: items,
      listType,
    },
  };
};

/** A table.el table opens and closes with a `+---+` rule around other lines. */
const startsTableEl = (src: Source, line: number, limit: number): boolean => {
  if (!TABLE_EL_RULE.test(src.lines[line]) || line + 1 >= limit) return false;
  const stop = findIndexFrom(src.lines, line + 1, limit, (text) =>
    TABLE_EL_END.test(text),
  );
  if (stop === line + 1) return false;
  return TABLE_EL_RULE.test(src.lines[(stop === -1 ? limit : stop) - 1]);
};

const table = (src: Source, at: At): Parsed<Table> => {
  const isOrg = TABLE.test(src.lines[at.start]);
  const ending = isOrg ? TABLE_END : TABLE_EL_END;
  const stop = findIndexFrom(src.lines, at.start, at.limit, (text) =>
    ending.test(text),
  );
  const tableEnd = stop === -1 ? at.limit : stop;
  // Org reads formula lines without looking at the limit, so a table at the
  // end of a list item or block also owns the `#+TBLFM:` lines just outside it.
  const formulaEnd = findIndexFrom(
    src.lines,
    tableEnd,
    src.lines.length,
    (text) => !TBLFM.test(text),
  );
  const bodyEnd = formulaEnd === -1 ? src.lines.length : formulaEnd;
  const { base, next } = frame(
    src,
    at,
    bodyEnd,
    skipBlank(src, bodyEnd, Math.max(at.limit, bodyEnd)),
  );
  return {
    next,
    node: {
      ...base,
      type: "table",
      contentsBegin: isOrg ? base.postAffiliated : null,
      contentsEnd: isOrg ? src.starts[tableEnd] : null,
      children: isOrg
        ? Array.from({ length: tableEnd - at.start }, (_, index) =>
            tableRow(src, at.start + index),
          )
        : [],
      tableType: isOrg ? "org" : "table.el",
      tblfm: src.lines
        .slice(tableEnd, bodyEnd)
        .map((text) => TBLFM.exec(text)?.[1] ?? ""),
    },
  };
};

/** Port of org-element--current-element; the order of the tests is Org's. */
function elementAt(
  src: Source,
  line: number,
  limit: number,
  mode: Mode,
  structure?: ListStructure,
): Parsed {
  const text = src.lines[line];
  if (COMMENT.test(text)) return comment(src, line, limit);

  const underHeadline = src.lines[line - 1]?.startsWith("*") ?? false;
  if (mode === "planning" && underHeadline && PLANNING.test(text)) {
    return planning(src, line, limit);
  }
  if (propertyDrawerAllowed(src, line, mode)) {
    const end = propertyDrawerEnd(src, line, limit);
    if (end !== -1) return propertyDrawer(src, line, end, limit);
  }
  if (CLOCK.test(text)) return clock(src, line, limit);

  const start = skipAffiliated(src, line, limit);
  if (start >= limit) return keyword(src, alone(line, limit));
  const at: At = { begin: line, start, limit };
  const first = src.lines[start];

  if (LATEX_BEGIN.test(first)) return latexEnvironment(src, at);
  if (DRAWER.test(first)) return drawer(src, at);
  if (FIXED_WIDTH.test(first)) return fixedWidth(src, at);
  if (DYNAMIC_BLOCK.test(first)) return dynamicBlock(src, at);
  if (BLOCK_BEGIN.test(first)) return block(src, at);
  if (BABEL_CALL.test(first)) return babelCall(src, at);
  if (KEYWORD.test(first)) return keyword(src, at);
  if (FOOTNOTE_DEFINITION.test(first)) return footnoteDefinition(src, at);
  if (HORIZONTAL_RULE.test(first)) return horizontalRule(src, at);
  if (DIARY_SEXP.test(first)) return diarySexp(src, at);
  if (TABLE.test(first) || startsTableEl(src, start, limit)) {
    return table(src, at);
  }
  if (ITEM.test(first)) return plainList(src, at, structure);
  return paragraph(src, at);
}
