import { TextChange } from "./edit";
import { Headline, OrgData } from "./element-types";
import { DEFAULT_TAGS_COLUMN, headingFields } from "./entry";
import { findIndexFrom } from "./iterate";
import { BRACKET_LINK, HEADLINE } from "./patterns";
import { Source, lineAt } from "./source";
import { TodoKeywords } from "./todo-keywords";
import { flattenElements } from "./traverse";

const TAGGED_HEADING =
  /^(\*+(?: .*?)?)[ \t]+(:[\p{L}\p{M}\p{Nd}\p{Nl}_@#%:]+:)[ \t]*$/u;

/** A heading line with its tags where `org-align-tags` puts them. */
export const realignTags = (
  line: string,
  tagsColumn = DEFAULT_TAGS_COLUMN,
): string => {
  const match = TAGGED_HEADING.exec(line);
  if (match === null) return line;
  const [, head, tags] = match;
  const column = tagsColumn >= 0 ? tagsColumn : -tagsColumn - tags.length;
  return head + " ".repeat(Math.max(column - head.length, 1)) + tags;
};

const levelOf = (line: string): number => line.indexOf(" ");

const headingLevels = (text: string): number[] =>
  text.split("\n").filter((line) => HEADLINE.test(line)).map(levelOf);

/**
 * Org's `org-kill-is-subtree-p`: the text starts with a heading, blank lines
 * aside, and no later heading is higher up than that first one.
 */
export const isSubtreeText = (text: string): boolean => {
  const first = text.split("\n").find((line) => line.trim() !== "");
  const levels = headingLevels(text);
  return (
    first !== undefined &&
    HEADLINE.test(first) &&
    levels.every((level) => level >= levels[0])
  );
};

/**
 * Subtree text as `org-paste-subtree` leaves it at `level`: every heading
 * moved by the same number of stars with its tags realigned, and a final
 * newline. The first heading's tags are realigned even when nothing moves.
 */
export const subtreeAtLevel = (
  text: string,
  level: number,
  tagsColumn = DEFAULT_TAGS_COLUMN,
): string => {
  const shift = level - (headingLevels(text)[0] ?? level);
  const lines = text.split("\n");
  const first = lines.findIndex((line) => HEADLINE.test(line));
  const shifted = lines.map((line, index) => {
    if (!HEADLINE.test(line)) return line;
    if (shift === 0) return index === first ? realignTags(line, tagsColumn) : line;
    return realignTags(
      "*".repeat(levelOf(line) + shift) + line.slice(levelOf(line)),
      tagsColumn,
    );
  });
  const joined = shifted.join("\n");
  return joined.endsWith("\n") ? joined : `${joined}\n`;
};

const STATISTICS_COOKIE = /\[[0-9]+%\]|\[[0-9]+\/[0-9]+\]/g;

/** Text with each bracket link replaced by its description, or its target. */
export const linkDisplayFormat = (text: string): string =>
  text.replace(
    new RegExp(BRACKET_LINK.source, "g"),
    (_, target: string, description?: string) => description ?? target,
  );

/** A heading's title as it appears in outline paths. */
export const outlineTitle = (line: string, keywords: TodoKeywords): string =>
  linkDisplayFormat(
    headingFields(line, keywords).title.replace(STATISTICS_COOKIE, ""),
  ).trim();

export interface OutlineEntry {
  headline: Headline;
  /** Titles from the top-level ancestor down to the heading itself. */
  path: string[];
}

/** Every heading down to `maxLevel` with its outline path, in document order. */
export const outlineEntries = (
  src: Source,
  tree: OrgData,
  keywords: TodoKeywords,
  maxLevel = Infinity,
): OutlineEntry[] => {
  const walk = (headline: Headline, parents: string[]): OutlineEntry[] => {
    if (headline.level > maxLevel) return [];
    const path = [
      ...parents,
      outlineTitle(src.lines[lineAt(src, headline.begin)], keywords),
    ];
    return [
      { headline, path },
      ...headline.children.flatMap((child) =>
        child.type === "headline" ? walk(child, path) : [],
      ),
    ];
  };
  return tree.children.flatMap((child) =>
    child.type === "headline" ? walk(child, []) : [],
  );
};

export interface TextRange {
  start: number;
  end: number;
}

/**
 * What a refile moves: the subtree at the cursor through the blank lines
 * after it, or with a selection the whole lines it covers, extended to the
 * end of the last subtree it touches. Null when that is not a run of subtrees.
 */
export const refileRange = (
  src: Source,
  tree: OrgData,
  selection: TextRange,
): TextRange | null => {
  const headlines = flattenElements(tree).filter(
    (element): element is Headline => element.type === "headline",
  );
  const innermostAt = (offset: number): Headline | undefined =>
    headlines
      .filter((headline) => headline.begin <= offset && offset < headline.end)
      .slice(-1)[0];
  const clamp = (offset: number): number =>
    Math.max(Math.min(offset, src.text.length - 1), 0);
  if (selection.start === selection.end) {
    const headline = innermostAt(clamp(selection.start));
    return headline ? { start: headline.begin, end: headline.end } : null;
  }
  const start = src.starts[lineAt(src, clamp(selection.start))];
  const last = innermostAt(clamp(selection.end - 1));
  const end = last ? last.end : selection.end;
  return isSubtreeText(src.text.slice(start, end)) ? { start, end } : null;
};

export interface RefileOptions {
  /** `org-reverse-note-order`: file as the first child, not the last. */
  reversed?: boolean;
  tagsColumn?: number;
}

/** The line of the first heading after `line`, or the line count. */
const nextHeadingLine = (src: Source, line: number): number => {
  const next = findIndexFrom(src.lines, line + 1, src.lines.length, (text) =>
    HEADLINE.test(text),
  );
  return next === -1 ? src.lines.length : next;
};

const offsetOfLine = (src: Source, line: number): number =>
  line >= src.lines.length ? src.text.length : src.starts[line];

/**
 * The change that files subtree `text` under `target`, or at the top level
 * of the file when `target` is null, where `org-refile` puts it: after the
 * target's last child, or before its first one when reversed.
 */
export const refileInsertion = (
  src: Source,
  target: Headline | null,
  text: string,
  options: RefileOptions = {},
): TextChange => {
  const at =
    target === null
      ? options.reversed
        ? offsetOfLine(src, nextHeadingLine(src, -1))
        : src.text.length
      : options.reversed
        ? offsetOfLine(src, nextHeadingLine(src, lineAt(src, target.begin)))
        : target.end;
  const needsNewline = at > 0 && src.text[at - 1] !== "\n";
  return {
    start: at,
    end: at,
    text:
      (needsNewline ? "\n" : "") +
      subtreeAtLevel(text, (target?.level ?? 0) + 1, options.tagsColumn),
  };
};

/** True when `target` starts inside `range`, where Org refuses to refile. */
export const isInsideRange = (range: TextRange, target: Headline | null): boolean =>
  target !== null && range.start <= target.begin && target.begin < range.end;

/** Refiling within one file: the cut and the insertion as one set of changes. */
export const refileWithinFile = (
  src: Source,
  range: TextRange,
  target: Headline | null,
  options: RefileOptions = {},
): TextChange[] | null =>
  isInsideRange(range, target)
    ? null
    : [
        refileInsertion(src, target, src.text.slice(range.start, range.end), options),
        { start: range.start, end: range.end, text: "" },
      ];
