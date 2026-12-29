import {
  HARD_NEWLINE,
  columnAfter,
  isBreakable,
  isUnspaced,
  notAtLineEnd,
  notAtLineStart,
  stringWidth,
} from "./chars";

export type Justification = "left" | "center" | "right";

// `adaptive-fill-regexp`.
const ADAPTIVE_PREFIX = /^[-–!|#%;>*·•‣⁃◦ \t]*/;
// `(sentence-end)` with `sentence-end-double-space` on.
const SENTENCE_END =
  "(?:[.?!…‽][\\]\"'”’)}»›]*(?:$|[ \u00a0]$|\t|[ \u00a0][ \u00a0])|[。．？！]+)[ \u00a0\t\n]*";
const SENTENCE_END_AT_EOL = new RegExp(`${SENTENCE_END}$`, "gmu");
const EXTRA_SPACES = new RegExp(`(${SENTENCE_END}) *|  +`, "gmu");
const UNSPACED_SENTENCE_END = "。．？！";
// `kinsoku-limit`.
const KINSOKU_LIMIT = 4;

const isSpace = (char: string | undefined): boolean => char === " " || char === "\t";

const quote = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `fill-match-adaptive-prefix`. */
const adaptivePrefix = (line: string, width: number): string | null => {
  const prefix = ADAPTIVE_PREFIX.exec(line)?.[0] ?? "";
  return Array.from(prefix).length >= width ? null : prefix;
};

/** `fill-common-string-prefix`. */
const commonPrefix = (first: string, second: string): string | null => {
  if (first === second) return first;
  const other = Array.from(second);
  const chars = Array.from(first);
  const differs = chars.findIndex((char, index) => char !== other[index]);
  const common = differs === -1 ? first : chars.slice(0, differs).join("");
  return common === "" ? null : common;
};

/**
 * `fill-context-prefix`: what the lines after the first start with. A prefix
 * that only the one line of a paragraph has turns into as many blanks.
 */
const contextPrefix = (lines: string[], width: number): string | null => {
  const first = adaptivePrefix(lines[0], width);
  if (lines.length === 1) {
    if (first === null) return null;
    return /^[ \t]*$/.test(first) ? first : " ".repeat(stringWidth(first));
  }
  const second = /^(?:\f|[ \t]*$)/.test(lines[1]) ? null : adaptivePrefix(lines[1], width);
  if (second === null) return null;
  const marks = second.split(/[ \t]+/).filter(Boolean);
  const leads = new RegExp(`^${marks.map((mark) => `.*${quote(mark)}`).join("")}`, "u");
  return leads.test(first ?? "") ? second : commonPrefix(first ?? "", second);
};

/** What `fill-delete-prefix` looks for at the start of a line. */
const prefixPattern = (prefix: string | null): RegExp =>
  prefix === null || /^[ \t]*$/.test(prefix)
    ? /^[ \t]*/
    : new RegExp(
        `^[ \\t]*(?:${quote(prefix).replace(/[ \t]+/g, "[ \\t]*")})?[ \\t]*`,
        "u",
      );

/** The first part of `fill-delete-newlines`: a blank after a sentence that ends its line. */
const spaceSentenceEnds = (text: string, from: number): string => {
  let current = text;
  let start = from;
  for (;;) {
    SENTENCE_END_AT_EOL.lastIndex = start;
    const match = SENTENCE_END_AT_EOL.exec(current);
    const end = match === null ? current.length : match.index + match[0].length;
    if (match === null || end >= current.length) return current;
    const spaced =
      isSpace(current[end - 1]) || UNSPACED_SENTENCE_END.includes(current[match.index]);
    current = spaced ? current : `${current.slice(0, end)} ${current.slice(end)}`;
    start = spaced ? end : end + 1;
  }
};

/** Newlines become blanks, except between characters of scripts without them. */
const joinLines = (text: string): string =>
  text.replace(/\n/gu, (_newline, offset: number) => {
    const before = Array.from(text.slice(Math.max(0, offset - 2), offset)).pop();
    const after = Array.from(text.slice(offset + 1, offset + 3))[0];
    const breakable = isBreakable(after) || isBreakable(before);
    return breakable && (isUnspaced(after) || isUnspaced(before)) ? "" : " ";
  });

/** How many blanks `canonically-space-region` leaves of a run that ends no sentence. */
const blanksKept = (text: string, end: number): number => {
  const before = text.slice(0, end).replace(/[ \]})"']+$/u, "");
  if (before === "") return 1;
  const last = before[before.length - 1];
  if (".?!".includes(last)) return 2;
  return last === "\n" ? 0 : 1;
};

