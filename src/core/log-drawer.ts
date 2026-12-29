// Where Org keeps what it logs about an entry: the LOGBOOK drawer of
// `org-log-into-drawer', found or made the way `org-log-beginning' and the
// drawer part of `org-clock-find-position' do it. Clock lines, state changes
// and notes all go through `logDrawer'.

import { CommandContext, TextChange } from "./edit";
import { lastTextLine } from "./element-lines";
import { Drawer, Headline, OrgElement, PlainList } from "./element-types";
import { headingLineOf, planningOf, propertyDrawerOf } from "./entry";
import { HEADLINE } from "./patterns";
import { entryProperty } from "./properties";
import { Source, contentEnd, indentation, lineAt, skipBlank } from "./source";
import { TextBuffer, insertAt, insertBeforePoint } from "./text-buffer";
import { flattenElements } from "./traverse";

/** The last of the `#+STARTUP:` words in `values` the file gives, as that word's value. */
const startupOption = <T>(
  ctx: CommandContext,
  values: Record<string, T>,
): T | undefined => {
  const given = ctx.settings.startup.filter((word) => word in values);
  return given.length > 0 ? values[given[given.length - 1]] : undefined;
};

/**
 * `org-log-into-drawer': the drawer an entry's notes and state changes go
 * in, or null when they go right under the heading. An inherited
 * LOG_INTO_DRAWER property wins over `#+STARTUP: logdrawer`, which wins over
 * the `org.logIntoDrawer` setting.
 */
export const logIntoDrawer = (ctx: CommandContext, headline: Headline): string | null => {
  const property = entryProperty(ctx, headline, "LOG_INTO_DRAWER", {
    inherit: true,
    literalNil: true,
  });
  if (property === "nil") return null;
  if (property === "t") return "LOGBOOK";
  if (property !== null) return property;
  const setting =
    startupOption(ctx, { logdrawer: true, nologdrawer: false }) ??
    ctx.config.get<boolean | string>("logIntoDrawer", false);
  if (typeof setting === "string") return setting === "" ? null : setting;
  return setting ? "LOGBOOK" : null;
};

/** `org-log-states-order-reversed': true when a new log line goes above the older ones. */
export const logStatesOrderReversed = (ctx: CommandContext): boolean =>
  startupOption(ctx, { logstatesreversed: true, nologstatesreversed: false }) ??
  ctx.config.get<boolean>("logStatesOrderReversed", true);

/** The elements of an entry's own text, nested ones included, in document order. */
export const entryElements = (headline: Headline): OrgElement[] => {
  const [section] = headline.children;
  return section?.type === "section" ? flattenElements(section).slice(1) : [];
};

/** The first drawer called `name` in an entry's own text; the name's case does not matter. */
export const entryDrawer = (headline: Headline, name: string): Drawer | null =>
  entryElements(headline).find(
    (element): element is Drawer =>
      element.type === "drawer" && element.name.toUpperCase() === name.toUpperCase(),
  ) ?? null;

const metaData = (headline: Headline): OrgElement | null =>
  propertyDrawerOf(headline) ?? planningOf(headline);

/**
 * `org-end-of-meta-data': the start of the line after an entry's planning
 * line and property drawer. At the end of a text with no final newline this
 * is not the start of a line.
 */
export const metaDataEnd = (src: Source, headline: Headline): number => {
  const last = metaData(headline);
  const line = last === null ? headingLineOf(src, headline) : lastTextLine(src, last);
  return src.starts[line + 1];
};

const columnAt = (src: Source, offset: number): number =>
  indentation(src.lines[lineAt(src, offset)] ?? "");

/** The column Org indents a line to that comes right after the planning line and property drawer. */
export const metaDataColumn = (src: Source, headline: Headline): number => {
  const last = metaData(headline);
  return last === null ? 0 : columnAt(src, last.begin);
};

/**
 * The column `org-indent-line' gives a line put in front of `element`: that
 * of the element before it in the same container, else what the container
 * gives its contents.
 */
export const columnBefore = (src: Source, path: OrgElement[]): number => {
  const element = path[path.length - 1];
  const parent = path[path.length - 2];
  if (parent === undefined) return 0;
  const previous = parent.children[parent.children.indexOf(element) - 1];
  const atLineStart = (offset: number): boolean =>
    offset === src.starts[lineAt(src, offset)];
  if (previous !== undefined && atLineStart(previous.begin)) {
    return columnAt(src, previous.begin);
  }
  if (parent.type === "item") {
    const line = src.lines[lineAt(src, parent.begin)];
    return (/^[ \t]*\S+/.exec(line)?.[0].length ?? 0) + 1;
  }
  return ["headline", "section", "org-data", "plain-list"].includes(parent.type)
    ? 0
    : columnAt(src, parent.postAffiliated);
};

export interface LogSpot {
  /** The text with the drawer in it, and the cursor where making the drawer left it. */
  buffer: TextBuffer;
  /** The change that made the drawer; empty when it was there or none was made. */
  changes: TextChange[];
  /** In `buffer.text`, the start of the line a new log line goes in front of. */
  at: number;
  /** The column Org indents the new line to. */
  indent: number;
}

