import { matchAll } from "../iterate";
import { Info, nextElements, previousElement } from "./data";
import { textOf } from "./options";
import { ExportNode, siblings } from "./tree";

export type QuoteKind =
  | "primary-opening"
  | "primary-closing"
  | "secondary-opening"
  | "secondary-closing"
  | "apostrophe";

export type QuoteTable = Record<QuoteKind, string>;

/** One quote character; `kind` is null for a quote that stays as written. */
interface Quote {
  text: ExportNode;
  kind: QuoteKind | null;
}

// The syntax classes of Org's syntax table, where ' is a word character and
// < and > are parentheses.
const WORD = String.raw`\p{L}\p{N}$%'`;
const PUNCTUATION = ".,;:?!#@^`";
const SYMBOL = String.raw`_\-+*/&|=\\~`;
const BEFORE_OPENING = /["\s([{<]/;
const AFTER_OPENING = new RegExp(`[${WORD}${PUNCTUATION}${SYMBOL}]`, "u");
const AFTER_CLOSING = new RegExp(`[\\s)\\]}>"${PUNCTUATION}]`);

type Neighbor = string | "blank" | "no-blank" | null;

const before = (text: ExportNode, at: number, info: Info): Neighbor => {
  if (at > 0) return text.value[at - 1];
  const previous = previousElement(text, info);
  if (previous === null) return null;
  if (previous.type === "plain-text") return previous.value.slice(-1);
  return previous.postBlank === 0 ? "no-blank" : "blank";
};

const after = (text: ExportNode, at: number, info: Info): Neighbor => {
  if (at + 1 < text.value.length) return text.value[at + 1];
  const next = nextElements(text, info)[0];
  if (next === undefined) return null;
  return next.type === "plain-text" ? next.value[0] : "no-blank";
};

const isChar = (neighbor: Neighbor): neighbor is string =>
  neighbor !== null && neighbor.length === 1;

/** What a single quote inside double quotes is, going by what surrounds it. */
const secondaryKind = (previous: Neighbor, next: Neighbor): QuoteKind => {
  const opens =
    (isChar(previous)
      ? BEFORE_OPENING.test(previous)
      : previous === "blank" || previous === null) &&
    (isChar(next) ? AFTER_OPENING.test(next) : next === "no-blank");
  const closes =
    (isChar(previous) ? AFTER_OPENING.test(previous) : previous === "no-blank") &&
    (isChar(next) ? AFTER_CLOSING.test(next) : next === "blank" || next === null);
  if (opens) return "secondary-opening";
  return closes ? "secondary-closing" : "apostrophe";
};

interface Scan {
  quotes: Quote[];
  inPrimary: boolean;
}

const scan = (texts: ExportNode[], info: Info): Quote[] =>
  texts.reduce<Scan>(
    (state, text) =>
      matchAll(/['"]/g, text.value).reduce<Scan>(({ quotes, inPrimary }, match) => {
        if (match[0] === '"') {
          const kind = inPrimary ? "primary-closing" : "primary-opening";
          return { quotes: [...quotes, { text, kind }], inPrimary: !inPrimary };
        }
        const kind = inPrimary
          ? secondaryKind(before(text, match.index, info), after(text, match.index, info))
          : "apostrophe";
        return { quotes: [...quotes, { text, kind }], inPrimary };
      }, state),
    { quotes: [], inPrimary: false },
  ).quotes;

interface Balance {
  primary: Quote[];
  secondary: Quote[];
}

/**
 * Turns the quotes that have no partner into apostrophes, and leaves a
 * double quote that is never closed, with every single quote after it, as
 * written.
 */
const balance = (quotes: Quote[]): Quote[] => {
  const open = quotes.reduce<Balance>(
    ({ primary, secondary }, quote) => {
      if (quote.kind === "primary-opening") return { primary: [quote, ...primary], secondary };
      if (quote.kind === "secondary-opening") return { primary, secondary: [quote, ...secondary] };
      if (quote.kind === "secondary-closing") {
        if (secondary.length === 0) quote.kind = "apostrophe";
        return { primary, secondary: secondary.slice(1) };
      }
      if (quote.kind === "primary-closing") {
        secondary.forEach((unclosed) => {
          unclosed.kind = "apostrophe";
        });
        return { primary: primary.slice(1), secondary: [] };
      }
      return { primary, secondary };
    },
    { primary: [], secondary: [] },
  );
  const unclosed = open.primary[0];
  if (unclosed === undefined) return quotes;
  unclosed.kind = null;
  quotes
    .slice(quotes.indexOf(unclosed))
    .filter(({ kind }) => kind === "secondary-opening" || kind === "secondary-closing")
    .forEach((quote) => {
      quote.kind = "apostrophe";
    });
  return quotes;
};

const cache = new WeakMap<ExportNode[], Quote[]>();

/** `org-export--smart-quote-status`: the quotes of `text`, read with its siblings. */
const quotesOf = (text: ExportNode, info: Info): Quote[] => {
  const around = siblings(text);
  const known = cache.get(around);
  const all =
    known ?? balance(scan(around.filter((node) => node.type === "plain-text"), info));
  if (known === undefined) cache.set(around, all);
  return all.filter((quote) => quote.text === text);
};

/**
 * `org-export-activate-smart-quotes`: `output`, the text of `node` after the
 * back-end protected it, with its quotes as `tables` writes them in the
 * language of the document. A language without a table keeps them.
 */
export const activateSmartQuotes = (
  output: string,
  node: ExportNode,
  info: Info,
  tables: Record<string, QuoteTable>,
): string => {
  const table = tables[textOf(info.options.language)];
  if (table === undefined || node.parent === null) return output;
  const kinds = quotesOf(node, info).map(({ kind }) => kind);
  const state = { index: 0 };
  return output.replace(/['"]/g, (quote) => {
    const kind = kinds[state.index++];
    return kind ? table[kind] : quote;
  });
};
