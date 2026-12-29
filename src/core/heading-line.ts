import { Headline, TodoType } from "./element-types";
import { TodoKeywords } from "./todo-keywords";

export type HeadingLine = Pick<
  Headline,
  | "level"
  | "rawValue"
  | "todoKeyword"
  | "todoType"
  | "priority"
  | "tags"
  | "commented"
  | "archived"
>;

/** Org's `[[:alnum:]_@#%:]`, with letters, marks and digits of any script. */
const TAGS = /(:[\p{L}\p{M}\p{Nd}\p{Nl}_@#%:]+:)[ \t]*$/u;
const ARCHIVE_TAG = "ARCHIVE";

const skipSpaces = (text: string): string => text.replace(/^[ \t]+/, "");

const leadingKeyword = (text: string, keywords: string[]): string | null =>
  keywords.find(
    (keyword) =>
      text.startsWith(keyword) &&
      (text.length === keyword.length || text[keyword.length] === " "),
  ) ?? null;

/**
 * Splits a heading line into its parts the way org-element reads it: stars,
 * TODO keyword, priority cookie, COMMENT marker, title, tags.
 */
export function parseHeadingLine(
  line: string,
  keywords: TodoKeywords,
): HeadingLine {
  const level = /^\*+/.exec(line)?.[0].length ?? 0;
  const afterStars = skipSpaces(line.slice(level));

  const todoKeyword = leadingKeyword(afterStars, [
    ...keywords.active,
    ...keywords.done,
  ]);
  const todoType: TodoType | null =
    todoKeyword === null
      ? null
      : keywords.done.includes(todoKeyword)
        ? "done"
        : "todo";
  const afterTodo =
    todoKeyword === null
      ? afterStars
      : skipSpaces(afterStars.slice(todoKeyword.length));

  const cookie = /^\[#(.)\][ \t]*/.exec(afterTodo);
  const afterPriority = cookie ? afterTodo.slice(cookie[0].length) : afterTodo;

  const comment = /^COMMENT(?: |$)/.exec(afterPriority);
  const title = comment
    ? skipSpaces(afterPriority.slice(comment[0].length))
    : afterPriority;

  const tagMatch = TAGS.exec(title);
  const tags = tagMatch ? tagMatch[1].slice(1, -1).split(":") : [];

  return {
    level,
    rawValue: (tagMatch ? title.slice(0, tagMatch.index) : title).trim(),
    todoKeyword,
    todoType,
    priority: cookie ? cookie[1] : null,
    tags,
    commented: comment !== null,
    archived: tags.includes(ARCHIVE_TAG),
  };
}