/** `canonically-space-region` from `from` to the end of `text`. */
const canonicallySpace = (text: string, from: number): string => {
  let current = text.slice(0, from) + text.slice(from).replace(/\t/g, " ");
  let start = from;
  for (;;) {
    EXTRA_SPACES.lastIndex = start;
    const match = EXTRA_SPACES.exec(current);
    if (match === null) return current;
    const end = match.index + match[0].length;
    const sentenceEnd = match[1] === undefined ? null : match.index + match[1].length;
    const keepUntil =
      sentenceEnd === null
        ? match.index + blanksKept(current, end)
        : end > sentenceEnd
          ? sentenceEnd
          : Math.min(end, current.slice(0, end).replace(/ +$/, "").length + 2);
    current = current.slice(0, keepUntil) + current.slice(end);
    start = keepUntil;
  }
};

/**
 * One line of a paragraph being filled, as characters. `start` is where the
 * text that may be broken begins, after the prefix.
 */
interface Line {
  chars: string[];
  start: number;
}

/** The first index from `from` up that `stops` holds at, or the length of `chars`. */
const scan = (chars: string[], from: number, stops: (index: number) => boolean): number => {
  let index = from;
  while (index < chars.length && !stops(index)) index += 1;
  return index;
};

/** The first index from `from` down to `limit` that `stops` holds at, or `limit`. */
const scanBack = (from: number, limit: number, stops: (index: number) => boolean): number => {
  let index = from;
  while (index > limit && !stops(index)) index -= 1;
  return index;
};

const skipBlanksBack = (chars: string[], at: number, limit = 0): number =>
  scanBack(at, limit, (index) => !isSpace(chars[index - 1]));

const skipBlanks = (chars: string[], at: number): number =>
  scan(chars, at, (index) => !isSpace(chars[index]));

/** `fill-nobreak-p`: no break after a period that a single blank follows. */
const noBreakAt = (chars: string[], at: number): boolean => {
  if (at === 0) return false;
  const index = scanBack(at, 0, (before) => chars[before - 1] !== " ");
  return (
    chars[index - 1] === "." &&
    chars[index] === " " &&
    chars[index + 1] !== undefined &&
    chars[index + 1] !== " "
  );
};

/** Where a search backward from `at` for a place to break ends, or null. */
const breakBefore = (chars: string[], at: number, limit: number): number | null => {
  const matches = (index: number): boolean =>
    isSpace(chars[index]) ||
    (index + 2 <= at && (isBreakable(chars[index]) || isBreakable(chars[index + 1])));
  const found = scanBack(at - 1, limit - 1, matches);
  return found < limit ? null : found;
};

const afterBreakable = (chars: string[], index: number): boolean =>
  chars[index - 1] === " " || isBreakable(chars[index - 1]);

/** `kinsoku-longer`. */
const kinsokuLonger = (chars: string[], at: number, width: number): number | null => {
  const end = scan(
    chars,
    at + 1,
    (index) => !notAtLineStart(chars[index]) && afterBreakable(chars, index),
  );
  return columnAfter(chars.slice(0, end)) < width + KINSOKU_LIMIT ? end : null;
};

