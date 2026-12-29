// Ports of the list structure functions in org-list.el. A structure lists the
// items of one list with its sublists; every position is an offset into the
// text the structure was read from. The Lisp name of each function is noted.

import { findIndexFrom, findLastIndexBefore } from "./iterate";
import { FULL_ITEM, ITEM, ITEM_PREFIX } from "./patterns";
import { indentation, isBlank } from "./source";
import {
  TextBuffer,
  deleteRegion,
  insertAt,
  insertBeforePoint,
  lineEnd,
  lineTextAt,
  replaceRegion,
  skipBackward,
} from "./text-buffer";

export interface StructItem {
  pos: number;
  ind: number;
  /** The bullet with its trailing whitespace. */
  bullet: string;
  counter: string | null;
  checkbox: string | null;
  tag: string | null;
  end: number;
}

export type Struct = StructItem[];

/** An item's previous sibling or its parent, by item position. */
export type Links = Map<number, number | null>;

/** A structure edit Org refuses, with the message it gives. */
export class ListError extends Error {}

export const itemAt = (struct: Struct, pos: number): StructItem | undefined =>
  struct.find((item) => item.pos === pos);

const byPosition = (struct: Struct): Map<number, StructItem> =>
  new Map(struct.map((item): [number, StructItem] => [item.pos, item]));

const sorted = (struct: Struct): Struct =>
  [...struct].sort((a, b) => a.pos - b.pos);

/** org-list-prevs-alist: the previous item is the first one that ends where this one starts. */
export const prevsOf = (struct: Struct): Links => {
  const firstEndingAt = struct.reduce(
    (ends, item) => (ends.has(item.end) ? ends : ends.set(item.end, item.pos)),
    new Map<number, number>(),
  );
  return new Map(
    struct.map((item): [number, number | null] => [
      item.pos,
      firstEndingAt.get(item.pos) ?? null,
    ]),
  );
};

interface Origin {
  ind: number;
  parent: number | null;
}

/** org-list-parents-alist: parents follow from indentation, ill-formed lists included. */
export const parentsOf = (struct: Struct): Links => {
  if (struct.length === 0) return new Map();
  const [top, ...rest] = struct;
  const start: { origins: Origin[]; previous: number; links: [number, number | null][] } = {
    origins: [{ ind: top.ind, parent: null }],
    previous: top.pos,
    links: [[top.pos, null]],
  };
  const { links } = rest.reduce(({ origins, previous, links: found }, item) => {
    const current = origins[0].ind;
    const next =
      current > item.ind
        ? closedSublist(origins, item.ind)
        : current < item.ind
          ? [{ ind: item.ind, parent: previous }, ...origins]
          : origins;
    return {
      origins: next,
      previous: item.pos,
      links: [...found, [item.pos, next[0].parent] as [number, number | null]],
    };
  }, start);
  return new Map(links);
};

/** The origins left when a sublist closes on an item indented by `ind`. */
const closedSublist = (origins: Origin[], ind: number): Origin[] => {
  const same = origins.findIndex((origin) => origin.ind === ind);
  if (same !== -1) return origins.slice(same);
  const shallower = origins.findIndex((origin) => origin.ind < ind);
  return shallower !== -1 ? origins.slice(shallower) : [{ ind, parent: null }];
};

export const nextItem = (prevs: Links, pos: number): number | null =>
  [...prevs.entries()].find(([, prev]) => prev === pos)?.[0] ?? null;

export const prevItem = (prevs: Links, pos: number): number | null =>
  prevs.get(pos) ?? null;

/** org-list-has-child-p: the item right after `pos` when it is indented deeper. */
export const firstChild = (struct: Struct, pos: number): number | null => {
  const index = struct.findIndex((item) => item.pos === pos);
  const next = struct[index + 1];
  return index !== -1 && next !== undefined && next.ind > struct[index].ind
    ? next.pos
    : null;
};

/** org-list-get-subtree: the items inside the item at `pos`. */
export const subtreeOf = (struct: Struct, pos: number): number[] => {
  const end = itemAt(struct, pos)?.end ?? pos;
  return struct
    .filter((item) => item.pos > pos && item.pos < end)
    .map((item) => item.pos);
};

