import { CommandContext, CoreCommand, EditResult, createContext } from "./edit";
import { Item, OrgElement } from "./element-types";
import { headingFields } from "./entry";
import { iterate } from "./iterate";
import { withLineFeeds } from "./line-feeds";
import { cycleBulletForward, inItem, listAtCursorLine, onItemLine, repairList } from "./list-commands";
import {
  COMMENT,
  DRAWER_END,
  HEADLINE,
  ITEM,
  PLANNING,
  PROPERTIES,
  PROPERTY_LINE,
} from "./patterns";
import { hasSelection } from "./selection";
import { createSource, indentation, isBlank } from "./source";
import { notice } from "./structure";
import { tableAt } from "./table-state";
import { insertTableRule } from "./table-commands";
import {
  TextBuffer,
  lineEnd,
  lineStart,
  lineTextAt,
  replaceRegion,
  resultOf,
  skipForward,
} from "./text-buffer";
import { flattenElements } from "./traverse";

/** The text being changed, with the end of the lines to change kept as Emacs keeps a marker. */
interface Region extends TextBuffer {
  end: number;
}

const replace = (region: Region, start: number, end: number, text: string): Region => ({
  ...replaceRegion(region, start, end, text),
  end: replaceRegion({ text: region.text, point: region.end }, start, end, text).point,
});

/** Replaces the way Org's own edits do: a point anywhere in the old text or right behind it ends up in front. */
const rewrite = (region: Region, start: number, end: number, text: string): Region =>
  replace(replace(region, start, end, ""), start, start, text);

const nextLine = (text: string, offset: number): number =>
  Math.min(lineEnd(text, offset) + 1, text.length);

const indentEnd = (text: string, offset: number): number => skipForward(text, offset, " \t");

/**
 * Rewrites what a line starts with, given its indentation and the first
 * character of its text. That character is replaced along with the rest, as
 * it is in Org, so a point in front of it goes to the start of the line.
 */
const prefixText = (
  region: Region,
  at: number,
  rewritten: (indent: string, first: string) => string,
): Region => {
  const start = indentEnd(region.text, at);
  const text = rewritten(region.text.slice(at, start), region.text[start]);
  return replace(region, at, start + 1, text);
};

/** Runs `step` at the start of each line up to the region's end; it says where the next line to look at starts. */
const eachLine = (
  region: Region,
  from: number,
  step: (region: Region, at: number) => { region: Region; next: number },
): Region =>
  iterate({ region, next: from }, (state) =>
    state.next < state.region.end ? step(state.region, state.next) : undefined,
  ).region;

/** Runs `edit` on each line that starts in the region. */
const editLines = (
  region: Region,
  from: number,
  edit: (region: Region, at: number, line: string) => Region,
): Region =>
  eachLine(region, from, (current, at) => {
    const edited = edit(current, at, lineTextAt(current.text, at));
    const next = lineEnd(edited.text, at) + 1;
    return { region: edited, next };
  });

/**
 * Whether the line at an offset of the text as it is now starts a list item.
 * The lines still to come are as they were, so this looks them up in the
 * document the command started from.
 */
const itemLineIn =
  (ctx: CommandContext) =>
  ({ text }: Region, at: number): boolean =>
    onItemLine({ ...ctx, cursor: at - text.length + ctx.src.text.length });

const isHeading = (text: string, at: number): boolean => HEADLINE.test(lineTextAt(text, at));

/** The level of the heading above the line at `at`, that line included; 0 before the first. */
const levelAt = (text: string, at: number): number => {
  const stars = [...text.slice(0, lineEnd(text, at)).matchAll(/^\*+(?= )/gm)].pop();
  return stars?.[0].length ?? 0;
};

const lineSpan = (
  ctx: CommandContext,
  skipComments: boolean,
): { start: number; region: Region } => {
  const { src, cursor, selection } = ctx;
  const { text } = src;
  const selected = hasSelection(ctx);
  const first = selected && !skipComments ? selection.start : lineStart(text, selected ? selection.start : cursor);
  const pastComments = skipComments
    ? iterate(first, (at) =>
        at < text.length && COMMENT.test(lineTextAt(text, at)) ? nextLine(text, at) : undefined,
      )
    : first;
  const start =
    selected || skipComments
      ? lineStart(text, skipForward(text, pastComments, " \r\t\n"))
      : first;
  const endLine = lineEnd(text, selection.end);
  const wholeLine = skipComments && lineStart(text, selection.end) !== selection.end;
  const end = !selected ? lineEnd(text, cursor) : wholeLine ? endLine : selection.end;
  return { start, region: { text, point: cursor, end } };
};

