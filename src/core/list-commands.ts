import { CommandContext, CoreCommand, EditResult, andThen } from "./edit";
import { elementPathAt, headlineAt } from "./entry";
import { findLastIndexBefore, iterate } from "./iterate";
import { withLineFeeds } from "./line-feeds";
import { listStructure } from "./list-structure";
import {
  ListEdit,
  ListError,
  Links,
  Struct,
  StructItem,
  applyStruct,
  bulletString,
  endBeforeBlank,
  firstChild,
  firstSibling,
  fixBullets,
  fixIndentation,
  indentedParents,
  itemAt,
  itemHolding,
  listTypeAt,
  nextItem as nextSibling,
  outdentedParents,
  parentsOf,
  prevItem as previousSibling,
  prevsOf,
  swapItems,
  writeStruct,
} from "./list-struct";
import { BLOCK_BEGIN, DRAWER, DRAWER_END, FULL_ITEM, ITEM, ITEM_PREFIX } from "./patterns";
import { Source, endsWithNewline, indentation, isBlank, lineAt } from "./source";
import { updateCheckboxCount } from "./statistics";
import { BlankPolicy, cursorLine } from "./structure";
import {
  TextBuffer,
  deleteRegion,
  editRegion,
  insertAt,
  lineEnd,
  lineStart,
  lineTextAt,
  moveTo,
  moveToColumn,
  skipBackward,
  skipForward,
} from "./text-buffer";

const BLOCK_END = /^[ \t]*#\+end_/i;
const BLOCK_LIMIT = /^[ \t]*#\+(?:begin|end)_/i;
/** org-list-forbidden-blocks: a bullet inside one of these is text, not an item. */
const FORBIDDEN_BLOCKS = ["example-block", "export-block", "src-block", "verse-block"];

const textOfLine = (src: Source, line: number): string => src.lines[line] ?? "";

const isItemLine = (ctx: CommandContext, line: number): boolean => {
  const { src, tree } = ctx;
  const start = src.starts[line];
  return (
    ITEM.test(textOfLine(src, line)) &&
    elementPathAt(src, tree, start).some(
      (element) => element.type === "item" && element.begin === start,
    )
  );
};

/** org-list-end-re at `line`: two blank lines in a row end a list. */
const endsList = (src: Source, line: number): boolean =>
  [line, line + 1].every(
    (index) =>
      index >= 0 &&
      index < src.lines.length &&
      isBlank(src.lines[index]) &&
      endsWithNewline(src, index),
  );

/**
 * Where org-in-item-p starts looking from a line that is not an item: on the
 * blank lines that end a list it steps back above them, unless two of them
 * already lie behind the cursor.
 */
const searchStart = (src: Source, line: number): number => {
  if (endsList(src, line - 2)) return line;
  if (endsList(src, line - 1)) return Math.max(line - 2, 0);
  return endsList(src, line) ? Math.max(line - 1, 0) : line;
};

interface Climb {
  line: number;
  /** Only an item indented less than this can hold the cursor's line. */
  reference: number;
  item?: number;
  over?: boolean;
}

const openingAbove = (
  src: Source,
  line: number,
  floor: number,
  opening: RegExp,
): number => findLastIndexBefore(src.lines, line, floor, (text) => opening.test(text));

/** Blocks and drawers whose contents Org reads as elements, lists included. */
const CONTAINERS = ["center-block", "drawer", "quote-block", "special-block"];

/**
 * org-list-context: the line a search for the cursor's item stops at. That is
 * the entry's heading, or inside a block or drawer its first line of contents,
 * since a list does not reach out of the block it is in.
 */
const searchFloor = (ctx: CommandContext, line: number): number => {
  const { src, tree, cursor } = ctx;
  const at = src.starts[line] ?? src.text.length;
  const container = [...elementPathAt(src, tree, cursor)]
    .reverse()
    .find(
      ({ type, contentsBegin, contentsEnd }) =>
        CONTAINERS.includes(type) &&
        contentsBegin !== null &&
        contentsEnd !== null &&
        contentsBegin <= at &&
        at < contentsEnd,
    );
  if (container?.contentsBegin != null) return lineAt(src, container.contentsBegin);
  const heading = headlineAt(src, tree, cursor);
  return heading === null ? 0 : lineAt(src, heading.begin);
};