/** `kinsoku-shorter`. */
const kinsokuShorter = (chars: string[], at: number, limit: number): number => {
  const end = scanBack(
    at - 1,
    limit,
    (index) =>
      !notAtLineEnd(chars[index - 1]) &&
      !notAtLineStart(chars[index]) &&
      afterBreakable(chars, index),
  );
  return limit < end ? end : at;
};

/** `kinsoku`: keeps characters off the line edge they may not stand at. */
const kinsoku = (chars: string[], at: number, limit: number, width: number): number => {
  const longer = notAtLineStart(chars[at]) ? kinsokuLonger(chars, at, width) : null;
  const point = longer ?? at;
  const shorten =
    (notAtLineStart(chars[at]) && longer === null) || notAtLineEnd(chars[point - 1]);
  return shorten ? kinsokuShorter(chars, point, limit) : point;
};

const isAscii = (char: string | undefined): boolean =>
  char !== undefined && (char.codePointAt(0) ?? 0) < 0x80;

/** The first place to break after `start` when there is none before the fill column. */
const breakAfter = (chars: string[], start: number): number => {
  const step = (at: number): number => {
    const word = skipBlanks(chars, at);
    return isBreakable(chars[word])
      ? word + 1
      : scan(chars, word, (index) => isSpace(chars[index]) || isBreakable(chars[index]));
  };
  let at = step(start);
  while (at < chars.length && noBreakAt(chars, at)) at = step(at);
  return at;
};

/** `fill-move-to-break-point`: where to break `line`, looking back from `at`. */
const breakPoint = ({ chars, start }: Line, at: number, width: number): number => {
  const search = (from: number): number => {
    const space = breakBefore(chars, from, start);
    if (space === null) return start;
    return noBreakAt(chars, space + 1)
      ? search(skipBlanksBack(chars, space + 1, start))
      : space + 1;
  };
  const found = skipBlanksBack(chars, search(Math.max(at, start)));
  if (found <= start) return breakAfter(chars, start);
  if (isAscii(chars[found - 1]) && isAscii(chars[found])) return found;
  return isUnspaced(chars[found]) || isUnspaced(chars[found - 1])
    ? kinsoku(chars, found, start, width)
    : found;
};

/** `move-to-column`: the index the column falls on, after a character it falls inside. */
const indexAtColumn = (chars: string[], column: number): number =>
  scan(chars, 0, (index) => columnAfter(chars.slice(0, index)) >= column);

/**
 * The first line that fits `width` broken off `line`, and the rest after
 * `prefix`; no rest when all of it fits or nothing can be broken off.
 */
const breakLine = (
  line: Line,
  prefix: string[],
  width: number,
): { head: string; rest: Line | null } => {
  const { chars } = line;
  const column = indexAtColumn(chars, width);
  const whole = { head: chars.join(""), rest: null };
  if (column >= chars.length) return whole;
  const reach = columnAfter(chars.slice(0, column)) > width ? column : column + 1;
  const broken = skipBlanks(chars, breakPoint(line, reach, width));
  if (broken >= chars.length) return whole;
  return {
    head: chars.slice(0, skipBlanksBack(chars, broken)).join(""),
    rest: { chars: [...prefix, ...chars.slice(broken)], start: prefix.length },
  };
};

/** Breaks one long line into the lines that fit `width`, each after `prefix`. */
const breakLines = (line: Line, prefix: string, width: number): string[] => {
  const prefixChars = Array.from(prefix);
  const lines: string[] = [];
  let rest: Line | null = line;
  while (rest !== null) {
    const broken = breakLine(rest, prefixChars, width);
    lines.push(broken.head);
    rest = broken.rest;
  }
  return lines;
};

interface JustifyOptions {
  /** The fill prefix of the paragraph, which the text of a line starts after. */
  prefix?: string | null;
  /** Whether `adaptive-fill-mode` is on, so that marks at the start stay there. */
  adaptive?: boolean;
}

