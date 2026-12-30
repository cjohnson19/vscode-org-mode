import { fileIndex } from "./agenda/entries";
import { makeMatcher } from "./agenda/match";
import { AgendaFile } from "./agenda/types";
import { CommandContext } from "./edit";
import { firstLine, lastTextLine } from "./element-lines";
import { headlineAt, headingFields } from "./entry";
import { findIndexFrom, findLastIndexBefore, matchAll } from "./iterate";
import { HEADLINE, PLANNING, escapeRegExp } from "./patterns";
import { TextRange } from "./refile";
import { lineAt, lineEnd } from "./source";
import { minutesOf, stampMinutes } from "./sort-records";
import { LocalDateTime, dayNumber } from "./timestamp";
import { flattenElements } from "./traverse";

/** How much shows around a match: the spans of `org-fold-show-context-detail`. */
export type ContextDetail =
  | "minimal"
  | "local"
  | "ancestors"
  | "ancestors-full"
  | "lineage"
  | "tree"
  | "canonical";

/** A file folded down to its matches. */
export interface SparseTree {
  /** One flag per line; the last is the empty line after a final newline, if there is one. */
  hidden: boolean[];
  /** The matches to highlight, in document order. */
  matches: TextRange[];
  message: string;
}

interface Section {
  line: number;
  level: number;
  /** The line after its last one, its subheadings left out. */
  entryEnd: number;
  subtreeEnd: number;
  /** Index of the heading it is under; -1 at the top. */
  parent: number;
}

const sectionsOf = (lines: string[]): Section[] => {
  const headings = lines.flatMap((text, line) =>
    HEADLINE.test(text) ? [{ line, level: text.indexOf(" ") }] : [],
  );
  return headings.map(({ line, level }, index) => {
    const next = findIndexFrom(
      headings,
      index + 1,
      headings.length,
      (other) => other.level <= level,
    );
    return {
      line,
      level,
      entryEnd: headings[index + 1]?.line ?? lines.length,
      subtreeEnd: next === -1 ? lines.length : headings[next].line,
      parent: findLastIndexBefore(headings, index, 0, (other) => other.level < level),
    };
  });
};

const lineRange = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(to - from, 0) }, (_, index) => from + index);

/** `org-cycle-overview`: headings no deeper than every one before them, and the text above the first. */
const overviewLines = (sections: Section[], lineCount: number): number[] => {
  const { lines } = sections.reduce<{ lines: number[]; level: number }>(
    ({ lines: shown, level }, section) =>
      section.level <= level
        ? { lines: [...shown, section.line], level: section.level }
        : { lines: shown, level },
    { lines: [], level: Infinity },
  );
  return [...lineRange(0, sections[0]?.line ?? lineCount), ...lines];
};

/**
 * `org-fold-show-children`: subheadings one level down, and deeper ones too
 * as long as no shallower one has come before them.
 */
const childLines = (sections: Section[], index: number): number[] => {
  const { level, subtreeEnd } = sections[index];
  const end = findIndexFrom(sections, index + 1, sections.length, (s) => s.line >= subtreeEnd);
  return sections
    .slice(index + 1, end === -1 ? sections.length : end)
    .reduce<{ lines: number[]; limit: number; least: number }>(
      ({ lines, limit, least }, child) => {
        if (child.level > limit) return { lines, limit, least };
        const smallest = Math.min(least, child.level);
        return {
          lines: [...lines, child.line],
          least: smallest,
          limit: Math.max(smallest, level + 1),
        };
      },
      { lines: [], limit: Infinity, least: Infinity },
    ).lines;
};

const siblingLines = (sections: Section[], index: number): number[] => {
  const { level } = sections[index];
  const above = findLastIndexBefore(sections, index, 0, (other) => other.level < level);
  const below = findIndexFrom(sections, index, sections.length, (other) => other.level < level);
  return sections
    .slice(above + 1, below === -1 ? sections.length : below)
    .filter((other) => other.level === level)
    .map(({ line }) => line);
};

const ancestorsAt = (sections: Section[], index: number): number[] => {
  const { parent } = sections[index];
  return parent === -1 ? [] : [parent, ...ancestorsAt(sections, parent)];
};

/**
 * `org-fold-show-set-visibility`: the lines `detail` brings to light around
 * `line`. Above the first heading Org takes the rest of the file for the
 * subtree `ancestors-full` shows.
 */
