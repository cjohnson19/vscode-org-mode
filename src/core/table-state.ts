import {
  CommandContext,
  CoreCommand,
  EditResult,
  TextChange,
  minimalChange,
} from "./edit";
import { elementPathAt } from "./entry";
import { findIndexFrom, findLastIndexBefore, matchAll } from "./iterate";
import { TABLE } from "./patterns";
import { Source, endsWithNewline, lineAt } from "./source";
import { TableOptions, alignLines, isRule } from "./table";

// The table commands follow org-table.el function by function. Each one is a
// step from one TableState to the next, so that a command which Org builds
// from others (TAB re-aligns, then moves, then may add a row) is built the
// same way here and lands the cursor where Org leaves point.

export interface Point {
  /** Index into the table's lines; one before or after is the neighboring line of the text. */
  line: number;
  column: number;
}

export interface Options extends TableOptions {
  tabJumpsOverRules: boolean;
}

export interface TableState {
  lines: string[];
  /**
   * The last line is the end of the text, with no newline after it. Org
   * leaves that as it is until it rewrites the line or adds one below it.
   */
  open: boolean;
  /**
   * Org's `org-table-may-need-update`: the text changed since the table was
   * last aligned. A new row is only aligned when this is set; otherwise it
   * keeps the shape of the row it was made from.
   */
  stale: boolean;
  point: Point;
  /** The `#+TBLFM:` lines under the table. */
  formulas: string[];
  /** The lines of the text just above and below the table. */
  above?: string;
  below?: string;
  options: Options;
  message?: string;
  /** Set where Org signals an error: the steps that follow are skipped. */
  stopped?: boolean;
}

/** The lines of the text a command replaces. */
export interface Block {
  first: number;
  count: number;
}

export type Step = (state: TableState) => TableState;

const FORMULA_LINE = /^[ \t]*#\+tblfm:/i;
export const DATA_LINE = /^[ \t]*\|(?!-)/;

export const run =
  (...steps: Step[]): Step =>
  (state) =>
    steps.reduce(
      (current, step) => (current.stopped ? current : step(current)),
      state,
    );

export const stop = (state: TableState, message: string): TableState => ({
  ...state,
  message,
  stopped: true,
});

export const optionsOf = ({ config }: CommandContext): Options => ({
  numberFraction: config.get("tableNumberFraction", 0.5),
  descriptiveLinks: config.get("descriptiveLinks", false),
  tabJumpsOverRules: config.get("tableTabJumpsOverHlines", true),
});

/** The line and column of `offset`; past the last newline that is a line of its own. */
export const pointAt = (src: Source, offset: number): Point => {
  const line = lineAt(src, offset);
  const column = offset - src.starts[line];
  return src.lines.length > 0 && column <= src.lines[line].length
    ? { line, column }
    : { line: src.lines.length, column: 0 };
};

/** The run of table lines around `line`, which is how Org finds a table's limits. */
export const tableBlock = (src: Source, from: number, to = from): Block => {
  const isOther = (text: string): boolean => !TABLE.test(text);
  const before = findLastIndexBefore(src.lines, from, 0, isOther);
  const after = findIndexFrom(src.lines, to + 1, src.lines.length, isOther);
  const end = after === -1 ? src.lines.length : after;
  return { first: before + 1, count: end - before - 1 };
};

export const stateOf = (
  ctx: CommandContext,
  block: Block,
  lines: string[],
  point: Point,
): TableState => {
  const { src } = ctx;
  const end = block.first + block.count;
  const afterFormulas = findIndexFrom(
    src.lines,
    end,
    src.lines.length,
    (text) => !FORMULA_LINE.test(text),
  );
  return {
    lines,
    open: block.count > 0 && !endsWithNewline(src, end - 1),
    stale: true,
    point,
    formulas: src.lines.slice(
      end,
      afterFormulas === -1 ? src.lines.length : afterFormulas,
    ),
    above: src.lines[block.first - 1],
    below: src.lines[end],
    options: optionsOf(ctx),
  };
};

interface TableAtCursor {
  block: Block;
  state: TableState;
}

/** The table the cursor is in, by `org-at-table-p`: on a table line of an Org table. */
export const tableAt = (ctx: CommandContext): TableAtCursor | undefined => {
  const { src, tree, cursor } = ctx;
  const { line, column } = pointAt(src, cursor);
  if (line >= src.lines.length || !TABLE.test(src.lines[line])) return undefined;
  const inOrgTable = elementPathAt(src, tree, src.starts[line]).some(
    (element) => element.type === "table" && element.tableType === "org",
  );
  if (!inOrgTable) return undefined;
  const block = tableBlock(src, line);
  const lines = src.lines.slice(block.first, block.first + block.count);
  return {
    block,
    state: stateOf(ctx, block, lines, { line: line - block.first, column }),
  };
};

