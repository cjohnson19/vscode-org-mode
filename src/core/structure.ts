import {
  CommandContext,
  CoreCommand,
  EditResult,
  andThen,
  minimalChange,
  shiftOffset,
} from "./edit";
import { Headline, OrgData } from "./element-types";
import { DEFAULT_TAGS_COLUMN, headlinesAt } from "./entry";
import { findIndexFrom, findLastIndexBefore } from "./iterate";
import { withLineFeeds } from "./line-feeds";
import { HEADLINE, escapeRegExp } from "./patterns";
import { isBlank, lineAt } from "./source";
import { updateParentTodoStatistics } from "./statistics";
import {
  TextBuffer,
  atLineEnd,
  atLineStart,
  deleteRegion,
  insert,
  insertAt,
  lineEnd,
  lineStart,
  lineTextAt,
  moveTo,
  moveToColumn,
  replaceRegion,
  resultOf,
  skipBackward,
} from "./text-buffer";

/** `org-blank-before-new-entry`: whether a new heading or item gets a blank line before it. */
export type BlankPolicy = "auto" | "always" | "never";

const levelOf = (line: string): number => /^\*+/.exec(line)?.[0].length ?? 0;

const isHeadingLine = (line: string): boolean => HEADLINE.test(line);

const childHeadlines = (parent: Headline | OrgData): Headline[] =>
  parent.children.filter(
    (child): child is Headline => child.type === "headline",
  );

const lineageAt = (ctx: CommandContext, offset = ctx.cursor): Headline[] =>
  headlinesAt(ctx.src, ctx.tree, offset);

/**
 * The line the cursor is on. After a final newline that is the empty line
 * past the last one, which `lineAt` would report as the last line itself.
 */
export const cursorLine = ({ src, cursor }: CommandContext): number =>
  cursor === src.text.length && (src.text === "" || src.text.endsWith("\n"))
    ? src.lines.length
    : lineAt(src, cursor);

const cursorColumn = ({ src, cursor }: CommandContext): number =>
  cursor - lineStart(src.text, cursor);

/** Org's `org-at-heading-p`: the cursor's line is a heading. */
export const onHeadingLine = (ctx: CommandContext): boolean =>
  isHeadingLine(ctx.src.lines[cursorLine(ctx)] ?? "");

/** Limits `command` to heading lines, as M-UP, M-DOWN and the M-S-arrows do before they try lists. */
export const atHeading =
  (command: CoreCommand): CoreCommand =>
  (ctx) =>
    onHeadingLine(ctx) ? command(ctx) : undefined;

/**
 * The test M-LEFT and M-RIGHT make before they change levels: a heading line
 * under the cursor, or one where the selection starts.
 */
export const atHeadingOrSelection =
  (command: CoreCommand): CoreCommand =>
  (ctx) => {
    const { src, selection } = ctx;
    const selected =
      selection.start !== selection.end &&
      isHeadingLine(src.lines[lineAt(src, selection.start)] ?? "");
    return onHeadingLine(ctx) || selected ? command(ctx) : undefined;
  };

export const notice = (message: string): EditResult => ({ changes: [], message });

const tagsColumn = (ctx: CommandContext): number =>
  ctx.config.get("tagsColumn", DEFAULT_TAGS_COLUMN);

