import { Headline, OrgData, OrgElement, Section } from "./element-types";
import { Mode, parseElements } from "./elements";
import { parseHeadingLine } from "./heading-line";
import { findIndexFrom, unfold } from "./iterate";
import { HEADLINE } from "./patterns";
import { Source, createSource, skipBlank } from "./source";
import {
  DEFAULT_TODO_KEYWORDS,
  KeywordLine,
  TodoKeywords,
  keywordLines,
  todoKeywordLines,
  todoKeywordsOf,
  todoSettings,
} from "./todo-keywords";
import { flattenElements } from "./traverse";

export { KeywordLine };

export interface ParseOptions {
  /** Keywords to use when the text has no `#+TODO:` line of its own. */
  todoKeywords?: TodoKeywords;
  /** Keyword lines of the text's `#+SETUPFILE:` files, which count as its own. */
  setupLines?: KeywordLine[];
}

interface Heading {
  line: number;
  level: number;
}

interface Outline {
  src: Source;
  headings: Heading[];
  keywords: TodoKeywords;
}

const section = (
  src: Source,
  from: number,
  limit: number,
  mode: Mode,
): Section => ({
  type: "section",
  begin: src.starts[from],
  end: src.starts[limit],
  postAffiliated: src.starts[from],
  contentsBegin: src.starts[from],
  contentsEnd: src.starts[limit],
  postBlank: 0,
  children: parseElements(src, from, limit, mode),
});

/** Parses heading `index` with its subtree; `next` is the heading after it. */
const headline = (
  outline: Outline,
  index: number,
): { node: Headline; next: number } => {
  const { src, headings, keywords } = outline;
  const { line, level } = headings[index];
  const sibling = findIndexFrom(
    headings,
    index + 1,
    headings.length,
    (heading) => heading.level <= level,
  );
  const next = sibling === -1 ? headings.length : sibling;
  const end = next < headings.length ? headings[next].line : src.lines.length;
  const firstChild = index + 1 < next ? headings[index + 1].line : end;
  const contents = skipBlank(src, line + 1, end);
  const hasContents = contents < end;
  return {
    next,
    node: {
      type: "headline",
      begin: src.starts[line],
      end: src.starts[end],
      postAffiliated: src.starts[line],
      contentsBegin: hasContents ? src.starts[contents] : null,
      contentsEnd: hasContents ? src.starts[end] : null,
      postBlank: hasContents ? 0 : end - line - 1,
      children: [
        ...(contents < firstChild
          ? [section(src, contents, firstChild, "planning")]
          : []),
        ...unfold(index + 1, (child) => {
          if (child >= next) return undefined;
          const parsed = headline(outline, child);
          return [parsed.node, parsed.next];
        }),
      ],
      ...parseHeadingLine(src.lines[line], keywords),
    },
  };
};

/** Reads heading lines again with `keywords`; `lines` is keyed by offset. */
const withTodoKeywords = (
  element: OrgElement,
  lines: Map<number, string>,
  keywords: TodoKeywords,
): OrgElement => {
  const children = element.children.map((child) =>
    withTodoKeywords(child, lines, keywords),
  );
  const line = lines.get(element.begin);
  return element.type === "headline" && line !== undefined
    ? { ...element, children, ...parseHeadingLine(line, keywords) }
    : { ...element, children };
};

/**
 * Parses Org text into the tree `org-element-parse-buffer` builds at element
 * granularity: headlines, sections and every element inside them, but not the
 * inline objects within paragraphs and titles.
 */
export function parseOrg(text: string, options: ParseOptions = {}): OrgData {
  const src = createSource(text);
  const headings = src.lines.flatMap((line, index) =>
    HEADLINE.test(line)
      ? [{ line: index, level: line.indexOf(" ") }]
      : [],
  );
  const outline: Outline = {
    src,
    headings,
    keywords: options.todoKeywords ?? DEFAULT_TODO_KEYWORDS,
  };
  const lineCount = src.lines.length;
  const nonBlank = skipBlank(src, 0, lineCount);
  // Text that is all whitespace still gets a section when it does not end in
  // a newline: Org reads its last line as a paragraph.
  const first =
    nonBlank === lineCount && lineCount > 0 && !text.endsWith("\n")
      ? lineCount - 1
      : nonBlank;
  const firstHeading = headings.length > 0 ? headings[0].line : lineCount;
  const tree: OrgData = {
    type: "org-data",
    begin: 0,
    end: text.length,
    postAffiliated: 0,
    contentsBegin: src.starts[first],
    contentsEnd: text.length,
    postBlank: 0,
    children: [
      ...(first < firstHeading
        ? [section(src, first, firstHeading, "top-comment")]
        : []),
      ...unfold(0, (index) => {
        if (index >= headings.length) return undefined;
        const parsed = headline(outline, index);
        return [parsed.node, parsed.next];
      }),
    ],
  };
  // Heading lines can only be read once the whole tree is known, because a
  // `#+TODO:` line anywhere in the text changes which words are keywords.
  const todoLines = todoKeywordLines([
    ...(options.setupLines ?? []),
    ...keywordLines(flattenElements(tree)),
  ]);
  if (todoLines.length === 0) return tree;
  const inBuffer = todoKeywordsOf(todoSettings(todoLines));
  const headingLines = new Map(
    headings.map(({ line }): [number, string] => [
      src.starts[line],
      src.lines[line],
    ]),
  );
  return withTodoKeywords(tree, headingLines, inBuffer) as OrgData;
}