/** The blank lines at an element's end, counted in the text: Org's own count is one too many for `: text`. */
const blankLinesAfter = (text: string, { begin, end }: OrgElement): number =>
  (/\n((?:[ \t]*\n)*)$/.exec(text.slice(begin, end))?.[1] ?? "").split("\n").length - 1;

/** An element's lines, moved to the left margin; the first may start behind a bullet. */
const elementLines = (text: string, element: OrgElement): string[] => {
  const { begin, end } = element;
  const lines = text.slice(begin, end).replace(/\n$/, "").split("\n");
  const own = lines.slice(0, lines.length - blankLinesAfter(text, element));
  const behindBullet = lineStart(text, begin) !== begin;
  const margin = Math.min(
    ...own.slice(behindBullet ? 1 : 0).filter((line) => !isBlank(line)).map(indentation),
  );
  return own.map((line, index) =>
    index === 0 && behindBullet
      ? line
      : " ".repeat(isBlank(line) ? 0 : indentation(line) - margin) + line.trimStart(),
  );
};

/** `org-list-to-subtree`: the lines of an item as an entry, its sub-items as entries below that one. */
const itemAsEntry = (
  ctx: CommandContext,
  text: string,
  item: Item,
  level: number,
): string[] => {
  const { all, done } = ctx.settings.todo;
  const open = all.find((keyword) => !done.includes(keyword)) ?? "TODO";
  const keyword = { on: done[0] ?? "DONE", off: open, trans: open };
  const [first, ...rest] = item.children.flatMap((child, index) => [
    ...(child.type === "plain-list"
      ? [
          ...(index === 0 ? [""] : []),
          ...child.children.flatMap((sub) => itemAsEntry(ctx, text, sub as Item, level + 1)),
        ]
      : elementLines(text, child)),
    ...(index === item.children.length - 1
      ? []
      : Array.from({ length: blankLinesAfter(text, child) }, () => "")),
  ]);
  const head = [
    "*".repeat(level),
    " ",
    item.checkbox === null ? "" : `${keyword[item.checkbox]} `,
    item.tag === null ? "" : ` ${item.tag} `,
    first ?? "",
  ].join("");
  return [head, ...rest];
};

/** Turns the list items that start in the region's part of the list at `at` into entries. */
const listToEntries = (
  ctx: CommandContext,
  region: Region,
  at: number,
): { region: Region; next: number } => {
  const { text, end } = region;
  const lastLine = lineStart(text, end) === end ? end : nextLine(text, end);
  const part = text.slice(at, lastLine);
  const list = flattenElements(createContext(part, { config: ctx.config }).tree).find(
    ({ type }) => type === "plain-list",
  );
  if (list === undefined) return { region, next: nextLine(text, at) };
  const level = levelAt(text, at) + 1;
  const entries = list.children
    .flatMap((item) => itemAsEntry(ctx, part, item as Item, level))
    .map((line) => `${line}\n`)
    .join("");
  const removed = replace(region, at, at + (list.contentsEnd ?? list.end), "");
  return { region: replace(removed, at, at, entries), next: at + entries.length };
};

/**
 * `org-toggle-heading`: headings lose their stars, items become entries and
 * other lines become headings, by what the first line is. New headings go
 * one level below the entry they are in, or have as many stars as asked for.
 */
export const toggleHeading = (ctx: CommandContext, stars?: number): EditResult | undefined =>
  withLineFeeds((at) => {
    const { start, region } = lineSpan(at, true);
    const { text } = at.src;
    const onItem = itemLineIn(at);
    const convert = (): Region => {
      if (isHeading(text, start)) {
        return editLines(region, start, (current, line, content) =>
          replace(current, line, line + (/^\*+ +/.exec(content)?.[0].length ?? 0), ""),
        );
      }
      if (onItem(region, start)) {
        return eachLine(region, start, (current, line) =>
          onItem(current, line)
            ? listToEntries(at, current, line)
            : { region: current, next: lineEnd(current.text, line) + 1 },
        );
      }
      const prefix = `${"*".repeat(stars ?? levelAt(text, start) + 1)} `;
      return editLines(region, start, (current, line, content) =>
        isBlank(content) || HEADLINE.test(content) || COMMENT.test(content) || onItem(current, line)
          ? current
          : prefixText(current, line, (_, text) => prefix + text),
      );
    };
    const converted = convert();
    return converted.text === text
      ? notice("Cannot toggle heading from here")
      : resultOf(text, converted);
  })(ctx);