const contextLines = (
  sections: Section[],
  line: number,
  detail: ContextDetail,
  lineCount: number,
): number[] => {
  const index = findLastIndexBefore(sections, sections.length, 0, (s) => s.line <= line);
  if (index === -1) return detail === "ancestors-full" ? lineRange(line, lineCount) : [];
  const section = sections[index];
  const entry = ({ line: from, entryEnd }: Section): number[] => lineRange(from, entryEnd);
  const onHeading = section.line === line && detail !== "local";
  const withChildren = detail === "tree" || detail === "canonical";
  const own = onHeading
    ? [line]
    : [
        ...entry(section),
        ...(withChildren ? childLines(sections, index) : []),
        ...((detail === "local" || detail === "lineage") && index + 1 < sections.length
          ? [sections[index + 1].line]
          : []),
      ];
  const above =
    detail === "minimal" || detail === "local"
      ? []
      : ancestorsAt(sections, index).flatMap((ancestor) => [
          ...(detail === "canonical"
            ? entry(sections[ancestor])
            : [sections[ancestor].line]),
          ...(withChildren ? childLines(sections, ancestor) : []),
        ]);
  return [
    ...own,
    ...above,
    ...(detail === "ancestors-full" ? lineRange(line, section.subtreeEnd) : []),
    ...(detail === "lineage" ? siblingLines(sections, index) : []),
  ];
};

const ARCHIVED = /^\*+ .*:ARCHIVE:/;

interface Match extends TextRange {
  /** Where Org leaves point to show the context of the match. */
  point: number;
}

/**
 * The overview with the context of every match opened up. Drawers stay
 * folded, as Org has them when it opens a file, unless a match is in them,
 * and so do archived subtrees even when one is.
 */
const sparseTree = (
  ctx: CommandContext,
  matches: Match[],
  message: string,
): SparseTree => {
  const { src, tree } = ctx;
  const detail = ctx.config.get<ContextDetail>("showContextDetail", "ancestors");
  const ends = src.text === "" || src.text.endsWith("\n");
  const lines = ends ? [...src.lines, ""] : src.lines;
  const lineOf = (offset: number): number =>
    ends && offset === src.text.length ? lines.length - 1 : lineAt(src, offset);
  const sections = sectionsOf(lines);
  const points = matches.map(({ point }) => ({ point, line: lineOf(point) }));
  const pointLines = [...new Set(points.map(({ line }) => line))];
  const shown = new Set([
    ...overviewLines(sections, lines.length),
    ...pointLines.flatMap((line) => contextLines(sections, line, detail, lines.length)),
  ]);
  const folded = flattenElements(tree)
    .filter(({ type }) => type === "drawer" || type === "property-drawer")
    .map((drawer) => ({ first: firstLine(src, drawer), last: lastTextLine(src, drawer) }))
    .filter(
      ({ first, last }) =>
        !points.some(
          ({ point }) => point >= lineEnd(src, first) && point <= lineEnd(src, last),
        ),
    )
    .flatMap(({ first, last }) => lineRange(first + 1, last + 1));
  const archived = sections
    .filter(({ line }) => {
      if (!ARCHIVED.test(lines[line])) return false;
      return headingFields(lines[line], ctx.settings.todo).tags.includes("ARCHIVE");
    })
    .flatMap(({ line, subtreeEnd }) => lineRange(line + 1, subtreeEnd));
  const closed = new Set([...folded, ...archived]);
  return {
    hidden: lines.map((_, line) => !shown.has(line) || closed.has(line)),
    matches: matches.map(({ start, end }) => ({ start, end })),
    message,
  };
};

type Accept = (match: RegExpExecArray) => boolean;

const matchesOf = (ctx: CommandContext, pattern: RegExp, accept: Accept): Match[] =>
  matchAll(pattern, ctx.src.text)
    .filter(accept)
    .map((match) => {
      const end = match.index + match[0].length;
      return { start: match.index, end, point: end };
    });

/** What went wrong, for the user, instead of a tree. */
export type SparseResult = SparseTree | { error: string };

/**
 * `org-occur`: the matches of a regular expression. The expression is in
 * JavaScript's syntax, and as in Org small and capital letters are the same.
 */
export const occur = (ctx: CommandContext, regexp: string): SparseResult => {
  if (regexp === "") return { error: "Regexp cannot be empty" };
  try {
    const matches = matchesOf(ctx, new RegExp(regexp, "gim"), () => true);
    return sparseTree(ctx, matches, `${matches.length} match(es) for regexp ${regexp}`);
  } catch (error) {
    if (error instanceof SyntaxError) return { error: error.message };
    throw error;
  }
};

const keywordTree = (ctx: CommandContext, keywords: string[], after: string): SparseTree => {
  const pattern = `^\\*+ +(?:${keywords.map(escapeRegExp).join("|")})${after}`;
  const matches =
    keywords.length === 0 ? [] : matchesOf(ctx, new RegExp(pattern, "gim"), () => true);
  return sparseTree(ctx, matches, `${matches.length} TODO entries found`);
};

/** `org-show-todo-tree`: every entry still to be done. */
export const todoTree = (ctx: CommandContext): SparseTree =>
  keywordTree(ctx, ctx.settings.todo.active, "(?:\\r\\n|\\s)");

/** `org-show-todo-tree` with C-u: entries with one of the given keywords, as in `NEXT|WAIT`. */
export const todoKeywordTree = (ctx: CommandContext, keywords: string): SparseTree =>
  keywordTree(ctx, keywords.split("|").filter(Boolean), "(?:[ \\t]|$)");