export interface LogDrawerOptions {
  /** Make the drawer when the entry has none. Without this such an entry gives null. */
  create?: boolean;
  /**
   * Make the drawer as `org-clock-find-position' does: with a final newline
   * also at the end of the text, and with a cursor that sits where the
   * drawer goes pushed past it. The default is what `org-log-beginning' does.
   */
  clock?: boolean;
}

const inDrawer = (
  src: Source,
  drawer: Drawer,
  reversed: boolean,
): { at: number; indent: number } => {
  const opening = lineAt(src, drawer.postAffiliated);
  const last = drawer.children[drawer.children.length - 1];
  return reversed || drawer.contentsEnd === null || last === undefined
    ? { at: src.starts[opening + 1], indent: indentation(src.lines[opening]) }
    : { at: drawer.contentsEnd, indent: columnAt(src, last.begin) };
};

/**
 * Finds the drawer `name` in the entry of `headline`, or with `create` makes
 * it right after the planning line and property drawer, indented like them.
 * The result says where the next log line goes: first in the drawer, or
 * last when the file keeps its log oldest first.
 */
export const logDrawer = (
  ctx: CommandContext,
  headline: Headline,
  name: string,
  options: LogDrawerOptions = {},
): LogSpot | null => {
  const { src } = ctx;
  const buffer: TextBuffer = { text: src.text, point: ctx.cursor };
  const existing = entryDrawer(headline, name);
  if (existing) {
    return { buffer, changes: [], ...inDrawer(src, existing, logStatesOrderReversed(ctx)) };
  }
  if (!options.create) return null;
  const end = metaDataEnd(src, headline);
  const indent = metaDataColumn(src, headline);
  const pad = " ".repeat(indent);
  const open = `${pad}:${name}:\n`;
  const close = `${pad}:END:`;
  const atLineStart = src.text[end - 1] === "\n";
  // `org-log-beginning' adds the drawer to the end of the line before when a
  // heading follows or the text ends there, so a cursor on that heading stays
  // on it and the text gets no final newline it did not have.
  const appended =
    !options.clock &&
    (!atLineStart || (end < src.text.length && HEADLINE.test(src.text.slice(end))));
  const at = appended && atLineStart ? end - 1 : end;
  const lead = appended || !atLineStart ? "\n" : "";
  const text = `${lead}${open}${close}${appended ? "" : "\n"}`;
  return {
    buffer: options.clock ? insertBeforePoint(buffer, at, text) : insertAt(buffer, at, text),
    changes: [{ start: at, end: at, text }],
    at: at + lead.length + open.length,
    indent,
  };
};

const STATE_NOTE =
  /^[ \t]*- +State +(?:"\S+")? +from +(?:"\S+")? +\[\d{4}-\d{2}-\d{2} ?[^\]\n>]*?\]/;

/** How many items at the top of `list` are state change notes. */
const leadingStateNotes = (src: Source, list: PlainList): number => {
  const other = list.children.findIndex(
    (item) => !STATE_NOTE.test(src.lines[lineAt(src, item.begin)]),
  );
  return other === -1 ? list.children.length : other;
};

/** Where log lines go in an entry that keeps them under its heading instead of in a drawer. */
const underHeading = (ctx: CommandContext, headline: Headline): LogSpot => {
  const { src } = ctx;
  const buffer: TextBuffer = { text: src.text, point: ctx.cursor };
  const end = metaDataEnd(src, headline);
  const metaLine = lineAt(src, end - 1) + 1;
  const first = skipBlank(src, metaLine, src.lines.length);
  const spot = (line: number, indent: number): LogSpot => ({
    buffer,
    changes: [],
    at: Math.max(src.starts[line], end),
    indent,
  });
  if (logStatesOrderReversed(ctx)) return spot(first, metaDataColumn(src, headline));
  const list = entryElements(headline).find(
    (element): element is PlainList =>
      element.type === "plain-list" && lineAt(src, element.begin) === first,
  );
  const notes = list ? leadingStateNotes(src, list) : 0;
  if (list === undefined || notes === 0) {
    return spot(contentEnd(src, first, metaLine), metaDataColumn(src, headline));
  }
  const after = list.children[notes]?.begin ?? list.end;
  return spot(contentEnd(src, lineAt(src, after - 1) + 1, metaLine), columnAt(src, list.begin));
};

/**
 * `org-log-beginning': where the next note or state change of an entry goes.
 * With a log drawer that is `logDrawer`; without one it is the first line of
 * text under the heading, or with the log oldest first the line after the
 * state notes already there. `create` makes a missing drawer.
 */
export const logBeginning = (
  ctx: CommandContext,
  headline: Headline,
  options: { create?: boolean } = {},
): LogSpot => {
  const { src } = ctx;
  const name = logIntoDrawer(ctx, headline);
  if (name === null) return underHeading(ctx, headline);
  const end = metaDataEnd(src, headline);
  return (
    logDrawer(ctx, headline, name, options) ?? {
      buffer: { text: src.text, point: ctx.cursor },
      changes: [],
      // Where the text ends without a newline Org answers with the start of that last line.
      at: src.starts[lineAt(src, end - 1) + (src.text[end - 1] === "\n" ? 1 : 0)],
      indent: metaDataColumn(src, headline),
    }
  );
};