const setIndentation = (region: Region, at: number, column: number): Region => {
  const current = region.text.slice(at, indentEnd(region.text, at));
  const width = indentation(lineTextAt(region.text, at));
  if (width === column) return region;
  const end = at + current.length;
  return width < column
    ? replace(region, end, end, " ".repeat(column - width))
    : current.includes("\t")
      ? replace(region, at, end, " ".repeat(column))
      : replace(region, at + column, end, "");
};

const nextHeadingAt = (text: string, from: number): number => {
  const found = text.slice(from).search(/^\*+ /m);
  return found === -1 ? text.length : from + found;
};

/** Moves the text from `from` to the next heading so that its leftmost line is at `column`. */
const shiftSection = (
  region: Region,
  from: number,
  column: number,
): { region: Region; next: number } => {
  const { text } = region;
  const stop = Math.min(region.end, nextHeadingAt(text, from));
  if (from >= stop) return { region, next: from };
  const isText = (line: string): boolean => !isBlank(line) && !HEADLINE.test(line);
  const starts = createSource(text.slice(from, stop)).starts.map((start) => from + start);
  const lines = starts.filter((start) => start < stop && isText(lineTextAt(text, start)));
  const margin = Math.min(...lines.map((start) => indentation(lineTextAt(text, start))));
  // From the last line up, so the lines still to move stay where they are.
  const shifted = lines.reduceRight(
    (current, start) =>
      setIndentation(current, start, indentation(lineTextAt(text, start)) + column - margin),
    region,
  );
  return { region: shifted, next: stop + shifted.text.length - text.length };
};

/** `org-list--delete-metadata`: removes tags, planning line, properties and the blank lines after them. */
const withoutMetadata = (ctx: CommandContext, region: Region, at: number): Region => {
  const { text } = region;
  const line = lineTextAt(text, at);
  const lineStop = at + line.length;
  const tags =
    headingFields(line, ctx.settings.todo).tags.length === 0
      ? 0
      : (/[ \t]+:\S+:[ \t]*$/.exec(line)?.[0].length ?? 0);
  const body = createSource(text.slice(Math.min(lineStop + 1, text.length)));
  const planning = PLANNING.test(body.lines[0] ?? "") ? 1 : 0;
  const properties = PROPERTIES.test(body.lines[planning] ?? "")
    ? body.lines.slice(planning + 1).findIndex((entry) => !PROPERTY_LINE.test(entry) || DRAWER_END.test(entry))
    : -1;
  const drawerEnd = planning + 1 + properties;
  const past =
    properties !== -1 && DRAWER_END.test(body.lines[drawerEnd]) ? drawerEnd + 1 : planning;
  const textLine = body.lines.slice(past).findIndex((entry) => !isBlank(entry));
  const bodyStart = Math.min(lineStop + 1, text.length);
  const bodyStop = textLine === -1 ? text.length : bodyStart + body.starts[past + textLine];
  return replace(replace(region, bodyStart, bodyStop, ""), lineStop - tags, lineStop, "");
};

/** Runs `repairList` on the list with an item at `at`, which brings the checkboxes above it up to date. */
const repairedAt = (ctx: CommandContext, region: Region, at: number): Region => {
  const { text, point, end } = region;
  const pointAfter = (cursor: number): TextBuffer => {
    const here = createContext(text, { cursor: at, config: ctx.config });
    const found = listAtCursorLine(here);
    if (found === undefined) return { text, point: cursor };
    const { changes } = repairList(here) ?? { changes: [] };
    return changes.reduce(
      (buffer, change) => replaceRegion(buffer, change.start, change.end, change.text),
      { text, point: cursor },
    );
  };
  return { ...pointAfter(point), end: pointAfter(end).point };
};

/** Takes the footnote definitions out of the region: a list cannot go on behind one. */
const withoutFootnotes = (
  region: Region,
  start: number,
): { region: Region; definitions: string[] } => {
  const { text, end } = region;
  const found = flattenElements(createContext(text).tree).filter(
    ({ type, begin }) => type === "footnote-definition" && begin >= start && begin < end,
  );
  return {
    region: found.reduceRight(
      (current, definition) => replace(current, definition.begin, definition.end, ""),
      region,
    ),
    // Org puts them back last one first.
    definitions: found
      .map((one) => text.slice(one.begin, one.end) + "\n".repeat(Math.max(2 - one.postBlank, 0)))
      .reverse(),
  };
};

