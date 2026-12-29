import {
  CommandContext,
  CoreCommand,
  EditResult,
  TextChange,
  applyChanges,
  createContext,
  minimalChange,
  shiftOffset,
} from "./edit";
import { Headline, Item, OrgElement, PlainList } from "./element-types";
import {
  elementPathAt,
  formatHeadingLine,
  headingFields,
  headingLineOf,
  propertyValue,
} from "./entry";
import { matchAll } from "./iterate";
import { entryProperty } from "./properties";
import { allHeadlines, ancestorsOf, entryAtCursor } from "./selection";
import { createSource, lineAt } from "./source";
import { tagsColumn } from "./tags";
import { todoKeywordsOf } from "./todo-keywords";
import { flattenElements } from "./traverse";

/** `[n/m]` and `[n%]`, with or without numbers in them yet. */
const COOKIE = /\[[0-9]*%\]|\[[0-9]*\/[0-9]*\]/g;

export const hasCookie = (text: string): boolean =>
  new RegExp(COOKIE.source).test(text);

export interface Count {
  done: number;
  all: number;
}

const formatCookie = (cookie: string, { done, all }: Count): string =>
  cookie.endsWith("%]")
    ? `[${Math.floor((100 * done) / Math.max(all, 1))}%]`
    : `[${done}/${all}]`;

/** `title` with every cookie in it showing `count`. */
export const withCookies = (title: string, count: Count): string =>
  title.replace(COOKIE, (cookie) => formatCookie(cookie, count));

const changesText = (change: TextChange): boolean =>
  change.start !== change.end || change.text !== "";

const cookieChanges = (
  text: string,
  start: number,
  count: Count,
): TextChange[] =>
  matchAll(COOKIE, text)
    .map((match) =>
      minimalChange(start + match.index, match[0], formatCookie(match[0], count)),
    )
    .filter(changesText);

const TAG_GAP = /[ \t]+(?=:[^ \t]+:[ \t]*$)/;

/**
 * Sets the cookies on a heading line to `count` and moves its tags back to
 * their column, touching nothing else so a cursor beside a cookie stays there.
 */
export const headingCookieChanges = (
  ctx: CommandContext,
  headline: Headline,
  count: Count,
): TextChange[] => {
  const line = headingLineOf(ctx.src, headline);
  const start = ctx.src.starts[line];
  const text = ctx.src.lines[line];
  const fields = headingFields(text, todoKeywordsOf(ctx.settings.todo));
  const aligned = formatHeadingLine(
    { ...fields, title: withCookies(fields.title, count) },
    tagsColumn(ctx),
  );
  const gap = TAG_GAP.exec(text);
  const newGap = TAG_GAP.exec(aligned);
  const realigned =
    gap && newGap && gap[0] !== newGap[0]
      ? [{ start: start + gap.index, end: start + gap.index + gap[0].length, text: newGap[0] }]
      : [];
  return [...cookieChanges(text, start, count), ...realigned];
};

/** The document as it reads after `changes`, with the cursor carried along. */
export const afterChanges = (
  ctx: CommandContext,
  changes: TextChange[],
): CommandContext =>
  createContext(applyChanges(ctx.src.text, changes), {
    config: ctx.config,
    now: ctx.now,
    cursor: shiftOffset(changes, ctx.cursor),
  });

/**
 * The changes that turn the text of `ctx` into `text`, one per line that
 * differs. Both must have the same number of lines.
 */
export const lineChanges = (ctx: CommandContext, text: string): TextChange[] =>
  createSource(text).lines.flatMap((line, index) =>
    line === ctx.src.lines[index]
      ? []
      : [minimalChange(ctx.src.starts[index], ctx.src.lines[index], line)],
  );

const ownCookieData = (headline: Headline): string =>
  (propertyValue(headline, "COOKIE_DATA") ?? "").toLowerCase();

/**
 * The headings whose cookies count `headline`, nearest first: its parent, or
 * every ancestor when statistics are recursive, up to the heading that says
 * so. A heading whose cookies count checkboxes ends the walk.
 */
const countingAncestors = (
  ctx: CommandContext,
  headline: Headline,
): { ancestors: Headline[]; recursive: boolean } => {
  const lineage = ancestorsOf(ctx, headline).reverse();
  if (lineage.length === 0) return { ancestors: [], recursive: false };
  const inherited = (
    entryProperty(ctx, lineage[0], "COOKIE_DATA", { inherit: true }) ?? ""
  ).toLowerCase();
  const recursive =
    !ctx.config.get("hierarchicalTodoStatistics", true) ||
    /\brecursive\b/.test(inherited);
  const source = lineage.findIndex(
    (ancestor) => propertyValue(ancestor, "COOKIE_DATA") !== null,
  );
  const reach = !recursive
    ? lineage.slice(0, 1)
    : source === -1
      ? lineage
      : lineage.slice(0, source + 1);
  const blocked = reach.findIndex((ancestor) =>
    /\bcheckbox\b/.test(ownCookieData(ancestor)),
  );
  return {
    ancestors: blocked === -1 ? reach : reach.slice(0, blocked),
    recursive,
  };
};