const TAGS_AT_END = /[ \t]+(:[\p{L}\p{M}\p{Nd}\p{Nl}_@#%:]+:)[ \t]*$/u;

/**
 * `org--align-tags-here` on a heading line held in `buffer`: the blank run
 * before the tags is resized so the tags sit at `column`, or end at its
 * absolute value when it is negative.
 */
const alignTags = (buffer: TextBuffer, column: number): TextBuffer => {
  const match = TAGS_AT_END.exec(buffer.text);
  if (match === null || !isHeadingLine(buffer.text)) return buffer;
  const blankStart = match.index;
  const tagsStart = buffer.text.indexOf(match[1], blankStart);
  const target = Math.max(
    column >= 0 ? column : -column - match[1].length,
    blankStart + 1,
  );
  return target === tagsStart
    ? buffer
    : replaceRegion(buffer, blankStart, tagsStart, " ".repeat(target - blankStart));
};

/** Keywords as a regexp alternation that prefers the longest, as `regexp-opt` does. */
const keywordChoice = (keywords: string[]): string =>
  keywords.length === 0
    ? "(?!)"
    : [...keywords]
        .sort((a, b) => b.length - a.length)
        .map(escapeRegExp)
        .join("|");

const todoLine = (keywords: string[]): RegExp =>
  new RegExp(
    String.raw`^(\*+)(?: +(${keywordChoice(keywords)}))?(?: +(.*?))?[ \t]*$`,
  );

/**
 * `org-fix-position-after-promote`: a point left right after the stars or the
 * TODO keyword moves past the space that follows, which is added if missing.
 */
const fixPositionAfterLevelChange = (
  buffer: TextBuffer,
  keywords: string[],
): TextBuffer => {
  const match = todoLine(keywords).exec(buffer.text);
  if (match === null) return buffer;
  const afterStars = match[1].length;
  const afterKeyword =
    match[2] === undefined ? -1 : buffer.text.indexOf(match[2], afterStars) + match[2].length;
  if (buffer.point !== afterStars && buffer.point !== afterKeyword) return buffer;
  if (buffer.point === buffer.text.length) return insert(buffer, " ");
  return buffer.text[buffer.point] === " " ? moveTo(buffer, buffer.point + 1) : buffer;
};

/**
 * A heading line with `delta` more stars and its tags realigned. Point is
 * kept the way Emacs keeps a marker: inside the stars it falls to the start
 * of the line.
 */
const relevel = (line: TextBuffer, delta: number, column: number): TextBuffer => {
  const level = levelOf(line.text);
  return alignTags(
    replaceRegion(line, 0, level + 1, `${"*".repeat(level + delta)} `),
    column,
  );
};

interface LineEdit {
  line: number;
  after: TextBuffer;
}

/** Applies per-line rewrites and puts the cursor where its own line's rewrite left it. */
const applyLineEdits = (ctx: CommandContext, edits: LineEdit[]): EditResult => {
  const { src, cursor } = ctx;
  const changes = edits
    .map(({ line, after }) =>
      minimalChange(src.starts[line], src.lines[line], after.text),
    )
    .filter((change) => change.start !== change.end || change.text !== "");
  const own = edits.find(({ line }) => line === cursorLine(ctx));
  const before = edits
    .filter(({ line }) => line < cursorLine(ctx))
    .reduce((sum, { line, after }) => sum + after.text.length - src.lines[line].length, 0);
  const { start, end } = ctx.selection;
  return {
    changes,
    cursor: own
      ? src.starts[own.line] + before + own.after.point
      : cursor + before,
    ...(start === end
      ? {}
      : { anchor: shiftOffset(changes, cursor === start ? end : start) }),
  };
};

const TOP_LEVEL = "Cannot promote to level 0";

/** Changes the level of the headings on `lines` by `delta`, refusing to go below level 1. */
const shiftLevels = (
  ctx: CommandContext,
  lines: number[],
  delta: number,
): EditResult => {
  const { src } = ctx;
  if (delta < 0 && lines.some((line) => levelOf(src.lines[line]) === 1)) {
    return notice(TOP_LEVEL);
  }
  const current = cursorLine(ctx);
  const column = cursorColumn(ctx);
  const edits = lines.map((line) => ({
    line,
    after: relevel(
      { text: src.lines[line], point: line === current ? column : 0 },
      delta,
      tagsColumn(ctx),
    ),
  }));
  if (!isHeadingLine(src.lines[current] ?? "")) return applyLineEdits(ctx, edits);
  const own = edits.find(({ line }) => line === current) ?? {
    line: current,
    after: { text: src.lines[current], point: column },
  };
  const fixed = fixPositionAfterLevelChange(own.after, ctx.settings.todo.all);
  return applyLineEdits(ctx, [
    ...edits.filter(({ line }) => line !== current),
    { line: current, after: fixed },
  ]);
};

const hasSelection = (ctx: CommandContext): boolean =>
  ctx.selection.start !== ctx.selection.end;

/**
 * The heading lines `org-map-region` visits: the first heading found from the
 * start of the selection on, then every heading that starts before its end.
 */
const headingLinesInSelection = (ctx: CommandContext): number[] => {
  const { src, selection } = ctx;
  const startLine = lineAt(src, selection.start);
  const from =
    src.starts[startLine] === selection.start ? startLine : startLine + 1;
  return src.lines.flatMap((line, index) =>
    index >= from && isHeadingLine(line) && src.starts[index] < selection.end
      ? [index]
      : [],
  );
};

const headingLineOfEntry = (ctx: CommandContext): number | undefined => {
  const entry = lineageAt(ctx).slice(-1)[0];
  return entry === undefined ? undefined : lineAt(ctx.src, entry.begin);
};

const shiftHeading =
  (delta: number): CoreCommand =>
  (ctx) => {
    if (hasSelection(ctx)) return shiftLevels(ctx, headingLinesInSelection(ctx), delta);
    const line = headingLineOfEntry(ctx);
    return line === undefined ? undefined : shiftLevels(ctx, [line], delta);
  };

/** `org-do-promote`: one star less on the entry's heading, or on every heading in the selection. */
export const promoteHeading: CoreCommand = withLineFeeds(shiftHeading(-1));

/** `org-do-demote`. */
export const demoteHeading: CoreCommand = withLineFeeds(shiftHeading(1));

const shiftSubtree =
  (delta: number): CoreCommand =>
  (ctx) => {
    const entry = lineageAt(ctx).slice(-1)[0];
    if (entry === undefined) return undefined;
    const { src } = ctx;
    const first = lineAt(src, entry.begin);
    const limit = entry.end === src.text.length ? src.lines.length : lineAt(src, entry.end);
    const lines = src.lines.flatMap((line, index) =>
      index >= first && index < limit && isHeadingLine(line) ? [index] : [],
    );
    return shiftLevels(ctx, lines, delta);
  };

/** `org-promote-subtree`: the entry's heading and every heading under it lose a star. */
export const promoteSubtree: CoreCommand = withLineFeeds(shiftSubtree(-1));

/** `org-demote-subtree`. */
export const demoteSubtree: CoreCommand = withLineFeeds(shiftSubtree(1));

interface Family {
  siblings: Headline[];
  index: number;
}

/** The entry at the cursor among the headings that share its parent. */
const familyAt = (ctx: CommandContext): Family | undefined => {
  const lineage = lineageAt(ctx);
  const entry = lineage[lineage.length - 1];
  if (entry === undefined) return undefined;
  const siblings = childHeadlines(lineage[lineage.length - 2] ?? ctx.tree);
  return { siblings, index: siblings.indexOf(entry) };
};

const CANNOT_MOVE = "Cannot move past superior level or buffer limit";

/**
 * `org-move-subtree-down` and `-up`: swaps the entry's subtree with the
 * sibling after or before it. Blank lines travel with the subtree they
 * follow, and the cursor lands on the moved heading at its old column.
 */
const moveSubtree =
  (direction: 1 | -1): CoreCommand =>
  (ctx) => {
    const family = familyAt(ctx);
    if (family === undefined) return undefined;
    const { src } = ctx;
    const entry = family.siblings[family.index];
    const other = family.siblings[family.index + direction];
    if (other === undefined || other.level !== entry.level) {
      return { ...notice(CANNOT_MOVE), cursor: entry.begin };
    }
    const [upper, lower] = direction === 1 ? [entry, other] : [other, entry];
    const lowerText = src.text.slice(lower.begin, lower.end);
    const upperText = src.text.slice(upper.begin, upper.end);
    const joint = lowerText.endsWith("\n") ? "" : "\n";
    const moved = direction === 1 ? upper.begin + lowerText.length + joint.length : upper.begin;
    const column = cursorColumn(ctx);
    const headingLength = src.lines[lineAt(src, entry.begin)].length;
    return {
      changes: [
        {
          start: upper.begin,
          end: lower.end,
          text: lowerText + joint + upperText,
        },
      ],
      cursor: moved + Math.min(column, headingLength),
    };
  };

export const moveSubtreeDown: CoreCommand = withLineFeeds(moveSubtree(1));

export const moveSubtreeUp: CoreCommand = withLineFeeds(moveSubtree(-1));

const move = (cursor: number): EditResult => ({ changes: [], cursor });

/** `org-next-visible-heading`: the next heading line, or the end of the text. Folding is not considered. */
export const nextHeading: CoreCommand = (ctx) => {
  const { src } = ctx;
  const next = findIndexFrom(src.lines, cursorLine(ctx) + 1, src.lines.length, isHeadingLine);
  return move(next === -1 ? src.text.length : src.starts[next]);
};

/** `org-previous-visible-heading`: the heading line before this one, or the start of the text. */
export const previousHeading: CoreCommand = (ctx) => {
  const { src } = ctx;
  const previous = findLastIndexBefore(src.lines, cursorLine(ctx), 0, isHeadingLine);
  return move(previous === -1 ? 0 : src.starts[previous]);
};

/**
 * `org-forward-heading-same-level` and its backward twin: the next sibling
 * heading, staying on the entry's own heading when a higher level comes first.
 */
const sameLevelHeading =
  (direction: 1 | -1): CoreCommand =>
  (ctx) => {
    const family = familyAt(ctx);
    if (family === undefined) {
      const first = childHeadlines(ctx.tree)[0];
      return move(direction === 1 ? (first?.begin ?? ctx.src.text.length) : 0);
    }
    const entry = family.siblings[family.index];
    const other = family.siblings[family.index + direction];
    return move(other !== undefined && other.level === entry.level ? other.begin : entry.begin);
  };

export const forwardHeadingSameLevel: CoreCommand = sameLevelHeading(1);

export const backwardHeadingSameLevel: CoreCommand = sameLevelHeading(-1);

/** `outline-up-heading`: the heading this entry sits under. */
export const upHeading: CoreCommand = (ctx) => {
  const lineage = lineageAt(ctx);
  const own = lineage[lineage.length - 1];
  if (own === undefined) {
    return {
      ...notice("Before first heading"),
      cursor: lineStart(ctx.src.text, ctx.cursor),
    };
  }
  const parent = lineage[lineage.length - 2];
  return parent === undefined
    ? { ...notice("Already at top level of the outline"), cursor: own.begin }
    : move(parent.begin);
};

const previousLineEmpty = ({ text, point }: TextBuffer): boolean => {
  if (point === 0) return false;
  const start = lineStart(text, point);
  const previous = start === 0 ? 0 : lineStart(text, start - 1);
  return isBlank(lineTextAt(text, previous));
};

/** `org-N-empty-lines-before-current`: exactly `count` blank lines above point's line. */
const setBlankLinesAbove = (buffer: TextBuffer, count: number): TextBuffer => {
  const start = lineStart(buffer.text, buffer.point);
  const column = buffer.point - start;
  const atStart = moveTo(buffer, start);
  const trimmed =
    start === 0
      ? atStart
      : deleteRegion(
          atStart,
          lineEnd(buffer.text, skipBackward(buffer.text, start, " \r\t\n")),
          start - 1,
        );
  return moveToColumn(insert(trimmed, "\n".repeat(count)), column);
};

/** Adds a blank line after the new heading point is on when a heading follows it directly. */
const keepBlankBeforeNext = (buffer: TextBuffer, blank: boolean): TextBuffer => {
  const end = lineEnd(buffer.text, buffer.point);
  return blank && end < buffer.text.length && isHeadingLine(lineTextAt(buffer.text, end + 1))
    ? insertAt(buffer, end + 1, "\n")
    : buffer;
};

const firstHeadingLine = (ctx: CommandContext, from = 0): number =>
  findIndexFrom(ctx.src.lines, from, ctx.src.lines.length, isHeadingLine);

/**
 * `org--blank-before-heading-p`. On "auto" a new heading gets a blank line
 * before it when the heading it is modeled on has one.
 */
const blankBeforeHeading = (ctx: CommandContext, useParent: boolean): boolean => {
  const policy = ctx.config.get<BlankPolicy>("blankBeforeNewEntry.heading", "auto");
  if (policy !== "auto") return policy === "always";
  const { src } = ctx;
  const lineage = lineageAt(ctx);
  const own = lineage[lineage.length - 1];
  const first = firstHeadingLine(ctx);
  if (own === undefined && first === -1) return false;
  const model =
    own === undefined
      ? first
      : lineAt(src, (useParent ? lineage[lineage.length - 2] ?? own : own).begin);
  if (model > 0) return isBlank(src.lines[model - 1]);
  const next = firstHeadingLine(ctx, 1);
  if (next !== -1) return isBlank(src.lines[next - 1]);
  const last = src.lines.length - 1;
  return src.text.endsWith("\n")
    ? isBlank(src.lines[last])
    : isBlank(src.lines[last]) && last > 0 && isBlank(src.lines[last - 1]);
};

const beforeFirstHeading = (text: string, offset: number): boolean =>
  !/^\*+ /m.test(text.slice(0, lineEnd(text, offset)));

const pointOnHeading = ({ text, point }: TextBuffer): boolean =>
  isHeadingLine(lineTextAt(text, point));

/** org-complex-heading-regexp: groups are stars, keyword, priority, title, tags. */
const complexHeading = (keywords: string[]): RegExp =>
  new RegExp(
    String.raw`^(\*+)(?: +(${keywordChoice(keywords)}))?(?: +(\[#.\]))?` +
      String.raw`(?: +(.*?))??(?:[ \t]+(:[\p{L}\p{M}\p{Nd}\p{Nl}_@#%:]+:))?[ \t]*$`,
    "u",
  );

/** Where the title of the heading line `line` starts and ends, when it has one. */
const titleRange = (
  line: string,
  keywords: string[],
): { start: number; end: number } | undefined => {
  const match = complexHeading(keywords).exec(line);
  if (match === null || match[4] === undefined) return undefined;
  const fixed = [match[1], match[2], match[3]]
    .filter((part) => part !== undefined)
    .reduce((at, part) => line.indexOf(part, at) + part.length, 0);
  const start = line.indexOf(match[4], fixed);
  return { start, end: start + match[4].length };
};

export type HeadingPlacement =
  /** M-RET: at point, splitting the line. */
  | "here"
  /** C-RET: after the entry's subtree. */
  | "after-subtree"
  /** C-u C-u M-RET: after the parent's subtree. */
  | "after-parent";

const insertAfterSubtree = (
  ctx: CommandContext,
  stars: string,
  blank: boolean,
  afterParent: boolean,
): TextBuffer => {
  const { src } = ctx;
  const lineage = lineageAt(ctx);
  const own = lineage[lineage.length - 1];
  const first = firstHeadingLine(ctx);
  const target =
    own === undefined
      ? first === -1
        ? src.text.length
        : src.starts[first]
      : (afterParent ? lineage[lineage.length - 2] ?? own : own).end;
  const start: TextBuffer = { text: src.text, point: target };
  const onOwnLine = atLineStart(start) ? start : insert(start, "\n");
  const spaced =
    blank && beforeFirstHeading(onOwnLine.text, Math.max(onOwnLine.point - 1, 0))
      ? insertAt(onOwnLine, onOwnLine.point, "\n")
      : onOwnLine;
  const inside = spaced.point > 0 && spaced.point < spaced.text.length;
  const separated =
    own !== undefined || !inside
      ? spaced
      : pointOnHeading(spaced)
        ? insertAt(spaced, spaced.point, "\n")
        : moveTo(spaced, spaced.point - 1);
  const padded =
    blank && previousLineEmpty(separated)
      ? separated
      : setBlankLinesAbove(separated, blank ? 1 : 0);
  const added = insert(padded, `${stars} \n`);
  return keepBlankBeforeNext(moveTo(added, added.point - 1), blank);
};

const insertAtHeading = (
  ctx: CommandContext,
  stars: string,
  blank: boolean,
): TextBuffer => {
  const start: TextBuffer = { text: ctx.src.text, point: ctx.cursor };
  if (atLineStart(start)) {
    const spaced = blank ? insertAt(start, start.point, "\n") : start;
    const added = insertAt(spaced, spaced.point, `${stars} \n`);
    const padded =
      blank && previousLineEmpty(added)
        ? added
        : setBlankLinesAbove(added, blank ? 1 : 0);
    return moveTo(padded, lineEnd(padded.text, padded.point));
  }
  const lineBegin = lineStart(start.text, start.point);
  const line = lineTextAt(start.text, start.point);
  const title = titleRange(line, ctx.settings.todo.all);
  const column = start.point - lineBegin;
  const opener = `${blank ? "\n" : ""}\n${stars} `;
  if (title === undefined || column < title.start || column > title.end) {
    const atEnd = moveTo(start, lineEnd(start.text, start.point));
    return keepBlankBeforeNext(insert(atEnd, opener), blank);
  }
  const split = line.slice(column, title.end);
  const rest = line.slice(0, column) + line.slice(title.end);
  const kept = isBlank(rest.slice(column))
    ? rest.slice(0, column)
    : alignTags({ text: rest, point: column }, tagsColumn(ctx)).text;
  const shortened = replaceRegion(start, lineBegin, lineBegin + line.length, kept);
  const atEnd = moveTo(shortened, lineBegin + kept.length);
  const opened = keepBlankBeforeNext(insert(atEnd, opener), blank);
  return split.trim() === "" ? opened : insert(opened, split);
};

const insertInText = (
  ctx: CommandContext,
  stars: string,
  blank: boolean,
): TextBuffer => {
  const start: TextBuffer = { text: ctx.src.text, point: ctx.cursor };
  const added = insert(start, atLineStart(start) ? `${stars} ` : `\n${stars} `);
  const padded =
    blank && previousLineEmpty(added)
      ? added
      : setBlankLinesAbove(added, blank ? 1 : 0);
  return keepBlankBeforeNext(padded, blank);
};

/** `org-insert-heading` replayed on the document; point ends where the title is typed. */
const headingInserted = (
  ctx: CommandContext,
  placement: HeadingPlacement,
): TextBuffer => {
  const own = lineageAt(ctx).slice(-1)[0];
  const stars = "*".repeat(own?.level ?? 1);
  const blank = blankBeforeHeading(ctx, placement === "after-parent");
  if (placement !== "here") {
    return insertAfterSubtree(ctx, stars, blank, placement === "after-parent");
  }
  return onHeadingLine(ctx)
    ? insertAtHeading(ctx, stars, blank)
    : insertInText(ctx, stars, blank);
};

/**
 * The keyword `org-insert-todo-heading` gives a new heading: the one its
 * previous sibling has, unless that is missing or a done state, in which case
 * the first keyword.
 */
const keywordForNewHeading = (
  { text, point }: TextBuffer,
  ctx: CommandContext,
): string | undefined => {
  const { all, done } = ctx.settings.todo;
  const level = levelOf(lineTextAt(text, point));
  const above = text.slice(0, lineStart(text, point)).split("\n");
  const sibling = findLastIndexBefore(
    above,
    above.length,
    0,
    (line) => isHeadingLine(line) && levelOf(line) <= level,
  );
  const model = sibling !== -1 && levelOf(above[sibling]) === level ? above[sibling] : "";
  const keyword = todoLine(all).exec(model)?.[2];
  return keyword === undefined || done.includes(keyword) ? all[0] : keyword;
};

const withTodoKeyword = (buffer: TextBuffer, ctx: CommandContext): TextBuffer => {
  const keyword = keywordForNewHeading(buffer, ctx);
  if (keyword === undefined) return buffer;
  const start = lineStart(buffer.text, buffer.point);
  const afterStars = start + levelOf(lineTextAt(buffer.text, start)) + 1;
  return insert(moveTo(buffer, afterStars), `${keyword} `);
};

/** `org-do-demote` on the heading point is on, for a heading that was just inserted. */
const demoted = (buffer: TextBuffer, ctx: CommandContext): TextBuffer => {
  if (!pointOnHeading(buffer)) return buffer;
  const start = lineStart(buffer.text, buffer.point);
  const end = lineEnd(buffer.text, start);
  const line = fixPositionAfterLevelChange(
    relevel(
      { text: buffer.text.slice(start, end), point: buffer.point - start },
      1,
      tagsColumn(ctx),
    ),
    ctx.settings.todo.all,
  );
  return {
    text: buffer.text.slice(0, start) + line.text + buffer.text.slice(end),
    point: start + line.point,
  };
};

const finish = (ctx: CommandContext, buffer: TextBuffer): EditResult =>
  resultOf(ctx.src.text, buffer);

/** M-RET outside lists and tables (`org-insert-heading`). */
export const insertHeading: CoreCommand = withLineFeeds((ctx) =>
  finish(ctx, headingInserted(ctx, "here")),
);

/** C-RET (`org-insert-heading-respect-content`). */
export const insertHeadingRespectContent: CoreCommand = withLineFeeds((ctx) =>
  finish(ctx, headingInserted(ctx, "after-subtree")),
);

/** C-u C-u M-RET: a heading of this level after the parent's subtree. */
export const insertHeadingAfterParent: CoreCommand = withLineFeeds((ctx) =>
  finish(ctx, headingInserted(ctx, "after-parent")),
);

/** M-S-RET outside lists (`org-insert-todo-heading`). */
export const insertTodoHeading: CoreCommand = withLineFeeds(
  andThen(
    (ctx) => finish(ctx, withTodoKeyword(headingInserted(ctx, "here"), ctx)),
    updateParentTodoStatistics,
  ),
);

/** C-S-RET (`org-insert-todo-heading-respect-content`). */
export const insertTodoHeadingRespectContent: CoreCommand = withLineFeeds(
  andThen(
    (ctx) => finish(ctx, withTodoKeyword(headingInserted(ctx, "after-subtree"), ctx)),
    updateParentTodoStatistics,
  ),
);

/**
 * `org-insert-subheading` starts one character in when point is at the start
 * of a line with text, so that the new heading goes below a heading there.
 */
const forSubheading = (ctx: CommandContext): CommandContext => {
  const start: TextBuffer = { text: ctx.src.text, point: ctx.cursor };
  return atLineStart(start) && !atLineEnd(start)
    ? { ...ctx, cursor: ctx.cursor + 1 }
    : ctx;
};

/** `org-insert-subheading`: a new heading one level below the entry's. */
export const insertSubheading: CoreCommand = withLineFeeds((ctx) =>
  finish(ctx, demoted(headingInserted(forSubheading(ctx), "here"), ctx)),
);

/** `org-insert-todo-subheading`. */
export const insertTodoSubheading: CoreCommand = withLineFeeds(
  andThen(
    (ctx) => finish(ctx, demoted(withTodoKeyword(headingInserted(ctx, "here"), ctx), ctx)),
    updateParentTodoStatistics,
  ),
);
