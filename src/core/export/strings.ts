/** `org-trim`. */
export const trim = (text: string): string => text.replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, "");

/** The opposite of `org-string-nw-p`: true for nothing but blanks. */
export const isBlank = (text: string | null): boolean => text === null || trim(text) === "";

/** `org-remove-blank-lines`. */
export const removeBlankLines = (text: string): string =>
  text.replace(/\n(?:[ \t\r\f]*\n)+/g, "\n");

/**
 * `(replace-regexp-in-string "^" PREFIX TEXT)`: `prefix` before every line,
 * empty ones included. Emacs steps a character past each line start, so the
 * end of the text counts as a line only after a line that is not empty.
 */
export const prefixLines = (text: string, prefix: string): string =>
  text.replace(/(^|\n)(?=[^])/g, (_match, start: string) => start + prefix) +
  (/[^\n]\n$/.test(text) ? prefix : "");

/** `org-make-tag-string`. */
export const tagString = (tags: string[]): string =>
  tags.length === 0 ? "" : `:${tags.join(":")}:`;

/** A number or the numbers of a section, joined by dots. */
export const numberText = (number: number | number[] | null): string | null => {
  if (number === null) return null;
  return Array.isArray(number) ? number.join(".") : String(number);
};