/** `justify-current-line` for the two ways that move text. */
export const justifyLine = (
  line: string,
  width: number,
  how: Justification,
  { prefix = null, adaptive = false }: JustifyOptions = {},
): string => {
  if (how === "left") return line;
  const chars = Array.from(line);
  const end = skipBlanksBack(chars, chars.length);
  if (end === 0 || (how === "right" && columnAfter(chars.slice(0, end)) === width)) {
    return line;
  }
  const afterBlanks = skipBlanks(chars, 0);
  const prefixChars = prefix ? Array.from(prefix) : [];
  const hasPrefix =
    prefixChars.length > 0 &&
    chars.slice(afterBlanks, afterBlanks + prefixChars.length).join("") === prefix;
  const prefixEnd = hasPrefix
    ? afterBlanks + prefixChars.length
    : adaptive
      ? afterBlanks +
        Array.from(ADAPTIVE_PREFIX.exec(chars.slice(afterBlanks).join(""))?.[0] ?? "").length
      : afterBlanks;
  const textStart = skipBlanks(chars, prefixEnd);
  const indent = columnAfter(chars.slice(0, textStart));
  const endColumn = columnAfter(chars.slice(0, end));
  const target =
    how === "right"
      ? indent + width - endColumn
      : Math.trunc((width - (endColumn - indent)) / 2);
  const before = chars.slice(0, prefixEnd).join("");
  const text = chars.slice(textStart).join("");
  const gap = Math.max(0, target - columnAfter(chars.slice(0, prefixEnd)));
  return `${before}${" ".repeat(gap)}${text}`;
};

/** `org-ascii--justify-lines`. */
export const justifyLines = (text: string, width: number, how: Justification): string =>
  text
    .split("\n")
    .map((line) => justifyLine(line, width, how))
    .join("\n");

/** `fill-region-as-paragraph` on text that ends before its last newlines. */
const fillParagraph = (text: string, width: number, justify: Justification): string => {
  const lines = text.split("\n");
  const prefix = contextPrefix(lines, width);
  const pattern = prefixPattern(prefix);
  const moved = justify === "left" ? lines[0] : lines[0].replace(/^[ \t]+/, "");
  const from = pattern.exec(moved)?.[0].length ?? 0;
  const unprefixed = [moved, ...lines.slice(1).map((line) => line.replace(pattern, ""))];
  const spaced = spaceSentenceEnds(unprefixed.join("\n"), from);
  const textStart = from + (/^[ \t]*/.exec(spaced.slice(from))?.[0].length ?? 0);
  const squeezed = canonicallySpace(joinLines(spaced), textStart).replace(/[ \t]+$/, "");
  const chars = Array.from(squeezed);
  const start = Array.from(squeezed.slice(0, from)).length;
  return breakLines({ chars, start }, prefix ?? "", width)
    .map((line) => justifyLine(line, width, justify, { prefix, adaptive: true }))
    .join("\n");
};

/** The text up to a hard newline, when `hard`, or up to the end. */
const fillStretch = (
  body: string,
  hard: boolean,
  width: number,
  justify: Justification,
): string => {
  const text = body.replace(/\n+$/, "");
  const ending = hard || text !== body ? "\n" : "";
  const leading = /^[ \t\n]*/.exec(body)?.[0] ?? "";
  if (leading.length === body.length) return body + (hard ? "\n" : "");
  const from = leading.lastIndexOf("\n") + 1;
  return text.slice(0, from) + fillParagraph(text.slice(from), width, justify) + ending;
};

/**
 * `fill-region` over all of `text` with `use-hard-newlines` on: each stretch
 * between hard newlines is filled to `width` as one paragraph.
 */
export const fillText = (text: string, width: number, justify: Justification = "left"): string =>
  text
    .split(HARD_NEWLINE)
    .map((stretch, index, all) => fillStretch(stretch, index < all.length - 1, width, justify))
    .join("");
