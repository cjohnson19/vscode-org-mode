import { CommandContext, EditResult } from "./edit";
import { elementPathAt } from "./entry";
import { withLineFeeds } from "./line-feeds";
import { parseOrg } from "./parse";
import { DRAWER } from "./patterns";
import { hasSelection } from "./selection";
import { createSource, indentation } from "./source";
import { notice } from "./structure";
import {
  TextBuffer,
  atLineEnd,
  atLineStart,
  insert,
  insertAt,
  lineStart,
  lineTextAt,
  moveTo,
  resultOf,
  skipBackward,
  skipForward,
} from "./text-buffer";
import { todoKeywordsOf } from "./todo-keywords";

/**
 * The part of `org--get-expected-indentation` for the first line of an
 * element, here the one that starts at `offset`: as far in as the element
 * before it, or as the block or drawer around it when it is the first there.
 */
const indentationOfElementAt = (
  ctx: CommandContext,
  text: string,
  offset: number,
): number => {
  if (offset === 0) return 0;
  const src = createSource(text);
  const tree = parseOrg(text, { todoKeywords: todoKeywordsOf(ctx.settings.todo) });
  const path = elementPathAt(src, tree, offset - 1);
  const before = path.find(({ end }) => end <= offset);
  const inside = path[path.length - 1];
  const like = before ?? inside;
  if (like === undefined || like.type === "headline") return 0;
  if (like.type === "footnote-definition") {
    return before === undefined ? 0 : indentationOfElementAt(ctx, text, before.begin);
  }
  return indentation(lineTextAt(text, like.begin));
};

const atCursor = (text: string, point: number, name: string): EditResult => {
  const start = atLineStart({ text, point })
    ? { text, point }
    : insert({ text, point }, "\n");
  const opened = insert(start, `:${name}:\n`);
  return resultOf(text, moveTo(insert(opened, "\n:END:\n"), opened.point));
};

const aroundSelection = (ctx: CommandContext, name: string): EditResult => {
  const { text } = ctx.src;
  const from = lineStart(text, ctx.selection.start);
  if (/^\*+ /m.test(text.slice(from, ctx.selection.end))) {
    return notice("Drawers cannot contain headlines");
  }
  const start = lineStart(text, skipForward(text, from, " \t\n\r"));
  const end = skipBackward(text, ctx.selection.end, " \r\t\n");
  if (end <= start) return atCursor(text, ctx.cursor, name);
  const opening = `:${name}:\n`;
  const opened = insertAt({ text, point: end }, start, opening);
  const indent = " ".repeat(indentationOfElementAt(ctx, opened.text, start));
  const indented = insertAt(opened, start, indent);
  const closed: TextBuffer = insert(
    moveTo(indented, end + opening.length + indent.length),
    `\n${indent}:END:`,
  );
  const whole = atLineEnd(closed) ? closed : insert(closed, "\n");
  return resultOf(text, moveTo(whole, closed.point - ":END:".length - 1));
};

/**
 * `org-insert-drawer`, C-c C-x d: an empty drawer at the cursor, on lines of
 * its own, or with a selection a drawer around the lines it covers.
 */
export const insertDrawer = (
  ctx: CommandContext,
  name: string,
): EditResult | undefined =>
  withLineFeeds((at) => {
    if (!DRAWER.test(`:${name}:`)) return notice("Invalid drawer name");
    return hasSelection(at)
      ? aroundSelection(at, name)
      : atCursor(at.src.text, at.cursor, name);
  })(ctx);