/**
 * org-in-item-p: the line of the item the cursor is in. Above a line that is
 * not an item, the item is the nearest one indented less than every line
 * crossed on the way up; text at column 0 or two blank lines stop the search.
 */
const enclosingItemLine = (ctx: CommandContext): number | undefined => {
  const { src, tree, cursor } = ctx;
  const line = cursorLine(ctx);
  const own = textOfLine(src, line);
  const forbidden =
    !BLOCK_LIMIT.test(own) &&
    elementPathAt(src, tree, cursor).some((element) =>
      FORBIDDEN_BLOCKS.includes(element.type),
    );
  if (forbidden) return undefined;
  if (ITEM.test(own)) return line;
  const floor = searchFloor(ctx, line);
  const start: Climb = {
    line: searchStart(src, line),
    reference: isBlank(own) ? 10000 : indentation(own),
  };
  return iterate<Climb>(start, ({ line: at, reference, over }) => {
    if (over) return undefined;
    const text = textOfLine(src, at);
    const ind = indentation(text);
    if (ITEM.test(text) && ind < reference) return { line: at, reference, item: at, over: true };
    if (at <= floor || endsList(src, at)) return { line: at, reference, over: true };
    const opening = BLOCK_END.test(text)
      ? openingAbove(src, at, floor, BLOCK_BEGIN)
      : DRAWER_END.test(text)
        ? openingAbove(src, at, floor, DRAWER)
        : -1;
    if (opening !== -1) return { line: opening, reference };
    if (isBlank(text)) return { line: at - 1, reference };
    return ind === 0
      ? { line: at, reference, over: true }
      : { line: at - 1, reference: Math.min(ind, reference) };
  }).item;
};

/** Org's `org-in-item-p`: the cursor is inside a plain list item, its body included. */
export const inItem = (ctx: CommandContext): boolean => {
  const line = enclosingItemLine(ctx);
  return line !== undefined && isItemLine(ctx, line);
};

/** Org's `org-at-item-p`: the cursor's line starts a plain list item. */
export const onItemLine = (ctx: CommandContext): boolean =>
  isItemLine(ctx, cursorLine(ctx));

export interface ListView {
  /** Offsets of the part of the text the structure's positions are relative to. */
  start: number;
  end: number;
  struct: Struct;
}

/** The outermost list around the item on `line`, read as org-list-struct reads it. */
const listView = (ctx: CommandContext, line: number): ListView | undefined => {
  const { src, tree, cursor, selection } = ctx;
  const at = src.starts[line];
  const path = elementPathAt(src, tree, at);
  const own = findLastIndexBefore(
    path,
    path.length,
    0,
    (element) => element.type === "item" && element.begin === at,
  );
  if (own === -1) return undefined;
  const outside = findLastIndexBefore(
    path,
    own,
    0,
    (element) => element.type !== "item" && element.type !== "plain-list",
  );
  const list = path[outside + 1];
  const first = lineAt(src, list.postAffiliated);
  const limit = list.end >= src.text.length ? src.lines.length : lineAt(src, list.end);
  const start = src.starts[first];
  const offsetOf = (index: number): number =>
    (index < src.lines.length ? src.starts[index] : src.text.length) - start;
  const struct = [...listStructure(src, first, limit).values()]
    .sort((a, b) => a.line - b.line)
    .map(
      (item): StructItem => ({
        pos: offsetOf(item.line),
        ind: item.indent,
        bullet: item.bullet,
        counter: item.counter,
        checkbox: item.checkbox,
        tag: item.tag,
        end: offsetOf(item.end),
      }),
    );
  const reach = lineEnd(src.text, Math.max(cursor, selection.end));
  return { start, end: Math.max(list.end, reach), struct };
};

type ListCommand = (buffer: TextBuffer, view: ListView) => TextBuffer;

/**
 * Runs `edit` on the list and reports a move Org refuses as a message. With a
 * selection it runs again to carry the other end along, as Emacs' mark is.
 */
