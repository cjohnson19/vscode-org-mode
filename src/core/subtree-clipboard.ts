import { CommandContext, CoreCommand, EditResult } from "./edit";
import { Headline, OrgData } from "./element-types";
import { FoldRange } from "./folding";
import { findIndexFrom, findLastIndexBefore } from "./iterate";
import { withLineFeeds } from "./line-feeds";
import { HEADLINE } from "./patterns";
import { TextRange, isSubtreeText, subtreeAtLevel } from "./refile";
import { ancestorsOf, childHeadlines, entryAtCursor, parentOf } from "./selection";
import { createSource, lineAt } from "./source";
import { cursorLine, notice, onHeadingLine } from "./structure";
import { tagsColumn } from "./tags";
import {
  TextBuffer,
  atLineStart,
  deleteRegion,
  insert,
  lineStart,
  lineTextAt,
  moveTo,
  resultOf,
} from "./text-buffer";

/** `org-mark-subtree`, C-c @: selects the entry's subtree, or that of its ancestor `up` levels above. */
export const markSubtree = (ctx: CommandContext, up = 0): EditResult => {
  const entry = entryAtCursor(ctx);
  if (entry === null) return notice("Not in a subtree");
  const lineage = [...ancestorsOf(ctx, entry), entry];
  const marked = lineage[Math.max(lineage.length - 1 - Math.max(Math.ceil(up), 0), 0)];
  return { changes: [], cursor: marked.begin, anchor: marked.end };
};

/** The subtree at the cursor and the `count - 1` siblings of its level after it. */
const subtreesAt = (ctx: CommandContext, count: number): TextRange | null => {
  const entry = entryAtCursor(ctx);
  if (entry === null) return null;
  const owner: Headline | OrgData = parentOf(ctx, entry) ?? ctx.tree;
  const siblings = childHeadlines(owner);
  const taken = siblings
    .slice(siblings.indexOf(entry))
    .filter(({ level }) => level === entry.level)
    .slice(0, Math.max(count, 1));
  return { start: entry.begin, end: taken[taken.length - 1].end };
};

export interface TakenSubtrees {
  /** What goes to the clipboard; undefined when there is no subtree here. */
  text?: string;
  result: EditResult;
}

/** `org-copy-subtree`, and with `cut` `org-cut-subtree`: `count` subtrees from the one at the cursor on. */
export const takeSubtrees = (
  ctx: CommandContext,
  count = 1,
  cut = false,
): TakenSubtrees => {
  const range = subtreesAt(ctx, count);
  if (range === null) return { result: notice("Before first heading") };
  const text = ctx.src.text.slice(range.start, range.end);
  const message = `${cut ? "Cut" : "Copied"}: Subtree(s) with ${text.length} characters`;
  return {
    text,
    result: cut
      ? { changes: [{ ...range, text: "" }], cursor: range.start, message }
      : { changes: [], message },
  };
};

/**
 * The prefix argument of `org-paste-subtree`: a level to paste at, a sibling
 * after the entry at the cursor (C-u), or its first child (C-u C-u).
 */
export type PastePlace = number | "sibling" | "child";

const levelOf = (line: string): number => /^\*+/.exec(line)?.[0].length ?? 0;

const isHeadingLine = (line: string): boolean => HEADLINE.test(line);

interface Around {
  /** Level of the entry at the cursor; 0 before the first heading. */
  own: number;
  /** Levels of the headings around the cursor, 1 where there is none. */
  previous: number;
  next: number;
}

/** Says whether a line shows. Org pastes by the headings it shows, not by those in a closed fold. */
type Shown = (line: number) => boolean;

const shownOutside =
  (folds: FoldRange[]): Shown =>
  (line) =>
    !folds.some(({ start, end }) => start < line && line <= end);

const levelsAround = (ctx: CommandContext, shown: Shown): Around => {
  const { lines } = ctx.src;
  const upTo = Math.min(cursorLine(ctx) + 1, lines.length);
  const showsHeading = (text: string, line: number): boolean => isHeadingLine(text) && shown(line);
  const own = findLastIndexBefore(lines, upTo, 0, isHeadingLine);
  const above = findLastIndexBefore(lines, upTo, 0, showsHeading);
  const below = findIndexFrom(lines, upTo, lines.length, showsHeading);
  return {
    own: own === -1 ? 0 : levelOf(lines[own]),
    previous: above === -1 ? 1 : levelOf(lines[above]),
    next: below === -1 ? 1 : levelOf(lines[below]),
  };
};

