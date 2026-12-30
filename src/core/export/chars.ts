import {
  BREAKABLE,
  CharRanges,
  DOUBLE_WIDTH,
  NO_SPACE_BETWEEN_WORDS,
  NOT_AT_LINE_END,
  NOT_AT_LINE_START,
  ZERO_WIDTH,
} from "./char-tables";

/**
 * Marks the newline after it as a hard one, as the `hard` text property does
 * in Emacs: filling keeps the line break. It takes no column, and no output
 * keeps it.
 */
export const HARD_MARK = "\uDFFF";

/** `hard-newline`. */
export const HARD_NEWLINE = `${HARD_MARK}\n`;

const TAB_WIDTH = 8;

const within = (ranges: CharRanges, code: number): boolean => {
  const search = (low: number, high: number): boolean => {
    if (low > high) return false;
    const middle = Math.floor((low + high) / 2);
    const range = ranges[middle];
    const [from, to] = typeof range === "number" ? [range, range] : range;
    if (code < from) return search(low, middle - 1);
    return code > to ? search(middle + 1, high) : true;
  };
  return search(0, ranges.length - 1);
};

const inTable =
  (ranges: CharRanges) =>
  (char: string | undefined): boolean =>
    char !== undefined && char !== "" && within(ranges, char.codePointAt(0) ?? 0);

/** Category `|`: a line may be broken on either side of the character. */
export const isBreakable = inTable(BREAKABLE);
/** Category `>`: not at the start of a line. */
export const notAtLineStart = inTable(NOT_AT_LINE_START);
/** Category `<`: not at the end of a line. */
export const notAtLineEnd = inTable(NOT_AT_LINE_END);
/** Scripts written without spaces between words, which kinsoku looks after. */
export const isUnspaced = inTable(NO_SPACE_BETWEEN_WORDS);

/** `char-width`, a tab counting as `tab-width`. */
export const charWidth = (char: string): number => {
  if (char === "\t") return TAB_WIDTH;
  if (char === HARD_MARK) return 0;
  const code = char.codePointAt(0) ?? 0;
  if (code < 0x300) return 1;
  if (within(ZERO_WIDTH, code)) return 0;
  return within(DOUBLE_WIDTH, code) ? 2 : 1;
};

/** `string-width`. */
export const stringWidth = (text: string): number =>
  Array.from(text).reduce((width, char) => width + charWidth(char), 0);

/** The column after `chars` on a line that starts at column 0, as `current-column`. */
export const columnAfter = (chars: string[]): number =>
  chars.reduce(
    (column, char) =>
      char === "\t" ? column + TAB_WIDTH - (column % TAB_WIDTH) : column + charWidth(char),
    0,
  );