export const editList = (
  ctx: CommandContext,
  view: ListView,
  edit: ListCommand,
): EditResult => {
  const { src, cursor, selection } = ctx;
  const from = (point: number): EditResult =>
    editRegion(src.text, view.start, view.end, point, (buffer) => edit(buffer, view));
  try {
    const result = from(cursor);
    if (selection.start === selection.end) return result;
    const other = cursor === selection.start ? selection.end : selection.start;
    return { ...result, anchor: from(other).cursor };
  } catch (error) {
    if (error instanceof ListError) return { changes: [], message: error.message };
    throw error;
  }
};

/** Blank lines right above the line at `offset`. */
const blankLinesAbove = (text: string, offset: number): number => {
  const start = lineStart(text, offset);
  const below = lineEnd(text, skipBackward(text, start, " \r\t\n")) + 1;
  return below >= start ? 0 : text.slice(below, start).split("\n").length - 1;
};

/** org-list-separating-blank-lines-number: the blank lines a new item next to `item` is set apart by. */
const separatingBlankLines = (
  text: string,
  pos: number,
  item: StructItem,
  struct: Struct,
  prevs: Links,
  policy: BlankPolicy,
): number => {
  if (policy !== "auto") return policy === "always" ? 1 : 0;
  const next = nextSibling(prevs, item.pos);
  if (next !== null) return blankLinesAbove(text, next);
  if (previousSibling(prevs, item.pos) !== null) return blankLinesAbove(text, item.pos);
  const end = endBeforeBlank(text, item);
  const typed = pos > end ? blankLinesAbove(text, pos) : 0;
  if (typed > 0) return typed;
  return /^[ \t]*$/m.test(text.slice(struct[0].pos, end)) ? 1 : 0;
};

/** The offset in the item's first line where its text starts, past bullet, counter, checkbox and tag. */
const bodyStart = (text: string, item: StructItem): number => {
  const line = lineTextAt(text, item.pos);
  const match = FULL_ITEM.exec(line);
  const prefix = ITEM_PREFIX.exec(line)?.[0].length ?? 0;
  if (match === null || match[4] === undefined) return item.pos + (match?.[0].length ?? 0);
  return /[.)]/.test(match[1])
    ? item.pos + prefix
    : skipForward(text, item.pos + prefix + match[4].length, " \t");
};

interface NewItem {
  checkbox: boolean;
  afterBullet: string;
  blank: BlankPolicy;
}

/**
 * org-list-insert-item: a new item next to the one that holds `pos`. Before
 * the item's text it goes above; anywhere else it goes below and takes the
 * text after `pos` with it. Point is left at the start of the new item.
 */
const insertItemAt = (
  { buffer, struct }: ListEdit,
  pos: number,
  { checkbox, afterBullet, blank }: NewItem,
): ListEdit => {
  const item = itemHolding(struct, pos);
  const endNoBlank = endBeforeBlank(buffer.text, item);
  const before = pos <= bodyStart(buffer.text, item);
  const blanks = separatingBlankLines(buffer.text, pos, item, struct, prevsOf(struct), blank);
  const bullet = bulletString(item.bullet);

  const beyond = !before && item.end < pos;
  const trimmed = beyond
    ? deleteRegion(buffer, item.end - 1, lineEnd(buffer.text, pos))
    : buffer;
  const cutStart = before
    ? pos
    : skipBackward(trimmed.text, beyond ? item.end - 1 : pos, " \r\t\n");
  const cutPos = skipForward(trimmed.text, cutStart, " \t");
  const textCut = before ? "" : trimmed.text.slice(cutStart, endNoBlank);
  const cut = before ? trimmed : deleteRegion(trimmed, cutStart, endNoBlank);

  const body =
    bullet + (checkbox ? "[ ] " : "") + afterBullet + textCut.replace(/^[ \t]+/, "");
  const separator = "\n".repeat(1 + blanks);
  const size = item.ind + body.length + separator.length;
  const sizeOffset = size - textCut.length;
  const moved = cutPos - item.pos - item.ind - bullet.length - afterBullet.length;

  const shifted = struct.map((entry): StructItem => {
    if (entry.pos < item.pos) {
      return entry.end > item.pos ? { ...entry, end: entry.end + sizeOffset } : entry;
    }
    if (entry.pos === item.pos && !before) {
      return { ...entry, pos: entry.pos + size, end: entry.end + sizeOffset };
    }
    return !before && entry.pos >= cutPos && entry.pos <= endNoBlank
      ? { ...entry, pos: entry.pos - moved, end: entry.end - moved }
      : { ...entry, pos: entry.pos + sizeOffset, end: entry.end + sizeOffset };
  });
  const created: StructItem = {
    pos: item.pos,
    ind: item.ind,
    bullet,
    counter: null,
    checkbox: checkbox ? "[ ]" : null,
    tag: null,
    end: item.pos + size,
  };
  const inserted: ListEdit = {
    buffer: insertAt(cut, item.pos, " ".repeat(item.ind) + body + separator),
    struct: [created, ...shifted].sort((a, b) => a.pos - b.pos),
  };
  if (before) return { ...inserted, buffer: moveTo(inserted.buffer, item.pos) };
  const swapped = swapItems(inserted, item.pos, item.pos + size);
  const below = nextSibling(prevsOf(swapped.struct), item.pos) ?? item.pos;
  return { ...swapped, buffer: moveTo(swapped.buffer, below) };
};

