import { findIndexFrom, findLastIndexBefore } from "./iterate";

export interface Source {
  text: string;
  /** Line texts without their terminators. */
  lines: string[];
  /** Offset of each line start, then the text length as a sentinel. */
  starts: number[];
}

export function createSource(text: string): Source {
  const split = text.split("\n");
  const raw = text === "" || text.endsWith("\n") ? split.slice(0, -1) : split;
  const starts = raw.reduce<number[]>(
    (acc, line) => {
      acc.push(acc[acc.length - 1] + line.length + 1);
      return acc;
    },
    [0],
  );
  return {
    text,
    lines: raw.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line)),
    starts: [...starts.slice(0, raw.length), text.length],
  };
}

/** Index of the line that holds the character at `offset`. */
export const lineAt = (src: Source, offset: number): number => {
  const search = (low: number, high: number): number => {
    if (low >= high) return low;
    const middle = Math.ceil((low + high) / 2);
    return src.starts[middle] <= offset
      ? search(middle, high)
      : search(low, middle - 1);
  };
  return search(0, src.lines.length - 1);
};

/** Offset just after the text of `line`, before its terminator. */
export const lineEnd = (src: Source, line: number): number =>
  src.starts[line] + src.lines[line].length;

export const isBlank = (line: string): boolean => /^[ \t]*$/.test(line);

/** First non-blank line in [from, limit), or `limit` when there is none. */
export const skipBlank = (src: Source, from: number, limit: number): number => {
  const index = findIndexFrom(src.lines, from, limit, (line) => !isBlank(line));
  return index === -1 ? limit : index;
};

/** Line after the last non-blank line in [floor, before), or `floor`. */
export const contentEnd = (
  src: Source,
  before: number,
  floor: number,
): number => {
  const index = findLastIndexBefore(
    src.lines,
    before,
    floor,
    (line) => !isBlank(line),
  );
  return index === -1 ? floor : index + 1;
};

export const hasLine = (
  src: Source,
  from: number,
  limit: number,
  pattern: RegExp,
): boolean =>
  findIndexFrom(src.lines, from, limit, (line) => pattern.test(line)) !== -1;

export const endsWithNewline = (src: Source, line: number): boolean =>
  line < src.lines.length - 1 || src.text.endsWith("\n");

/**
 * Width of a line's leading whitespace as Org measures it for lists: a tab
 * counts as 8 columns wherever it falls, not up to the next tab stop.
 */
export const indentation = (line: string): number =>
  [...(/^[ \t]*/.exec(line)?.[0] ?? "")].reduce(
    (width, char) => width + (char === "\t" ? 8 : 1),
    0,
  );
