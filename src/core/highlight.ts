import { Headline, OrgData, TodoType } from "./element-types";
import { Source, lineAt } from "./source";
import { flattenElements } from "./traverse";

export interface Span {
  start: number;
  end: number;
}

export interface KeywordSpan extends Span {
  keyword: string;
  type: TodoType;
}

export interface TodoHighlights {
  /** The TODO keyword of every heading that has one. */
  keywords: KeywordSpan[];
  /** What follows the keyword on headings in a done state, which Org dims. */
  doneHeadlines: Span[];
}

const keywordSpan = (src: Source, headline: Headline): KeywordSpan[] => {
  if (headline.todoKeyword === null || headline.todoType === null) return [];
  const line = lineAt(src, headline.begin);
  const start =
    src.starts[line] + (/^\*+[ \t]*/.exec(src.lines[line])?.[0].length ?? 0);
  return [
    {
      start,
      end: start + headline.todoKeyword.length,
      keyword: headline.todoKeyword,
      type: headline.todoType,
    },
  ];
};

const restOfLine = (src: Source, { end }: KeywordSpan): Span[] => {
  const line = lineAt(src, end);
  const rest = src.lines[line].slice(end - src.starts[line]);
  const start = end + rest.length - rest.replace(/^[ \t]+/, "").length;
  const stop = end + rest.replace(/[ \t]+$/, "").length;
  return start < stop ? [{ start, end: stop }] : [];
};

/**
 * Where a document's TODO keywords are, read from the parse so that keywords
 * from `#+TODO:` lines and settings count and look-alike words do not.
 */
export const todoHighlights = (src: Source, tree: OrgData): TodoHighlights => {
  const keywords = flattenElements(tree).flatMap((element) =>
    element.type === "headline" ? keywordSpan(src, element) : [],
  );
  return {
    keywords,
    doneHeadlines: keywords
      .filter(({ type }) => type === "done")
      .flatMap((keyword) => restOfLine(src, keyword)),
  };
};