/** Where org-insert-item leaves point on a new item's line: after bullet and checkbox. */
const afterItemPrefix = (buffer: TextBuffer, describing: boolean): TextBuffer => {
  const start = lineStart(buffer.text, buffer.point);
  const line = lineTextAt(buffer.text, start);
  const match = FULL_ITEM.exec(line);
  const prefix = ITEM_PREFIX.exec(line)?.[0].length ?? 0;
  const tagged = match !== null && match[4] !== undefined && !/[.)]/.test(match[1]);
  const end = tagged ? (match?.[0].length ?? prefix) : prefix;
  return moveTo(buffer, start + end - (describing ? 1 : 0));
};

const blankBeforeItem = (ctx: CommandContext): BlankPolicy =>
  ctx.config.get<BlankPolicy>("blankBeforeNewEntry.plainListItem", "auto");

const newItem =
  (checkbox: boolean): CoreCommand =>
  (ctx) => {
    const line = enclosingItemLine(ctx);
    const view = line === undefined ? undefined : listView(ctx, line);
    if (line === undefined || view === undefined) return undefined;
    const pos = ctx.cursor - view.start;
    const item = ctx.src.starts[line] - view.start;
    return editList(ctx, view, (buffer, { struct }) => {
      const describing = listTypeAt(struct, prevsOf(struct), item) === "descriptive";
      const inserted = insertItemAt({ buffer, struct }, pos, {
        checkbox,
        afterBullet: describing ? " :: " : "",
        blank: blankBeforeItem(ctx),
      });
      const written = writeStruct(
        inserted.buffer,
        inserted.struct,
        parentsOf(inserted.struct),
      );
      return afterItemPrefix(written, describing);
    });
  };

/** `org-insert-item`, M-RET in a plain list. */
export const insertItem: CoreCommand = withLineFeeds(newItem(false));

/** `org-insert-item` with a checkbox, M-S-RET in a plain list. */
export const insertCheckboxItem: CoreCommand = withLineFeeds(
  andThen(newItem(true), updateCheckboxCount),
);

/** The list around the cursor's line when that line starts an item. */
export const listAtCursorLine = (
  ctx: CommandContext,
  offset = ctx.cursor,
): { view: ListView; item: number } | undefined => {
  const line =
    offset === ctx.cursor ? cursorLine(ctx) : lineAt(ctx.src, offset);
  if (!isItemLine(ctx, line)) return undefined;
  const view = listView(ctx, line);
  return view && { view, item: ctx.src.starts[line] - view.start };
};

const moveItem =
  (down: boolean): CoreCommand =>
  (ctx) => {
    const found = listAtCursorLine(ctx);
    if (found === undefined) return undefined;
    const { view, item } = found;
    const column = ctx.cursor - view.start - item;
    return editList(ctx, view, (buffer, { struct }) => {
      const prevs = prevsOf(struct);
      const other = down ? nextSibling(prevs, item) : previousSibling(prevs, item);
      if (other === null) {
        throw new ListError(`Cannot move this item further ${down ? "down" : "up"}`);
      }
      const swapped = swapItems({ buffer, struct }, Math.min(item, other), Math.max(item, other));
      const landed = down
        ? moveTo(swapped.buffer, nextSibling(prevsOf(swapped.struct), item) ?? item)
        : swapped.buffer;
      const written = writeStruct(landed, swapped.struct, parentsOf(swapped.struct));
      return moveToColumn(written, column);
    });
  };