export const childrenOf = (parents: Links, pos: number): number[] =>
  [...parents.entries()]
    .filter(([, parent]) => parent === pos)
    .map(([child]) => child);

/** org-list-get-list-begin: the first item of the sublist `pos` is in. */
export const firstSibling = (prevs: Links, pos: number): number => {
  const previous = prevItem(prevs, pos);
  return previous === null ? pos : firstSibling(prevs, previous);
};

export type ListType = "ordered" | "descriptive" | "unordered";

/** org-list-get-list-type: a sublist is what its first item makes it. */
export const listTypeAt = (struct: Struct, prevs: Links, pos: number): ListType => {
  const first = itemAt(struct, firstSibling(prevs, pos));
  if (first === undefined) return "unordered";
  return /[A-Za-z0-9]/.test(first.bullet)
    ? "ordered"
    : first.tag !== null
      ? "descriptive"
      : "unordered";
};

/** org-list-get-item-end-before-blank: the end of the item's last line that has text. */
export const endBeforeBlank = (text: string, item: StructItem): number =>
  lineEnd(text, skipBackward(text, Math.min(item.end, text.length), " \r\t\n"));

/** org-list-bullet-string: a bullet followed by exactly one space. */
export const bulletString = (bullet: string): string =>
  bullet.replace(/^(\S+)[ \t]*/, "$1 ");

/** org-list-struct-fix-ind: each item sits under its parent's text, or at the top item's column. */
export const fixIndentation = (
  struct: Struct,
  parents: Links,
  bulletSize?: number,
): Struct => {
  if (struct.length === 0) return struct;
  const topInd = struct[0].ind;
  return struct.slice(1).reduce<Struct>(
    (fixed, item) => {
      const parent = itemAt(fixed, parents.get(item.pos) ?? -1);
      const ind =
        parent === undefined
          ? topInd
          : (bulletSize ?? parent.bullet.length) + parent.ind;
      return [...fixed, { ...item, ind }];
    },
    [struct[0]],
  );
};

interface Ending {
  ind: number;
  pos: number;
}

/**
 * org-list-struct-fix-item-end: an item ends at the first later item or loose
 * text that is indented no deeper than it.
 */
export const fixItemEnds = (struct: Struct): Struct => {
  const items = byPosition(struct);
  const { endings } = struct.reduce<{ endings: Ending[]; seen: StructItem[] }>(
    ({ endings: found, seen }, item) => {
      const owner = items.has(item.end)
        ? undefined
        : seen.find((candidate) => candidate.end > item.end);
      const loose = items.has(item.end)
        ? []
        : [{ ind: owner ? owner.ind + 2 : 0, pos: item.end }];
      return {
        endings: [{ ind: item.ind, pos: item.pos }, ...loose, ...found],
        seen: [item, ...seen],
      };
    },
    { endings: [], seen: [] },
  );
  const ordered = endings
    .map((ending, index) => ({ ending, index }))
    .sort((a, b) => a.ending.pos - b.ending.pos || a.index - b.index)
    .map(({ ending }) => ending);
  return struct.map((item) => {
    const from = findIndexFrom(ordered, 0, ordered.length, ({ pos }) => pos > item.pos);
    const end = findIndexFrom(ordered, Math.max(from, 0), ordered.length, ({ ind }) => ind <= item.ind);
    return from === -1 || end === -1 ? item : { ...item, end: ordered[end].pos };
  });
};

const incremented = (bullet: string): string =>
  bullet.replace(/[0-9]+/, (number) => String(Number(number) + 1));

/**
 * org-list-struct-fix-bul: bullets follow the first item of their sublist,
 * numbers count up from 1, and a `[@N]` counter restarts the count.
 */
export const fixBullets = (struct: Struct, prevs: Links): Struct =>
  struct.reduce<Struct>((fixed, item) => {
    const previous = itemAt(fixed, prevItem(prevs, item.pos) ?? -1);
    const numeric = item.counter !== null && /[0-9]+/.test(item.counter);
    const counter = /[0-9]+/.exec(item.counter ?? "")?.[0] ?? "";
    const bullet =
      previous !== undefined && numeric && /[0-9]+/.test(previous.bullet)
        ? previous.bullet.replace(/[0-9]+/, counter)
        : previous !== undefined
          ? incremented(previous.bullet)
          : numeric && /[0-9]+/.test(item.bullet)
            ? item.bullet.replace(/[0-9]+/, counter)
            : item.bullet.replace(/[0-9]+|[A-Za-z]/, "1");
    return [...fixed, { ...item, bullet: bulletString(bullet) }];
  }, []);