/**
 * What the cookies of the headings that count the TODO states of `changed`
 * should show, as `org-update-parent-todo-statistics` works it out.
 * `keywordOf` answers with the state each heading is about to have.
 */
export const todoCookieCounts = (
  ctx: CommandContext,
  changed: Headline[],
  keywordOf: (headline: Headline) => string | null,
): Map<Headline, Count> => {
  const done = ctx.settings.todo.done;
  const counts = new Map<Headline, Count>();
  changed.forEach((headline) => {
    const { ancestors, recursive } = countingAncestors(ctx, headline);
    ancestors
      .filter((ancestor) => hasCookie(ancestor.rawValue))
      .forEach((ancestor) => {
        const keywords = flattenElements(ancestor)
          .filter(
            (element): element is Headline =>
              element.type === "headline" &&
              element !== ancestor &&
              (recursive || element.level === headline.level),
          )
          .map(keywordOf)
          .filter((keyword): keyword is string => keyword !== null);
        counts.set(ancestor, {
          done: keywords.filter((keyword) => done.includes(keyword)).length,
          all: keywords.length,
        });
      });
  });
  return counts;
};

export const isItem = (element: OrgElement): element is Item =>
  element.type === "item";

const isList = (element: OrgElement): element is PlainList =>
  element.type === "plain-list";

/** The items of the sublists directly under `item`. */
export const subItems = (item: Item): Item[] =>
  item.children.filter(isList).flatMap((list) => list.children.filter(isItem));

export const itemDescendants = (item: Item): Item[] =>
  subItems(item).flatMap((sub) => [sub, ...itemDescendants(sub)]);

/** Every item of a list, sublists included, in document order. */
export const listItems = (list: PlainList): Item[] =>
  list.children.filter(isItem).flatMap((item) => [item, ...itemDescendants(item)]);

/**
 * The lists under `element` that are not sublists of an item: each is what
 * org-list calls one list structure.
 */
export const rootLists = (element: OrgElement): PlainList[] =>
  element.children.flatMap((child) => [
    ...(isList(child) && !isItem(element) ? [child] : []),
    ...rootLists(child),
  ]);

const CONTAINERS = [
  "drawer",
  "center-block",
  "dynamic-block",
  "item",
  "quote-block",
  "special-block",
  "verse-block",
];

const countBoxes = (items: Item[]): Count => {
  const boxed = items.filter((item) => item.checkbox !== null);
  return {
    done: boxed.filter((item) => item.checkbox === "on").length,
    all: boxed.length,
  };
};

const sum = (counts: Count[]): Count =>
  counts.reduce(
    (total, count) => ({
      done: total.done + count.done,
      all: total.all + count.all,
    }),
    { done: 0, all: 0 },
  );

/** What a checkbox cookie inside `container` counts, as `org-update-checkbox-count` does. */
const boxCount = (container: OrgElement, recursive: boolean): Count => {
  if (isItem(container)) {
    return countBoxes(recursive ? itemDescendants(container) : subItems(container));
  }
  return sum(
    rootLists(container)
      .filter((list) => listItems(list).some((item) => item.checkbox !== null))
      .map((list) =>
        countBoxes(recursive ? listItems(list) : list.children.filter(isItem)),
      ),
  );
};

/** The part of an entry that is its own: the section, without subheadings. */
const ownSection = (entry: Headline | null, ctx: CommandContext): OrgElement | null => {
  const section = (entry ?? ctx.tree).children[0];
  return section?.type === "section" ? section : null;
};

const entryRange = (
  ctx: CommandContext,
  entry: Headline | null,
): { start: number; end: number } => {
  const owner = entry ?? ctx.tree;
  const firstChild = owner.children.find((child) => child.type === "headline");
  return { start: owner.begin, end: firstChild?.begin ?? owner.end };
};

/**
 * Updates the cookies that count checkboxes: those in the entry at the
 * cursor, or in every entry with `all`. A cookie counts the boxes directly
 * under the item it is in, or else the top-level boxes of its entry's lists.
 */