/** `org-move-item-down`, M-DOWN on an item: swaps the item and its sub-items with the next one. */
export const moveItemDown: CoreCommand = withLineFeeds(moveItem(true));

/** `org-move-item-up`, M-UP on an item. */
export const moveItemUp: CoreCommand = withLineFeeds(moveItem(false));

/** The whole list moves when its first item does: org-list-automatic-rules' `indent`. */
const shiftWholeList = (buffer: TextBuffer, struct: Struct, offset: number): TextBuffer => {
  const [top] = struct;
  if (top.ind + offset < 0) throw new ListError("Cannot outdent beyond margin");
  const starless =
    top.ind + offset === 0 && top.bullet.includes("*") ? bulletString("-") : top.bullet;
  const shifted = struct.map(
    (item, index): StructItem => ({
      ...item,
      ind: item.ind + offset,
      bullet: index === 0 ? starless : item.bullet,
    }),
  );
  return applyStruct(buffer, fixBullets(shifted, prevsOf(struct)), struct);
};

/**
 * org-list-indent-item-generic: moves one item, an item with its sub-items,
 * or every item in the selection one level in or out.
 */
const shiftItems =
  (direction: 1 | -1, alone: boolean): CoreCommand =>
  (ctx) => {
    const { selection } = ctx;
    const selected = selection.start !== selection.end;
    const found = listAtCursorLine(ctx, selected ? selection.start : ctx.cursor);
    if (found === undefined) return undefined;
    const { view, item } = found;
    return editList(ctx, view, (buffer, { struct }) => {
      const whole = !selected && item === struct[0].pos;
      if (whole && alone) {
        throw new ListError("At first item: use S-M-<left/right> to move the whole list");
      }
      if (whole) return shiftWholeList(buffer, struct, direction);
      const begin = selected ? selection.start - view.start : item;
      const end = selected
        ? selection.end - view.start
        : alone
          ? item + 1
          : (itemAt(struct, item)?.end ?? item + 1);
      const last = struct.filter((entry) => entry.pos < end).slice(-1)[0];
      const leavesChildren =
        (alone && !selected && firstChild(struct, begin) !== null) ||
        (last !== undefined && firstChild(struct, last.pos) !== null);
      if (direction < 0 && leavesChildren) {
        throw new ListError("Cannot outdent an item without its children");
      }
      const parents = parentsOf(struct);
      const moved =
        direction < 0
          ? outdentedParents(struct, parents, begin, end)
          : indentedParents(parents, prevsOf(struct), begin, end);
      return writeStruct(buffer, struct, moved, struct);
    });
  };

/** Moving items between parents changes what the parents' cookies count. */
const shifted = (levels: 1 | -1, alone: boolean): CoreCommand =>
  withLineFeeds(andThen(shiftItems(levels, alone), updateCheckboxCount));

/** `org-indent-item`, M-RIGHT on an item: the item alone, or the items in the selection. */
export const indentItem: CoreCommand = shifted(1, true);

/** `org-outdent-item`, M-LEFT on an item. */
export const outdentItem: CoreCommand = shifted(-1, true);

/** `org-indent-item-tree`, M-S-RIGHT on an item: the item with its sub-items. */
export const indentItemTree: CoreCommand = shifted(1, false);

/** `org-outdent-item-tree`, M-S-LEFT on an item. */
export const outdentItemTree: CoreCommand = shifted(-1, false);

const toSibling =
  (forward: boolean): CoreCommand =>
  (ctx) => {
    const line = enclosingItemLine(ctx);
    const view = line === undefined ? undefined : listView(ctx, line);
    if (line === undefined || view === undefined) return undefined;
    const item = ctx.src.starts[line] - view.start;
    const prevs = prevsOf(view.struct);
    const target = forward ? nextSibling(prevs, item) : previousSibling(prevs, item);
    return target === null
      ? {
          changes: [],
          cursor: view.start + item,
          message: forward ? "On last item" : "On first item",
        }
      : { changes: [], cursor: view.start + target };
  };

