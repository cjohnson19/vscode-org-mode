import { Unsupported } from "./calc/errors";
import { CommandContext } from "./edit";
import { Headline } from "./element-types";
import { propertyValue } from "./entry";
import { findIndexFrom, iterate } from "./iterate";
import { lineAt } from "./source";
import { FormulaSettings, substituteNames } from "./table-formula";
import { RANGE, TableError, analyze, rangeAt, withFirstAndLast } from "./table-sheet";
import { flattenElements } from "./traverse";

// What Org's syntax table counts as part of a word.
const WORD = "\\p{L}\\p{N}$%'";
const LETTERED = new RegExp(
  `(?<![${WORD}])([a-zA-Z]+)([0-9]+(?![${WORD}])|&)|(;[^\\r\\n:]+|(?<![${WORD}])remote\\([^,)]*\\))`,
  "gu",
);

const columnOfLetters = (letters: string): number =>
  Array.from(letters.toUpperCase()).reduce(
    (column, letter) => column * 26 + letter.charCodeAt(0) - 64,
    0,
  );

/**
 * `org-table-convert-refs-to-rc`: `B3` as `@3$2` and `B&` as `$2`, leaving
 * alone the format after a semicolon, a number like 3.e5 and a function name.
 */
export const withRowsAndColumns = (formula: string): string =>
  iterate({ text: formula, from: 0 }, ({ text, from }) => {
    LETTERED.lastIndex = from;
    const match = LETTERED.exec(text);
    if (match === null) return undefined;
    const { index } = match;
    const end = index + match[0].length;
    const afterPoint =
      index > 0 && text[index - 1] === "." && text[Math.max(index - 2, 0)] !== ".";
    if (match[3] !== undefined || afterPoint || match[1].length > 2) return { text, from: end };
    const column = columnOfLetters(match[1]);
    const reference = match[2] === "&" ? `$${column}` : `@${Number(match[2])}$${column}`;
    return { text: text.slice(0, index) + reference + text.slice(end), from: index };
  }).text;

const TABLE_LINE = /^[ \t]*\|/;
const HEADING = /^\*+ /;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The first line of the table `remote(NAME, ...)` names: the first table
 * after the `#+NAME:` line, or else in the entry with that ID. Only this
 * file is searched.
 */
const remoteTableLine = (ctx: CommandContext, name: string): number => {
  const { src, tree } = ctx;
  const keyword = new RegExp(`^[ \\t]*#\\+(tbl)?name:[ \\t]*${escaped(name)}[ \\t]*$`, "i");
  const named = src.lines.findIndex((line) => keyword.test(line));
  const entry = flattenElements(tree).find(
    (element): element is Headline =>
      element.type === "headline" &&
      propertyValue(element, "ID")?.toLowerCase() === name.toLowerCase(),
  );
  if (named === -1 && entry === undefined) {
    throw new TableError(`Can’t find remote table "${name}"`);
  }
  const from = named !== -1 ? named : lineAt(src, (entry as Headline).begin);
  const found = findIndexFrom(
    src.lines,
    from + 1,
    src.lines.length,
    (line) => HEADING.test(line) || TABLE_LINE.test(line),
  );
  if (found === -1 || HEADING.test(src.lines[found])) {
    throw new TableError(`Cannot find a table at NAME or ID ${name}`);
  }
  return found;
};

/**
 * `org-table-get-remote-range`: the field, or the fields, that a reference
 * names in another table of the file. `lines` is the text as it stands, and
 * `own` a line of the table being computed, which a formula cannot name.
 */
export const remoteRange =
  (ctx: CommandContext, lines: string[], own: number, settings: () => FormulaSettings) =>
  (name: string, reference: string): string | string[] => {
    const first = remoteTableLine(ctx, name);
    const after = findIndexFrom(lines, first, lines.length, (line) => !TABLE_LINE.test(line));
    const end = after === -1 ? lines.length : after;
    // Org would read the fields it is in the middle of writing.
    if (own >= first && own < end) {
      throw new Unsupported("a remote reference to the table it is in");
    }
    const sheet = analyze(lines.slice(first, end));
    const form = substituteNames(
      withFirstAndLast(sheet, withRowsAndColumns(reference)),
      sheet,
      settings(),
    );
    const range = RANGE.exec(form);
    return range !== null && range[0].length > 1
      ? rangeAt(sheet, range[0], { line: 0, column: 1 })
      : form;
  };
