import {
  CommandContext,
  EditResult,
  applyChanges,
  createContext,
  minimalChange,
  shiftOffset,
} from "./edit";
import { Headline } from "./element-types";
import { headingFields, headingLineOf } from "./entry";
import { findIndexFrom, iterate, matchAll } from "./iterate";
import { withLineFeeds } from "./line-feeds";
import { listAtCursorLine, repairList } from "./list-commands";
import { Links, StructItem, endBeforeBlank, firstSibling, nextItem, prevsOf } from "./list-struct";
import { entryProperty } from "./properties";
import { allHeadlines, entryAtCursor, hasSelection } from "./selection";
import {
  SortRecord,
  SortValue,
  firstStampMinutes,
  leadingNumber,
  minutesOf,
  sortRecords,
  stampMinutes,
} from "./sort-records";
import { notice } from "./structure";
import { lineTextAt } from "./text-buffer";
import { visibleText } from "./visible-text";

/** The keys `org-sort` asks for. A capital letter there is `reverse` here. */
export type EntrySortKey = "a" | "n" | "p" | "r" | "o" | "t" | "s" | "d" | "c" | "k";
export type ListSortKey = "a" | "n" | "t" | "x";

export interface SortOptions<Key extends string> {
  key: Key;
  reverse?: boolean;
  /** Tell capitals from small letters, as Org does with a prefix argument. */
  withCase?: boolean;
  /** For key `r`, the property to sort by. */
  property?: string;
}

const NOTHING = "Nothing to sort";

interface SortRange {
  start: number;
  /** The start of the first heading to sort. */
  first: number;
  end: number;
}

/** Up to and including the first of the blank lines that end the text before `end`. */
const pastFirstBlank = (text: string, end: number): number => {
  const trailing = /\n([ \t]*\n)(?:[ \t]*\n)*$/.exec(text.slice(0, end));
  return trailing === null ? end : trailing.index + 1 + trailing[1].length;
};

/** What `org-sort-entries` sorts: the selected subtrees, the children of the entry here, or the whole file. */
const entryRange = (ctx: CommandContext): SortRange | undefined => {
  const { src, selection } = ctx;
  const headlines = allHeadlines(ctx.tree);
  const firstFrom = (offset: number): number | undefined =>
    headlines.find(({ begin }) => begin >= offset)?.begin;
  if (hasSelection(ctx)) {
    const at = entryAtCursor({ ...ctx, cursor: selection.end });
    const lineStart = src.text.lastIndexOf("\n", selection.start - 1) + 1;
    const first = firstFrom(lineStart);
    return first === undefined || at === null || first >= at.end
      ? undefined
      : { start: first, first, end: at.end };
  }
  const entry = entryAtCursor(ctx);
  if (entry === null) {
    const first = firstFrom(0);
    return first === undefined
      ? undefined
      : { start: first, first, end: src.text.length };
  }
  const first = firstFrom(entry.begin + 1);
  const end = pastFirstBlank(src.text, entry.end);
  return first === undefined || first >= end
    ? undefined
    : { start: entry.begin, first, end };
};

const CLOCKED =
  /^[ \t]*CLOCK:(?:[ \t]*(\[.*?\])-+(\[.*?\])|[ \t]+=>[ \t]+(\d+):(\d+))/gm;

/** Minutes clocked in `text`, going by the times and not by the sum written after them. */
const clockedMinutes = (text: string): number =>
  matchAll(CLOCKED, text)
    .map(([, from, to, hours, minutes]) =>
      from === undefined
        ? Number(hours) * 60 + Number(minutes)
        : (stampMinutes(to) ?? 0) - (stampMinutes(from) ?? 0),
    )
    .reduce((sum, minutes) => sum + minutes, 0);

const PRIORITY_COOKIE = /\[#([A-Z0-9]+)\]/;

const priorityValue = (ctx: CommandContext, line: string): number => {
  const fallback = ctx.settings.priorities.default;
  const cookie = PRIORITY_COOKIE.exec(line)?.[1];
  if (cookie !== undefined) return cookie.charCodeAt(0);
  return /^\d+$/.test(fallback) ? Number(fallback) : fallback.charCodeAt(0);
};

/** Open states in their order, then headings without one, then done states from the last back. */
const todoValue = (ctx: CommandContext, keyword: string | null): number => {
  const { all, done } = ctx.settings.todo;
  const rest = keyword === null ? 0 : all.length - all.indexOf(keyword);
  return keyword !== null && done.includes(keyword) ? rest : -rest;
};

const entryValue = (
  ctx: CommandContext,
  headline: Headline,
  { key, withCase, property }: SortOptions<EntrySortKey>,
): SortValue => {
  const { src, settings } = ctx;
  const line = src.lines[headingLineOf(src, headline)];
  const fields = headingFields(line, settings.todo);
  const below = headline.children.find(({ type }) => type === "headline");
  const own = src.text.slice(headline.begin, below?.begin ?? headline.end);
  const now = minutesOf(ctx.now);
  const title = (): string =>
    visibleText(fields.title, { linkAbbreviations: settings.links });
  const stampAfter = (pattern: RegExp): number => {
    const raw = pattern.exec(own)?.[1];
    return (raw === undefined ? null : stampMinutes(raw)) ?? now;
  };
  const values: Record<EntrySortKey, () => SortValue> = {
    a: () => (withCase ? title() : title().toLowerCase()),
    n: () => leadingNumber(title()),
    p: () => priorityValue(ctx, line),
    r: () => entryProperty(ctx, headline, property ?? "") ?? "",
    o: () => todoValue(ctx, fields.todoKeyword),
    t: () => firstStampMinutes(own) ?? now,
    s: () => stampAfter(/\bSCHEDULED: *(<[^>]+>)/),
    d: () => stampAfter(/\bDEADLINE: *(<[^>]+>)/),
    c: () => stampAfter(/^[ \t]*(\[\d{4}-\d{2}-\d{2}[^\]\r\n>]*\])/m),
    k: () => clockedMinutes(src.text.slice(headline.begin, headline.end)),
  };
  return values[key]();
};