/** `org-next-item`, S-DOWN in a list: the next item of the same sublist. */
export const nextItem: CoreCommand = toSibling(true);

/** `org-previous-item`, S-UP in a list. */
export const previousItem: CoreCommand = toSibling(false);

/** `org-list-repair`: renumbers the list and fixes its indentation and parent checkboxes. */
export const repairList: CoreCommand = withLineFeeds((ctx) => {
  const found = listAtCursorLine(ctx);
  return (
    found &&
    editList(ctx, found.view, (buffer, { struct }) =>
      writeStruct(buffer, struct, parentsOf(struct)),
    )
  );
});

/** `org-at-item-bullet-p`: the cursor is on the bullet itself. */
export const onItemBullet = (ctx: CommandContext): boolean => {
  const { src, cursor } = ctx;
  const line = cursorLine(ctx);
  const bullet = ITEM.exec(textOfLine(src, line))?.[0] ?? "";
  return (
    onItemLine(ctx) &&
    cursor < src.starts[line] + bullet.length &&
    !/[ \t]/.test(src.text[cursor] ?? "")
  );
};

/** Where point stands in an item's line, kept as Org keeps it while the bullet changes. */
const pointByBullet = (from: TextBuffer, to: TextBuffer): TextBuffer => {
  const parts = ({ text, point }: TextBuffer): { start: number; indent: number; bullet: number } => {
    const start = lineStart(text, point);
    const line = lineTextAt(text, start);
    const indent = /^[ \t]*/.exec(line)?.[0].length ?? 0;
    return { start, indent, bullet: FULL_ITEM.exec(line)?.[1].length ?? 0 };
  };
  const [old, now] = [parts(from), parts(to)];
  const column = from.point - old.start - old.indent;
  const past = column - old.bullet;
  if (past >= 0) return moveTo(to, now.start + now.indent + now.bullet + past);
  return moveTo(to, now.start + (column >= 0 ? now.indent : old.indent) + column);
};

/** org-at-item-description-p, which takes a term of a single letter for text. */
const DESCRIPTION = /^\S.+[ \t]+::(?:[ \t]+|$)/;

const cycleBullet =
  (step: 1 | -1): CoreCommand =>
  (ctx) => {
    const found = listAtCursorLine(ctx);
    if (found === undefined) return undefined;
    const { view, item } = found;
    const line = textOfLine(ctx.src, cursorLine(ctx));
    const indented = /^[ \t]/.test(line);
    const describing = DESCRIPTION.test(line.replace(ITEM_PREFIX, ""));
    const bullets = [
      "-",
      "+",
      ...(indented ? ["*"] : []),
      ...(describing ? [] : ["1.", "1)"]),
    ];
    return editList(ctx, view, (buffer, { struct }) => {
      const prevs = prevsOf(struct);
      const first = firstSibling(prevs, item);
      const bullet = (itemAt(struct, first)?.bullet ?? "").trim();
      const index = bullets.indexOf(bullet.replace(/^.*(?=[.)])/, "1"));
      const from = index === -1 ? bullets.length : index;
      const next = bullets[(from + step + bullets.length) % bullets.length];
      const cycled = struct.map((entry) =>
        entry.pos === first ? { ...entry, bullet: bulletString(next) } : entry,
      );
      const fixed = fixIndentation(fixBullets(cycled, prevs), parentsOf(struct));
      const written = applyStruct(moveTo(buffer, item), fixed, struct);
      return pointByBullet(buffer, written);
    });
  };

/** `org-cycle-list-bullet`, S-RIGHT on a bullet: `-`, `+`, `*` where it is indented, `1.` and `1)` in turn. */
export const cycleBulletForward: CoreCommand = withLineFeeds(cycleBullet(1));

/** `org-cycle-list-bullet` backward, S-LEFT on a bullet. */
export const cycleBulletBackward: CoreCommand = withLineFeeds(cycleBullet(-1));