/** `org-match-sparse-tree`: entries a tags, property and TODO match selects. */
export const matchTree = (
  ctx: CommandContext,
  match: string,
  onlyTodo = false,
): SparseTree => {
  const { src, tree, settings } = ctx;
  const file: AgendaFile = { id: "", name: "", src, tree, settings };
  const { matches, todoOnly } = makeMatcher(match, file, ctx.now);
  const found = fileIndex(file)
    .entries.filter(
      (entry) =>
        (!(onlyTodo || todoOnly) || entry.headline.todoType === "todo") && matches(entry),
    )
    .map(({ headline: { begin, level } }) => ({
      start: begin,
      end: begin + level,
      point: begin,
    }));
  return sparseTree(ctx, found, `${found.length} match(es) for ${match}`);
};

/** The tree of entries whose property `key` is `value`, or matches it when that is a `{regexp}`. */
export const propertyTree = (ctx: CommandContext, key: string, value: string): SparseTree => {
  const operand = /^\{.*\}$/.test(value) ? value : `"${value}"`;
  return matchTree(ctx, `${key.replace(/-/g, "\\-")}=${operand}`);
};

// `org-occur` searches without regard to case, whatever its caller asked for.
const PLANNED = /\b(?:DEADLINE|SCHEDULED): *<([^>]+)>/gi;
const DEADLINE = /\bDEADLINE: *<([^>]+)>/gi;

/** `org-check-deadlines`: deadlines of open entries that are past or due within `days`. */
export const deadlineTree = (
  ctx: CommandContext,
  days = ctx.config.get("deadlineWarningDays", 14),
): SparseTree => {
  const { src, tree } = ctx;
  const matches = matchesOf(ctx, DEADLINE, (match) => {
    const due = stampMinutes(`<${match[1]}>`);
    return (
      due !== null &&
      Math.floor(due / 1440) - dayNumber(ctx.now) <= days &&
      headlineAt(src, tree, match.index)?.todoType !== "done"
    );
  });
  return sparseTree(
    ctx,
    matches,
    `${matches.length} deadlines past-due or due within ${days} days`,
  );
};

const plannedTree = (
  ctx: CommandContext,
  accept: (minutes: number) => boolean,
  description: string,
): SparseTree => {
  const matches = matchesOf(ctx, PLANNED, (match) => {
    const planned = stampMinutes(`<${match[1]}>`);
    return (
      planned !== null &&
      accept(planned) &&
      onPlanningLine(ctx, lineAt(ctx.src, match.index))
    );
  });
  return sparseTree(ctx, matches, `${matches.length} entries ${description}`);
};

/** `org-at-planning-p`: planning only stands right below a heading. */
const onPlanningLine = ({ src }: CommandContext, line: number): boolean =>
  line > 0 && PLANNING.test(src.lines[line]) && HEADLINE.test(src.lines[line - 1]);

const pad = (value: number): string => String(value).padStart(2, "0");

const shownDate = ({ year, month, day, hour, minute }: LocalDateTime): string =>
  `${year}-${pad(month)}-${pad(day)}` +
  (hour === 0 && minute === 0 ? "" : ` ${pad(hour)}:${pad(minute)}`);

/** `org-check-before-date`: entries scheduled or due before `date`. */
export const beforeDateTree = (ctx: CommandContext, date: LocalDateTime): SparseTree =>
  plannedTree(ctx, (time) => time < minutesOf(date), `before ${shownDate(date)}`);

/** `org-check-after-date`: entries scheduled or due at `date` or later. */
export const afterDateTree = (ctx: CommandContext, date: LocalDateTime): SparseTree =>
  plannedTree(ctx, (time) => time >= minutesOf(date), `after ${shownDate(date)}`);

/** `org-check-dates-range`: entries scheduled or due from `from` on and before `to`. */
export const dateRangeTree = (
  ctx: CommandContext,
  from: LocalDateTime,
  to: LocalDateTime,
): SparseTree =>
  plannedTree(
    ctx,
    (time) => time >= minutesOf(from) && time < minutesOf(to),
    `between ${shownDate(from)} and ${shownDate(to)}`,
  );

/** Matches that touch count as one, since Org sees no gap between their highlights. */
const joined = (matches: TextRange[]): TextRange[] =>
  matches
    .filter(({ start, end }) => end > start)
    .reduce<TextRange[]>((ranges, match) => {
      const last = ranges[ranges.length - 1];
      return last !== undefined && last.end >= match.start
        ? [...ranges.slice(0, -1), { start: last.start, end: Math.max(last.end, match.end) }]
        : [...ranges, match];
    }, []);

/** `org-occur-next-match`: the start of the match `count` further on, or back when negative. */
export const matchFrom = (
  matches: TextRange[],
  offset: number,
  count = 1,
): number | undefined => {
  const starts = joined(matches).map(({ start }) => start);
  return count > 0
    ? starts.filter((start) => start > offset)[count - 1]
    : starts.filter((start) => start < offset).reverse()[-count - 1];
};