const parentBox = (boxes: (string | null)[], own: string | null): string | null =>
  boxes.includes("[ ]") && boxes.includes("[X]")
    ? "[-]"
    : boxes.includes("[-]")
      ? "[-]"
      : boxes.includes("[X]")
        ? "[X]"
        : boxes.includes("[ ]")
          ? "[ ]"
          : own;

/** org-list-struct-fix-box: a parent's checkbox follows the boxes of its children. */
export const fixCheckboxes = (struct: Struct, parents: Links): Struct => {
  const boxedParents = struct
    .filter(
      (item) => item.checkbox !== null && childrenOf(parents, item.pos).length > 0,
    )
    .sort((a, b) => b.ind - a.ind);
  return boxedParents.reduce<Struct>((fixed, parent) => {
    const boxes = childrenOf(parents, parent.pos).map(
      (child) => itemAt(fixed, child)?.checkbox ?? null,
    );
    return fixed.map((item) =>
      item.pos === parent.pos
        ? { ...item, checkbox: parentBox(boxes, item.checkbox) }
        : item,
    );
  }, struct);
};

const sameItem = (a: StructItem, b: StructItem | undefined): boolean =>
  b !== undefined &&
  a.ind === b.ind &&
  a.bullet === b.bullet &&
  a.counter === b.counter &&
  a.checkbox === b.checkbox &&
  a.tag === b.tag &&
  a.end === b.end;

/** `indent-line-to` for the line at `pos`. Indentation that holds a tab is rewritten with spaces. */
const indentLineTo = (buffer: TextBuffer, pos: number, column: number): TextBuffer => {
  const blank = /^[ \t]*/.exec(lineTextAt(buffer.text, pos))?.[0] ?? "";
  const target = Math.max(column, 0);
  if (blank.includes("\t")) {
    return replaceRegion(buffer, pos, pos + blank.length, " ".repeat(target));
  }
  return blank.length < target
    ? insertAt(buffer, pos + blank.length, " ".repeat(target - blank.length))
    : deleteRegion(buffer, pos + target, pos + blank.length);
};

/**
 * The part of org-list-struct-apply-struct that rewrites an item's first
 * line: bullet, checkbox, then indentation.
 */
const modifyItem = (
  buffer: TextBuffer,
  item: StructItem,
  old: StructItem,
): TextBuffer => {
  const bullet = bulletString(item.bullet);
  const withBullet = bullet === old.bullet ? buffer : replaceBullet(buffer, item.pos, bullet);
  const withBox = replaceCheckbox(withBullet, item.pos, item.checkbox);
  const line = lineTextAt(withBox.text, item.pos);
  const width = /^[ \t]*/.exec(line)?.[0].length ?? 0;
  return indentation(line) === item.ind
    ? withBox
    : insertAt(
        deleteRegion(withBox, item.pos, item.pos + width),
        item.pos,
        " ".repeat(item.ind),
      );
};

/**
 * Org swaps the bullet with `insert-before-markers`, so a point on the old
 * bullet ends up after the new one, and it keeps the blanks that followed a
 * point inside the bullet.
 */
const replaceBullet = (buffer: TextBuffer, pos: number, bullet: string): TextBuffer => {
  const line = lineTextAt(buffer.text, pos);
  const match = FULL_ITEM.exec(line);
  if (match === null) return buffer;
  const start = pos + line.indexOf(match[1]);
  const end = start + match[1].length;
  const inside = buffer.point >= start && buffer.point <= end;
  const kept = inside ? (/^[ \t]+/.exec(buffer.text.slice(buffer.point, end))?.[0] ?? "") : "";
  const cleared = deleteRegion(buffer, start, end);
  const swapped = insertBeforePoint(cleared, start, bullet);
  return insertAt(swapped, start + bullet.length, kept);
};