/** The start of the next heading that shows below the line of `offset`, on a line of its own at the end of the text. */
const beforeNextHeading = (buffer: TextBuffer, shown: Shown): TextBuffer => {
  const { text, point } = buffer;
  const src = createSource(text);
  const heading = findIndexFrom(
    src.lines,
    lineAt(src, point) + 1,
    src.lines.length,
    (line, index) => isHeadingLine(line) && shown(index),
  );
  const target = moveTo(buffer, heading === -1 ? text.length : src.starts[heading]);
  return atLineStart(target) ? target : insert(target, "\n");
};

/** The last line with text of the subtree `offset` is in, as `org-end-of-subtree` finds it. */
const endOfSubtree = (buffer: TextBuffer): TextBuffer => {
  const { text, point } = buffer;
  const lines = text.split("\n");
  const line = text.slice(0, point).split("\n").length - 1;
  const own = findLastIndexBefore(lines, line + 1, 0, isHeadingLine);
  const level = own === -1 ? 0 : levelOf(lines[own]);
  const next = findIndexFrom(
    lines,
    own + 1,
    lines.length,
    (candidate) => isHeadingLine(candidate) && levelOf(candidate) <= level,
  );
  const end = next === -1 ? text.length : lines.slice(0, next).join("\n").length;
  return moveTo(buffer, text.slice(0, end).replace(/[\n\t ]+$/, "").length);
};

/**
 * `org-paste-subtree`, C-c C-x C-y: puts subtree `text` before the next
 * heading, at the lower of the levels around the cursor so that it stands on
 * its own. On the start of a heading it goes right there at that level, and
 * stars typed on an otherwise empty line give the level to use. Headings in
 * the closed `folds` do not count, so below a folded heading the subtree goes
 * behind what the fold hides.
 */
export const pasteSubtree = (
  ctx: CommandContext,
  text: string,
  place?: PastePlace,
  folds: FoldRange[] = [],
): EditResult | undefined => {
  const tree = text.replace(/\r\n/g, "\n");
  if (!isSubtreeText(tree)) {
    return notice("The clipboard does not hold a subtree. Use the editor's own paste for it");
  }
  const paste: CoreCommand = (at) => {
    const start: TextBuffer = { text: at.src.text, point: at.cursor };
    const line = lineTextAt(start.text, start.point);
    const shown = shownOutside(folds);
    const { own, previous, next } = levelsAround(at, shown);
    const typedStars =
      typeof place !== "number" &&
      /^\*+[ \t]*$/.test(line) &&
      start.text[start.point] !== "*";
    const onHeading = atLineStart(start) && onHeadingLine(at);
    const level =
      typeof place === "number"
        ? place
        : typedStars || place === "sibling" || (place === undefined && onHeading)
          ? own
          : Math.max(place === "child" ? previous + 1 : 0, previous, next);
    if (level < 1) return notice("Before first heading");
    const begin = lineStart(start.text, start.point);
    const cleared = typedStars
      ? moveTo(
          deleteRegion(start, begin, Math.min(begin + line.length + 1, start.text.length)),
          begin,
        )
      : start;
    const stays =
      atLineStart(cleared) &&
      isHeadingLine(lineTextAt(cleared.text, cleared.point)) &&
      (place === undefined || typeof place === "number");
    const starsLine = cursorLine(at);
    const shownNow: Shown = typedStars
      ? (index) => shown(index < starsLine ? index : index + 1)
      : shown;
    const target = stays
      ? cleared
      : beforeNextHeading(place === "sibling" ? endOfSubtree(cleared) : cleared, shownNow);
    const first = levelOf(tree.split("\n").find(isHeadingLine) ?? "");
    const body = tree.endsWith("\n") ? tree : `${tree}\n`;
    const pasted = first === level ? body : subtreeAtLevel(body, level, tagsColumn(at));
    const inserted = insert(target, pasted);
    const heading = /^\*/m.exec(pasted)?.index ?? 0;
    return resultOf(
      start.text,
      moveTo(inserted, target.point + heading),
      `Clipboard pasted as level ${level} subtree`,
    );
  };
  return withLineFeeds(paste)(ctx);
};
