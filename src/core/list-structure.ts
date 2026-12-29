import { findIndexFrom, iterate } from "./iterate";
import {
  DRAWER,
  DRAWER_END,
  FULL_ITEM,
  ITEM,
  LIST_BLOCK_BEGIN,
  listBlockEnd,
} from "./patterns";
import {
  Source,
  contentEnd,
  endsWithNewline,
  indentation,
  isBlank,
} from "./source";

export interface ListItem {
  line: number;
  indent: number;
  bullet: string;
  counter: string | null;
  checkbox: string | null;
  tag: string | null;
  /** Line the item ends before. */
  end: number;
}

/** Every item of a list and its sublists, keyed by the line it starts on. */
export type ListStructure = Map<number, ListItem>;

interface Scan {
  line: number;
  /** Items still open, innermost last. */
  open: ListItem[];
}

const itemAt = (text: string, line: number): ListItem => {
  const match = FULL_ITEM.exec(text);
  const bullet = match?.[1] ?? "";
  return {
    line,
    indent: indentation(text),
    bullet,
    counter: match?.[2] ?? null,
    checkbox: match?.[3] ?? null,
    tag: /[-+*]/.test(bullet) ? (match?.[4] ?? null) : null,
    end: line,
  };
};

const startsTwoBlankLines = (src: Source, line: number): boolean =>
  [line, line + 1].every(
    (index) =>
      index < src.lines.length &&
      isBlank(src.lines[index]) &&
      endsWithNewline(src, index),
  );

/**
 * Line after the block or drawer opening at `line`, when it is closed before
 * `limit`. As in Org the search includes `line`, so a stray `:END:` closes
 * itself instead of hiding everything up to the next one.
 */
const afterBlockOrDrawer = (
  src: Source,
  line: number,
  limit: number,
): number => {
  const text = src.lines[line];
  const block = LIST_BLOCK_BEGIN.exec(text);
  const closing = block
    ? listBlockEnd(block[1])
    : DRAWER.test(text)
      ? DRAWER_END
      : null;
  const end =
    closing === null
      ? -1
      : findIndexFrom(src.lines, line, limit, (candidate) =>
          closing.test(candidate),
        );
  return (end === -1 ? line : end) + 1;
};

/**
 * Port of org-element--list-struct. Items nest by indentation; a list ends at
 * two blank lines, at text indented no deeper than its first item, or at
 * `limit`. Blocks and drawers are skipped so bullets inside them do not count.
 */
export function listStructure(
  src: Source,
  first: number,
  limit: number,
): ListStructure {
  const structure: ListStructure = new Map();
  const close = (items: ListItem[], end: number) =>
    items.forEach((item) => structure.set(item.line, { ...item, end }));

  iterate<Scan>({ line: first, open: [] }, ({ line, open }) => {
    if (line >= limit) {
      close(open, contentEnd(src, limit, first));
      return undefined;
    }
    if (startsTwoBlankLines(src, line)) {
      close(open, line);
      return undefined;
    }
    const text = src.lines[line];
    if (isBlank(text)) return { line: line + 1, open };

    const isItem = ITEM.test(text);
    const indent = indentation(text);
    const outer = open.filter((item) => item.indent < indent);
    close(
      open.filter((item) => item.indent >= indent),
      isItem ? line : contentEnd(src, line, first),
    );
    if (isItem) return { line: line + 1, open: [...outer, itemAt(text, line)] };
    return outer.length === 0
      ? undefined
      : { line: afterBlockOrDrawer(src, line, limit), open: outer };
  });
  return structure;
}