const replaceCheckbox = (
  buffer: TextBuffer,
  pos: number,
  checkbox: string | null,
): TextBuffer => {
  const line = lineTextAt(buffer.text, pos);
  const match = FULL_ITEM.exec(line);
  const current = match?.[3] ?? null;
  if (match === null || current === checkbox) return buffer;
  const prefix = ITEM_PREFIX.exec(line)?.[0] ?? "";
  if (current !== null) {
    const at = pos + prefix.lastIndexOf(current);
    if (checkbox !== null) return replaceRegion(buffer, at, at + current.length, checkbox);
    const blanks = /[ \t]*$/.exec(line.slice(0, at - pos))?.[0].length ?? 0;
    return replaceRegion(buffer, at - blanks, at + current.length, "");
  }
  const bulletEnd = pos + line.indexOf(match[1]) + match[1].length;
  return match[2] === undefined
    ? insertAt(buffer, bulletEnd, `${checkbox} `)
    : insertAt(buffer, pos + line.indexOf("]", bulletEnd - pos) + 1, checkbox ?? "");
};

interface Slice {
  up: number;
  down: number;
  delta: number;
}

const lineStartsBetween = (text: string, from: number, to: number): number[] => {
  const starts = text
    .slice(from, to)
    .split("\n")
    .reduce<number[]>(
      (acc, line) => [...acc, acc[acc.length - 1] + line.length + 1],
      [from],
    );
  return starts.filter((start) => start < to);
};

/** The least indentation of the lines with text in [up, down). */
const leastIndentation = (text: string, up: number, down: number): number =>
  lineStartsBetween(text, up, down)
    .map((start) => lineTextAt(text, start))
    .filter((line) => !isBlank(line))
    .reduce((least, line) => Math.min(least, indentation(line)), Number.MAX_SAFE_INTEGER);

/**
 * org-list-struct-apply-struct: makes the text match `struct`, which must
 * have the items of `old` at the same positions. Lines of an item's body move
 * with its bullet, and point is carried along as a marker would be.
 */
export const applyStruct = (
  buffer: TextBuffer,
  struct: Struct,
  old: Struct,
): TextBuffer => {
  const { text } = buffer;
  const items = byPosition(struct);
  const oldItems = byPosition(old);
  const shift = (pos: number): number => {
    const now = items.get(pos);
    const before = oldItems.get(pos);
    return now && before
      ? now.ind + now.bullet.length - (before.ind + before.bullet.length)
      : 0;
  };
  const looseEnds = old
    .map((item) => item.end)
    .filter((end, index, ends) => !oldItems.has(end) && ends.indexOf(end) === index);
  const cuts = [...old.map((item) => item.pos), ...looseEnds].sort((a, b) => a - b);
  const slices: Slice[] = cuts.slice(0, -1).map((up, index) => {
    const down = cuts[index + 1];
    if (items.has(up)) return { up, down, delta: shift(up) };
    const child = old.find((item) => item.end === up);
    const ind = items.get(child?.pos ?? -1)?.ind ?? 0;
    return { up, down, delta: ind - leastIndentation(text, up, down) };
  });
  return slices.reduceRight((edited, { up, down, delta }) => {
    const body = lineStartsBetween(text, up, down).filter(
      (start) =>
        !isBlank(lineTextAt(text, start)) &&
        (start > up || !ITEM.test(lineTextAt(text, start))),
    );
    const shifted =
      delta === 0
        ? edited
        : body.reduceRight(
            (acc, start) =>
              indentLineTo(acc, start, indentation(lineTextAt(text, start)) + delta),
            edited,
          );
    const item = items.get(up);
    const before = oldItems.get(up);
    return item === undefined || before === undefined || sameItem(item, before)
      ? shifted
      : modifyItem(shifted, item, before);
  }, buffer);
};

/**
 * org-list-write-struct: repairs indentation, item ends, bullets and
 * checkboxes of `struct` under `parents`, then writes the result. `old` is
 * the structure the text still has when `struct` was changed beforehand.
 */
export const writeStruct = (
  buffer: TextBuffer,
  struct: Struct,
  parents: Links,
  old: Struct = struct,
): TextBuffer => {
  const ended = fixItemEnds(fixIndentation(struct, parents, 2));
  const bulleted = fixBullets(ended, prevsOf(ended));
  const boxed = fixCheckboxes(fixIndentation(bulleted, parents), parents);
  return applyStruct(buffer, boxed, old);
};