const insertFootnotes = (region: Region, offset: number, definitions: string[]): Region => {
  if (definitions.length === 0) return region;
  const { text } = region;
  const at = lineStart(text, offset) === offset ? offset : nextLine(text, offset);
  const separator = at > 0 && text[at - 1] !== "\n" ? "\n" : "";
  return replace(region, at, at, separator + definitions.join(""));
};

const BULLET = "- ";

/** Turns the headings of the region into items as deep as they were below the first, with their text. */
const headingsToItems = (ctx: CommandContext, start: number, from: Region): Region => {
  const { region: whole, definitions } = withoutFootnotes(from, start);
  const { done } = ctx.settings.todo;
  interface Progress {
    region: Region;
    at: number;
    reference: number;
  }
  const { region } = iterate<Progress>(
    { region: whole, at: start, reference: levelAt(whole.text, start) },
    ({ region: current, at, reference }) => {
      if (at >= current.end) return undefined;
      const { level, todoKeyword } = headingFields(lineTextAt(current.text, at), ctx.settings.todo);
      const depth = Math.max(level - reference, 0);
      const bare = withoutMetadata(ctx, current, at);
      const line = lineTextAt(bare.text, at);
      const stars = /^\*+ +/.exec(line)?.[0].length ?? line.length;
      const keywordEnd = stars + (todoKeyword?.length ?? 0);
      const title = at + indentEnd(line, keywordEnd);
      const box = todoKeyword === null ? "" : done.includes(todoKeyword) ? "[X] " : "[ ] ";
      const item = replace(
        rewrite(bare, at, title, BULLET + box),
        at,
        at,
        " ".repeat(depth * BULLET.length),
      );
      const written = todoKeyword === null ? item : repairedAt(ctx, item, at);
      const { region: shifted, next } = shiftSection(
        written,
        nextLine(written.text, at),
        (depth + 1) * BULLET.length,
      );
      return { region: shifted, at: next, reference: Math.min(level, reference) };
    },
  );
  return insertFootnotes(region, region.end, definitions);
};

/** Makes the region one item, with every line after the first as its body. */
const regionToItem = (ctx: CommandContext, start: number, from: Region): Region => {
  const { region: whole, definitions } = withoutFootnotes(from, start);
  const column = indentation(lineTextAt(whole.text, start)) + BULLET.length;
  const at = indentEnd(whole.text, start);
  const item = replace(whole, at, at, BULLET);
  const region = eachLine(item, nextLine(item.text, start), (current, line) => {
    const { region: shifted, next } = shiftSection(current, line, column);
    return { region: shifted, next: lineEnd(shifted.text, next) + 1 };
  });
  if (definitions.length === 0) return region;
  const list = flattenElements(createContext(region.text, { config: ctx.config }).tree).find(
    ({ type, begin, end }) => type === "plain-list" && begin <= at && at < end,
  );
  return insertFootnotes(region, list?.end ?? region.end, definitions);
};

/**
 * `org-toggle-item`: items lose their bullets, headings become items with
 * their text and other lines become items, by what the first line is. With
 * `single`, other lines become one item together.
 */
export const toggleItem = (ctx: CommandContext, single = false): EditResult =>
  withLineFeeds((at) => {
    const { start, region } = lineSpan(at, false);
    const { text } = at.src;
    const onItem = itemLineIn(at);
    const convert = (): Region => {
      if (onItem(region, start)) {
        return editLines(region, start, (current, line, content) => {
          if (!onItem(current, line)) return current;
          const bullet = ITEM.exec(content)?.[0].length ?? 0;
          return replace(current, indentEnd(current.text, line), line + bullet, "");
        });
      }
      if (isHeading(text, start)) return headingsToItems(at, start, region);
      if (single) return regionToItem(at, start, region);
      return editLines(region, start, (current, line, content) => {
        return isBlank(content) || HEADLINE.test(content) || onItem(current, line)
          ? current
          : prefixText(current, line, (indent, text) => indent + BULLET + text);
      });
    };
    return resultOf(text, convert());
  })(ctx) ?? { changes: [] };

/** C-c -: a rule in a table, items out of a selection or a plain line, the next bullet in a list. */
export const ctrlCMinus: CoreCommand = (ctx) => {
  if (tableAt(ctx) !== undefined) return insertTableRule(ctx);
  if (hasSelection(ctx) || !inItem(ctx)) return toggleItem(ctx);
  return cycleBulletForward(ctx) ?? notice("Not at an item");
};

/** C-c * outside a table. */
export const ctrlCStar: CoreCommand = (ctx) =>
  tableAt(ctx) === undefined ? toggleHeading(ctx) : undefined;