const isNoChange = ({ start, end, text }: TextChange): boolean =>
  start === end && text === "";

export const eolOf = (src: Source): string =>
  src.text.includes("\r\n") ? "\r\n" : "\n";

/** The edit that turns the lines of `block` into `state`, formula lines included. */
export const editOf = (src: Source, block: Block, state: TableState): EditResult => {
  const eol = eolOf(src);
  const start = src.starts[block.first];
  const end = block.first + block.count;
  const last = state.lines.length - 1;
  const terminated = state.lines.map(
    (line, index) => line + (state.open && index === last ? "" : eol),
  );
  const { line, column } = state.point;
  const lineStart =
    line < 0
      ? src.starts[block.first - 1]
      : start + terminated.slice(0, line).join("").length;
  return {
    changes: [
      minimalChange(
        start,
        src.text.slice(start, src.starts[end]),
        terminated.join(""),
      ),
      ...state.formulas.map((formula, index) =>
        minimalChange(src.starts[end + index], src.lines[end + index], formula),
      ),
    ].filter((change) => !isNoChange(change)),
    cursor: lineStart + column,
    ...(state.message ? { message: state.message } : {}),
  };
};

export const tableCommand =
  (step: Step): CoreCommand =>
  (ctx) => {
    const table = tableAt(ctx);
    return table && editOf(ctx.src, table.block, step(table.state));
  };

export const lineAtPoint = (state: TableState): string => state.lines[state.point.line];

const lastIndex = (state: TableState): number => state.lines.length - 1;

/** Ends the last line with a newline, which Org adds as an edit of its own. */
const closed = (state: TableState): TableState =>
  state.open ? { ...state, open: false, stale: true } : state;

export const insertLine = (
  state: TableState,
  index: number,
  text: string,
): TableState => ({
  ...(index === state.lines.length ? closed(state) : state),
  lines: [...state.lines.slice(0, index), text, ...state.lines.slice(index)],
});

export const removeLine = (state: TableState, index: number): TableState => ({
  ...state,
  lines: state.lines.filter((_, at) => at !== index),
  open: state.open && index !== lastIndex(state),
  stale: true,
});

export const swapLines = (state: TableState, a: number, b: number): TableState => ({
  ...state,
  lines: state.lines.map((line, index) =>
    index === a ? state.lines[b] : index === b ? state.lines[a] : line,
  ),
  open: state.open && Math.max(a, b) !== lastIndex(state),
});

/** Org ends the text with a newline before it edits a table with point at the very end. */
export const closeAtEnd: Step = (state) =>
  state.point.line === lastIndex(state) &&
  state.point.column === lineAtPoint(state).length
    ? closed(state)
    : state;

export const barOffsets = (line: string): number[] =>
  matchAll(/\|/g, line).map((match) => match.index);

/** `org-table-current-column`: the separators before `offset`, 0 before the first bar. */
export const columnNumber = (line: string, offset: number): number =>
  matchAll(isRule(line) ? /[+|]/g : /\|/g, line).filter(
    (match) => match.index < offset,
  ).length;

/** The offset after bar number `count`, or after the last bar the line has. */
const afterBar = (line: string, count: number): number => {
  const bars = barOffsets(line).slice(0, Math.max(count, 0));
  return bars.length === 0 ? 0 : bars[bars.length - 1] + 1;
};

export const pastSpace = (line: string, offset: number): number =>
  line[offset] === " " ? offset + 1 : offset;

/** `org-table-goto-column`: the start of field `column`, the line's start for column 0. */
export const fieldStart = (line: string, column: number): number =>
  column <= 0 ? 0 : pastSpace(line, afterBar(line, column));

/** The bar that opens field `column`. */
export const openingBar = (line: string, column: number): number =>
  Math.max(afterBar(line, column) - 1, 0);

export const dataLineNumber = (state: TableState, line = state.point.line): number =>
  state.lines.slice(0, line + 1).filter((text) => DATA_LINE.test(text)).length;

/** `org-table-align`, which also takes the cursor to the start of its field. */
export const align: Step = (state) => {
  const { line, column } = state.point;
  const number = columnNumber(state.lines[line], column);
  const lines = alignLines(state.lines, state.options);
  return {
    ...state,
    lines,
    open: state.open && lines[lines.length - 1] === state.lines[lines.length - 1],
    stale: false,
    point: { line, column: fieldStart(lines[line], number) },
  };
};

/** Commands that copy the shape of the current line align first when it has no closing bar. */
export const withClosingBar: Step = (state) =>
  /\|[ \t]*$/.test(lineAtPoint(state)) ? state : align(state);