/** org-list-struct-outdent: the parents after items in [start, end) move out one level. */
export const outdentedParents = (
  struct: Struct,
  parents: Links,
  start: number,
  end: number,
): Links => {
  const { links } = [...parents.entries()].reduce<{
    links: [number, number | null][];
    moved: Map<number, number>;
  }>(
    ({ links: found, moved }, [item, parent]) => {
      if (item < start) return { links: [...found, [item, parent]], moved };
      if (item >= end) {
        const adopted = parent !== null && moved.has(parent) ? moved.get(parent) ?? null : parent;
        return { links: [...found, [item, adopted]], moved };
      }
      if (parent === null) throw new ListError("Cannot outdent top-level items");
      const next = new Map(moved).set(parent, item);
      return parent >= start
        ? { links: [...found, [item, parent]], moved: next }
        : { links: [...found, [item, parents.get(parent) ?? null]], moved: next };
    },
    { links: [], moved: new Map() },
  );
  return new Map(links);
};

/** org-list-struct-indent: the parents after items in [start, end) move in one level. */
export const indentedParents = (
  parents: Links,
  prevs: Links,
  start: number,
  end: number,
): Links => {
  const { links } = [...parents.entries()].reduce<{
    links: [number, number | null][];
    moved: Map<number, number | null>;
  }>(
    ({ links: found, moved }, [item, parent]) => {
      if (item < start) return { links: [...found, [item, parent]], moved };
      if (item >= end) {
        const adopted = parent !== null && moved.has(parent) ? moved.get(parent) ?? null : parent;
        return { links: [...found, [item, adopted]], moved };
      }
      const previous = prevItem(prevs, item);
      if (previous === null && (parent === null || parent < start)) {
        throw new ListError("Cannot indent the first item of a list");
      }
      const adopted =
        previous === null
          ? parent
          : previous < start
            ? previous
            : (moved.get(previous) ?? null);
      return {
        links: [...found, [item, adopted]],
        moved: new Map(moved).set(item, adopted),
      };
    },
    { links: [], moved: new Map() },
  );
  return new Map(links);
};

/** The item that holds `pos`, as org-list-insert-item picks it: the innermost, or failing that the last. */
export const itemHolding = (struct: Struct, pos: number): StructItem => {
  const limit = findIndexFrom(struct, 0, struct.length, (item) => item.pos > pos);
  const upTo = limit === -1 ? struct.length : limit;
  const holder = findLastIndexBefore(struct, upTo, 0, (item) => item.end >= pos);
  return holder === -1 ? struct[struct.length - 1] : struct[holder];
};

export interface ListEdit {
  buffer: TextBuffer;
  struct: Struct;
}

/**
 * org-list-swap-items: exchanges the item at `a` with the later item at `b`
 * of the same sublist. Blank lines after each stay where they are.
 */
export const swapItems = (
  { buffer, struct }: ListEdit,
  a: number,
  b: number,
): ListEdit => {
  const { text } = buffer;
  const itemA = itemAt(struct, a);
  const itemB = itemAt(struct, b);
  if (itemA === undefined || itemB === undefined) return { buffer, struct };
  const endA = endBeforeBlank(text, itemA);
  const endB = endBeforeBlank(text, itemB);
  const sizeA = endA - a;
  const sizeB = endB - b;
  const between = text.slice(endA, b);
  const inA = new Set([a, ...subtreeOf(struct, a)]);
  const inB = new Set([b, ...subtreeOf(struct, b)]);
  const moved = struct.map((item) => {
    if (item.pos < a) return item;
    if (inA.has(item.pos)) {
      return {
        ...item,
        pos: item.pos + endB - endA,
        end: item.end === itemA.end ? itemB.end : item.end + endB - endA,
      };
    }
    if (inB.has(item.pos)) {
      return {
        ...item,
        pos: item.pos + a - b,
        end: item.end === itemB.end ? a + sizeB + itemA.end - endA : item.end + a - b,
      };
    }
    return item.pos < b
      ? { ...item, pos: item.pos + sizeB - sizeA, end: item.end + sizeB - sizeA }
      : item;
  });
  return {
    buffer: insertAt(
      deleteRegion(buffer, a, endB),
      a,
      text.slice(b, endB) + between + text.slice(a, endA),
    ),
    struct: sorted(moved),
  };
};