export const checkboxCountChanges = (
  ctx: CommandContext,
  all = false,
): TextChange[] => {
  const hierarchical = ctx.config.get("checkboxHierarchicalStatistics", true);
  const entries: (Headline | null)[] = all
    ? [null, ...allHeadlines(ctx.tree)]
    : [entryAtCursor(ctx)];
  return entries.flatMap((entry) => {
    const data = entry ? ownCookieData(entry) : "";
    if (/\btodo\b/.test(data)) return [];
    const recursive = !hierarchical || /\brecursive\b/.test(data);
    const section = ownSection(entry, ctx);
    const count = (container: OrgElement | null): Count =>
      container ? boxCount(container, recursive) : { done: 0, all: 0 };
    const headingLine = entry ? headingLineOf(ctx.src, entry) : -1;
    const inHeading =
      entry !== null && hasCookie(entry.rawValue)
        ? headingCookieChanges(ctx, entry, count(section))
        : [];
    const { start, end } = entryRange(ctx, entry);
    const inBody = matchAll(COOKIE, ctx.src.text.slice(start, end)).flatMap(
      (match) => {
        const at = start + match.index;
        const path = elementPathAt(ctx.src, ctx.tree, at);
        const innermost = path[path.length - 1];
        if (
          lineAt(ctx.src, at) === headingLine ||
          !["paragraph", "item"].includes(innermost.type)
        ) {
          return [];
        }
        const container = [...path]
          .reverse()
          .find((element) => CONTAINERS.includes(element.type));
        return cookieChanges(match[0], at, count(container ?? section));
      },
    );
    return [...inHeading, ...inBody];
  });
};

const hasCheckboxItem = (entry: Headline, ctx: CommandContext): boolean => {
  const section = ownSection(entry, ctx);
  return (
    section !== null &&
    flattenElements(section).some(
      (element) => isItem(element) && element.checkbox !== null,
    )
  );
};

const todoCookieChanges = (
  ctx: CommandContext,
  headlines: Headline[],
): TextChange[] =>
  [
    ...todoCookieCounts(ctx, headlines, (headline) => headline.todoKeyword),
  ].flatMap(([headline, count]) => headingCookieChanges(ctx, headline, count));

/** Whether the cookies on the cursor's line count checkboxes rather than subheadings. */
const countsBoxesAtCursor = (ctx: CommandContext): boolean => {
  const entry = entryAtCursor(ctx);
  const onHeading =
    entry !== null && lineAt(ctx.src, ctx.cursor) === headingLineOf(ctx.src, entry);
  return (
    entry === null ||
    !onHeading ||
    (hasCheckboxItem(entry, ctx) && !/\btodo\b/.test(ownCookieData(entry)))
  );
};

/**
 * `org-update-statistics-cookies`: refreshes the cookies at the cursor from
 * checkboxes or from the TODO states of subheadings, whichever the entry
 * has. With `all`, refreshes every cookie in the file.
 */
export const updateStatistics = (ctx: CommandContext, all = false): EditResult => {
  if (all) {
    const counted = afterChanges(ctx, checkboxCountChanges(ctx, true));
    const text = applyChanges(
      counted.src.text,
      todoCookieChanges(counted, allHeadlines(counted.tree)),
    );
    return { changes: lineChanges(ctx, text) };
  }
  const entry = entryAtCursor(ctx);
  if (entry === null || countsBoxesAtCursor(ctx)) {
    return { changes: checkboxCountChanges(ctx) };
  }
  const child = entry.children.find(
    (element): element is Headline => element.type === "headline",
  );
  if (child) return { changes: todoCookieChanges(ctx, [child]) };
  const line = headingLineOf(ctx.src, entry);
  return {
    changes: matchAll(COOKIE, ctx.src.lines[line])
      .map((match) =>
        minimalChange(
          ctx.src.starts[line] + match.index,
          match[0],
          match[0].endsWith("%]") ? "[100%]" : "[0/0]",
        ),
      )
      .filter(changesText),
  };
};

/**
 * C-c C-c on a statistics cookie: refreshes it. Undefined when the cursor
 * is not on a cookie. Org writes a cookie anew when it counts boxes or its
 * numbers change, which leaves a cursor that was inside it just after it.
 */
export const updateStatisticsAtCookie = (
  ctx: CommandContext,
): EditResult | undefined => {
  const line = lineAt(ctx.src, ctx.cursor);
  const column = ctx.cursor - ctx.src.starts[line];
  const cookies = matchAll(COOKIE, ctx.src.lines[line]);
  const index = cookies.findIndex(
    (match) => match.index <= column && column <= match.index + match[0].length,
  );
  if (index === -1) return undefined;
  const result = updateStatistics(ctx);
  const after = createSource(applyChanges(ctx.src.text, result.changes));
  const cookie = matchAll(COOKIE, after.lines[line])[index];
  const rewritten =
    cookie !== undefined &&
    column > cookies[index].index &&
    (countsBoxesAtCursor(ctx) || cookie[0] !== cookies[index][0]);
  return rewritten
    ? { ...result, cursor: after.starts[line] + cookie.index + cookie[0].length }
    : result;
};

/** `org-update-checkbox-count-maybe`: the cookies that count the boxes of the entry at the cursor. */
export const updateCheckboxCount: CoreCommand = (ctx) => ({
  changes: checkboxCountChanges(ctx),
});

/** `org-update-parent-todo-statistics`: the cookies that count the entry at the cursor. */
export const updateParentTodoStatistics: CoreCommand = (ctx) => {
  const entry = entryAtCursor(ctx);
  return entry === null ? undefined : { changes: todoCookieChanges(ctx, [entry]) };
};