/** `org-sort-entries`: sorts the entries of one level, each with its subtree. */
export const sortEntries = (
  ctx: CommandContext,
  options: SortOptions<EntrySortKey>,
): EditResult | undefined =>
  withLineFeeds((at) => {
    const range = entryRange(at);
    if (range === undefined) return notice(NOTHING);
    const { start, first, end } = range;
    const inside = allHeadlines(at.tree).filter(
      ({ begin }) => begin >= first && begin < end,
    );
    const { level } = inside[0];
    if (inside.some((headline) => headline.level === level - 1)) {
      return notice("Region to sort contains a level above the first entry");
    }
    const before = at.src.text.slice(0, end);
    const text = before.endsWith("\n") ? before : `${before}\n`;
    const records = inside.flatMap((headline, index): SortRecord[] => {
      if (headline.level !== level) return [];
      const next = findIndexFrom(inside, index + 1, inside.length, (other) => other.level <= level);
      const higher = next !== -1 && inside[next].level < level;
      return [
        {
          start: headline.begin,
          end: next === -1 || higher ? text.length : inside[next].begin,
          value: entryValue(at, headline, options),
        },
      ];
    });
    const higherAt = records.findIndex((record) => record.end === text.length);
    const sorted = sortRecords(text, records.slice(0, higherAt + 1), options.reverse);
    return {
      changes: sorted === before ? [] : [minimalChange(0, before, sorted)],
      cursor: start,
      message: "Sorting entries...done",
    };
  })(ctx);

const ITEM_START = /^[ \t]*[-+*0-9.)]+([ \t]+\[[- X]\])?[ \t]+/;
const TIMER = /^(\d+):(\d+):(\d+)[ \t]+::[ \t]+/;

const itemValue = (
  ctx: CommandContext,
  line: string,
  { key, withCase }: SortOptions<ListSortKey>,
): SortValue => {
  const start = ITEM_START.exec(line);
  const rest = line.slice(start?.[0].length ?? line.length);
  const body = (): string => visibleText(rest, { linkAbbreviations: ctx.settings.links });
  const time = (): number => {
    const timer = TIMER.exec(rest);
    return timer === null
      ? (firstStampMinutes(rest) ?? minutesOf(ctx.now))
      : Number(timer[1]) * 3600 + Number(timer[2]) * 60 + Number(timer[3]);
  };
  const values: Record<ListSortKey, () => SortValue> = {
    a: () => (withCase ? body() : body().toLowerCase()),
    n: () => leadingNumber(body()),
    t: time,
    x: () => start?.[1] ?? "",
  };
  return values[key]();
};

/**
 * `org-sort-list`: sorts the items next to the one at the cursor, each with
 * what it holds. Org repairs the list while it sees nothing but those items,
 * so the numbers and checkboxes of the list around them stay as they are.
 */
export const sortList = (
  ctx: CommandContext,
  options: SortOptions<ListSortKey>,
): EditResult | undefined =>
  withLineFeeds((at) => {
    const found = listAtCursorLine(at);
    if (found === undefined) return undefined;
    const { view, item } = found;
    const text = at.src.text.slice(view.start, view.end);
    const prevs = prevsOf(view.struct);
    const first = firstSibling(prevs, item);
    const siblings = siblingsFrom(view.struct, prevs, first);
    const records = siblings.map((sibling) => ({
      start: sibling.pos,
      end: endBeforeBlank(text, sibling),
      value: itemValue(at, lineTextAt(text, sibling.pos), options),
    }));
    const end = Math.min(siblings[siblings.length - 1].end, text.length);
    const sorted = sortRecords(text, records, options.reverse);
    const items = sorted.slice(first, end);
    const repair = repairList(createContext(items, { config: at.config, now: at.now })) ?? {
      changes: [],
    };
    const repaired =
      sorted.slice(0, first) + applyChanges(items, repair.changes) + sorted.slice(end);
    return {
      changes: repaired === text ? [] : [minimalChange(view.start, text, repaired)],
      cursor: view.start + first + (repair.cursor ?? shiftOffset(repair.changes, 0)),
      message: "Sorting items...done",
    };
  })(ctx);

const siblingsFrom = (
  struct: StructItem[],
  prevs: Links,
  first: number,
): StructItem[] =>
  iterate<{ at: number | null; found: StructItem[] }>(
    { at: first, found: [] },
    ({ at, found }) => {
      const item = struct.find(({ pos }) => pos === at);
      return item && { at: nextItem(prevs, item.pos), found: [...found, item] };
    },
  ).found;
