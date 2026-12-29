import { unfold } from "../iterate";
import { readNumber } from "./header-args";

/** Org's `hline` symbol: a horizontal rule among the rows of a table. */
export const HLINE = Object.freeze({ hline: true as const });
export type Hline = typeof HLINE;

/** A number as Emacs would print it, which keeps `2.0` apart from `2`. */
export interface LispNumber {
  readonly number: string;
}

/** A Lisp symbol other than `nil` and `hline`, which a script's output can read as. */
export interface LispSymbol {
  readonly symbol: string;
}

/**
 * A value Babel passes around, as Emacs Lisp would hold it: a string, a
 * number, a symbol, nil, or a list of values. A list of lists is a table.
 */
export type BabelValue =
  | string
  | LispNumber
  | LispSymbol
  | null
  | Hline
  | BabelValue[];

export const isHline = (value: BabelValue): value is Hline => value === HLINE;

export const isList = (value: BabelValue): value is BabelValue[] =>
  Array.isArray(value);

export const isNumber = (value: BabelValue): value is LispNumber =>
  typeof value === "object" && value !== null && "number" in value;

export const isSymbol = (value: BabelValue): value is LispSymbol =>
  typeof value === "object" && value !== null && "symbol" in value;

const printedFloat = (value: number): string => {
  const text = Number.isInteger(value) ? value.toFixed(1) : String(value);
  return text.replace(/e([+-])(\d)$/, "e$10$2");
};

/** The number `text` reads as in Emacs Lisp, or null when it is not one. */
export const lispNumber = (text: string): LispNumber | null => {
  const value = readNumber(text);
  if (value === null) return null;
  const integer = /^[+-]?\d+\.?$/.test(text.trim());
  return { number: integer ? String(value) : printedFloat(value) };
};

/** `(format "%s" value)` for a table cell or list item. */
export const displayText = (value: BabelValue): string => {
  if (value === null) return "nil";
  if (isHline(value)) return "hline";
  if (isNumber(value)) return value.number;
  if (isSymbol(value)) return value.symbol;
  if (typeof value === "string") return value;
  return value.length === 0 ? "nil" : `(${value.map(displayText).join(" ")})`;
};

/** `(format "%S" value)`: strings quoted and escaped as Lisp prints them. */
export const lispText = (value: BabelValue): string => {
  if (typeof value === "string") {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  if (isList(value) && value.length > 0) return `(${value.map(lispText).join(" ")})`;
  return displayText(value);
};

const loneString = (cell: string): string | undefined => {
  const match = /^\s*"((?:[^"\\]|\\[\s\S])*)"\s*$/.exec(cell);
  return match ? match[1].replace(/\\([\s\S])/g, "$1") : undefined;
};

/**
 * `org-babel-read` without Lisp evaluation: a number when the cell reads as
 * one, the string inside when it is one double-quoted string, else itself.
 */
export const readCell = (cell: string): string | LispNumber =>
  cell.trim() === "" ? cell : (lispNumber(cell) ?? loneString(cell) ?? cell);

/** `org-babel-string-read`: a cell's value, with quotes around all of it stripped first. */
export const stringRead = (cell: string): string | LispNumber =>
  readCell(/^\s*"(.+)"\s*$/.exec(cell)?.[1] ?? cell);

interface Token {
  kind: "open" | "close" | "string" | "atom";
  text: string;
}

const LISP_TOKEN = /[\s'`,]*(?:([([])|([)\]])|"((?:[^"\\]|\\[\s\S])*)"|([^\s()[\]"'`,]+))/y;

/** The tokens `text` starts with, and the text left where it stops being Lisp data. */
const tokens = (text: string): { found: Token[]; rest: string } => {
  const scanner = new RegExp(LISP_TOKEN.source, "y");
  const found = unfold<number, { token: Token; end: number }>(0, (at) => {
    scanner.lastIndex = at;
    const match = scanner.exec(text);
    if (match === null) return undefined;
    const token: Token =
      match[1] !== undefined
        ? { kind: "open", text: match[1] }
        : match[2] !== undefined
          ? { kind: "close", text: match[2] }
          : match[3] !== undefined
            ? { kind: "string", text: match[3].replace(/\\([\s\S])/g, "$1") }
            : { kind: "atom", text: match[4] };
    return [{ token, end: scanner.lastIndex }, scanner.lastIndex];
  });
  const end = found.length === 0 ? 0 : found[found.length - 1].end;
  return { found: found.map(({ token }) => token), rest: text.slice(end) };
};

const atom = (text: string, symbols: Record<string, BabelValue>): BabelValue => {
  if (text === "nil") return null;
  if (text === "hline") return HLINE;
  if (Object.prototype.hasOwnProperty.call(symbols, text)) return symbols[text];
  return lispNumber(text) ?? { symbol: text };
};

interface Reading {
  /** The lists still open, innermost last. */
  open: BabelValue[][];
  /** The forms finished at top level. */
  forms: BabelValue[];
  failed: boolean;
}

/**
 * Reads the printed form of a quoted Lisp list of numbers, strings, symbols
 * and nested lists, which is as far as the port goes in reading Lisp.
 * `symbols` says what to read some symbols as. Like `read`, `firstForm`
 * takes the first form and ignores what follows; otherwise the text must be
 * one form. Undefined when it does not read.
 */
export const readLispData = (
  text: string,
  symbols: Record<string, BabelValue> = {},
  firstForm = false,
): BabelValue | undefined => {
  const { found, rest } = tokens(text);
  const finished = ({ open, forms }: Reading, value: BabelValue): Reading =>
    open.length === 0
      ? { open, forms: [...forms, value], failed: false }
      : {
          open: [...open.slice(0, -1), [...open[open.length - 1], value]],
          forms,
          failed: false,
        };
  const read = found.reduce<Reading>(
    (state, token) => {
      if (state.failed || (state.open.length === 0 && state.forms.length > 0)) {
        return { ...state, failed: state.failed || !firstForm };
      }
      if (token.kind === "open") return { ...state, open: [...state.open, []] };
      if (token.kind === "string") return finished(state, token.text);
      if (token.kind === "atom") return finished(state, atom(token.text, symbols));
      if (state.open.length === 0) return { ...state, failed: true };
      const list = state.open[state.open.length - 1];
      return finished(
        { ...state, open: state.open.slice(0, -1) },
        list.length === 0 ? null : list,
      );
    },
    { open: [], forms: [], failed: false },
  );
  if (read.failed || read.forms.length === 0) return undefined;
  return firstForm || (read.open.length === 0 && /^[\s'`,]*$/.test(rest))
    ? read.forms[0]
    : undefined;
};
