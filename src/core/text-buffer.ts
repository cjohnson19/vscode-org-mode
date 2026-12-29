import { EditResult, TextChange } from "./edit";

/**
 * Text with a point, edited the way an Emacs buffer is. Org's structure
 * commands are sequences of small insertions and deletions around point, and
 * where point ends up is part of what they do, so the ports of those commands
 * replay the same steps on one of these.
 */
export interface TextBuffer {
  text: string;
  point: number;
}

export const lineStart = (text: string, offset: number): number =>
  offset === 0 ? 0 : text.lastIndexOf("\n", offset - 1) + 1;

export const lineEnd = (text: string, offset: number): number => {
  const newline = text.indexOf("\n", offset);
  return newline === -1 ? text.length : newline;
};

export const lineTextAt = (text: string, offset: number): string =>
  text.slice(lineStart(text, offset), lineEnd(text, offset));

export const atLineStart = ({ text, point }: TextBuffer): boolean =>
  lineStart(text, point) === point;

export const atLineEnd = ({ text, point }: TextBuffer): boolean =>
  lineEnd(text, point) === point;

export const moveTo = (buffer: TextBuffer, point: number): TextBuffer => ({
  text: buffer.text,
  point: Math.max(0, Math.min(point, buffer.text.length)),
});

/** Where a marker at `offset` is after [start, end) is replaced: one inside the range falls to its start. */
const markerAfterReplace = (
  offset: number,
  start: number,
  end: number,
  length: number,
): number =>
  offset <= start ? offset : offset < end ? start : offset + length - (end - start);

/** Replaces [start, end); a point at `start` stays before the new text. */
export const replaceRegion = (
  { text, point }: TextBuffer,
  start: number,
  end: number,
  replacement: string,
): TextBuffer => ({
  text: text.slice(0, start) + replacement + text.slice(end),
  point:
    start === end && point === start
      ? point
      : markerAfterReplace(point, start, end, replacement.length),
});

export const deleteRegion = (
  buffer: TextBuffer,
  start: number,
  end: number,
): TextBuffer => replaceRegion(buffer, start, end, "");

/** Inserts at point and leaves point after the new text, as typing does. */
export const insert = ({ text, point }: TextBuffer, added: string): TextBuffer => ({
  text: text.slice(0, point) + added + text.slice(point),
  point: point + added.length,
});

/** Inserts at `offset` without moving a point that sits there. */
export const insertAt = (
  buffer: TextBuffer,
  offset: number,
  added: string,
): TextBuffer => replaceRegion(buffer, offset, offset, added);

/** Inserts at `offset` and pushes a point that sits there past the new text. */
export const insertBeforePoint = (
  { text, point }: TextBuffer,
  offset: number,
  added: string,
): TextBuffer => ({
  text: text.slice(0, offset) + added + text.slice(offset),
  point: point >= offset ? point + added.length : point,
});

/** The offset just past the last character before `offset` that is not in `skipped`. */
export const skipBackward = (
  text: string,
  offset: number,
  skipped: string,
): number => {
  const tail = new RegExp(`[${skipped}]*$`).exec(text.slice(0, offset));
  return offset - (tail?.[0].length ?? 0);
};

export const skipForward = (
  text: string,
  offset: number,
  skipped: string,
): number => {
  const pattern = new RegExp(`[${skipped}]*`, "y");
  pattern.lastIndex = offset;
  return offset + (pattern.exec(text)?.[0].length ?? 0);
};

/** Moves along the line to `column`, stopping at the end of a shorter line. */
export const moveToColumn = (buffer: TextBuffer, column: number): TextBuffer => {
  const start = lineStart(buffer.text, buffer.point);
  return moveTo(buffer, Math.min(start + column, lineEnd(buffer.text, start)));
};

const sharedPrefix = (a: string, b: string, low: number, high: number): number => {
  if (low >= high) return low;
  const middle = Math.ceil((low + high) / 2);
  return a.slice(low, middle) === b.slice(low, middle)
    ? sharedPrefix(a, b, middle, high)
    : sharedPrefix(a, b, low, middle - 1);
};

const sharedSuffix = (a: string, b: string, low: number, high: number): number => {
  if (low >= high) return low;
  const middle = Math.ceil((low + high) / 2);
  return a.slice(a.length - middle, a.length - low) ===
    b.slice(b.length - middle, b.length - low)
    ? sharedSuffix(a, b, middle, high)
    : sharedSuffix(a, b, low, middle - 1);
};

/** The one change that turns `before` into `after`, or none when they are equal. */
export const changesBetween = (before: string, after: string): TextChange[] => {
  if (before === after) return [];
  const shorter = Math.min(before.length, after.length);
  const head = sharedPrefix(before, after, 0, shorter);
  const tail = sharedSuffix(before, after, 0, shorter - head);
  return [
    {
      start: head,
      end: before.length - tail,
      text: after.slice(head, after.length - tail),
    },
  ];
};

/** What a command that replayed its edits on `after` did to `before`. */
export const resultOf = (
  before: string,
  after: TextBuffer,
  message?: string,
): EditResult => ({
  changes: changesBetween(before, after.text),
  cursor: after.point,
  ...(message === undefined ? {} : { message }),
});

/**
 * Runs `edit` on the part of `text` in [start, end) and returns the result in
 * terms of the whole text. Commands that only touch one list or subtree use
 * this so their cost does not grow with the document.
 */
export const editRegion = (
  text: string,
  start: number,
  end: number,
  point: number,
  edit: (region: TextBuffer) => TextBuffer,
): EditResult => {
  const before = text.slice(start, end);
  const after = edit({ text: before, point: point - start });
  return {
    changes: changesBetween(before, after.text).map((change) => ({
      start: change.start + start,
      end: change.end + start,
      text: change.text,
    })),
    cursor: after.point + start,
  };
};
