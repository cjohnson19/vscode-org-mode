import { Headline, OrgData } from "../element-types";
import { headlinesAt, propertiesOf } from "../entry";
import { FileSettings } from "../file-settings";
import { Source } from "../source";

/** A header argument value as `org-babel-read` leaves it without evaluating Lisp. */
export type HeaderValue = string | number | null;

/** One header argument; `key` keeps its colon, as in `:results`. */
export interface Param {
  key: string;
  value: HeaderValue;
}

/** `org-babel-default-header-args`. */
export const DEFAULT_HEADER_ARGS: Param[] = [
  { key: ":session", value: "none" },
  { key: ":results", value: "replace" },
  { key: ":exports", value: "code" },
  { key: ":cache", value: "no" },
  { key: ":noweb", value: "no" },
  { key: ":hlines", value: "no" },
  { key: ":tangle", value: "no" },
];

/** The value groups of `:results` in which a later word replaces an earlier one. */
const RESULTS_GROUPS = [
  ["file", "list", "vector", "table", "scalar", "verbatim"],
  ["raw", "html", "latex", "org", "code", "pp", "drawer", "link", "graphics"],
  ["replace", "silent", "none", "discard", "append", "prepend"],
  ["output", "value"],
];
const EXPORTS_GROUPS = [["code", "results", "both", "none"]];

const OPENERS = ["(", "["];

/** Where the bracket opened at `from` closes, as `org-babel-balanced-split` scans for it. */
const balancedEnd = (text: string, from: number): number | null => {
  const scan = (at: number, open: string[]): number | null => {
    if (open.length === 0) return at;
    const next = text.slice(at).search(/[\]()]/);
    if (next === -1) return null;
    const char = text[at + next];
    const top = open[open.length - 1];
    const rest =
      char === "("
        ? [...open, char]
        : (char === "]" && top === "[") || (char === ")" && top === "(")
          ? open.slice(0, -1)
          : open;
    return scan(at + next + 1, rest);
  };
  return scan(from + 1, [text[from]]);
};

/** Where the string opened at `from` closes: after the first quote that follows a non-backslash. */
const quotedEnd = (text: string, from: number): number | null => {
  const match = /[^\\]"/.exec(text.slice(from));
  return match === null ? null : from + match.index + 2;
};

/**
 * `org-babel-balanced-split`: splits before each `:` that follows a blank
 * ("arguments") or on each space ("words"), leaving alone what brackets or
 * double quotes hold together.
 */
export const balancedSplit = (
  text: string,
  on: "arguments" | "words",
): string[] => {
  const splitsAt = (at: number): boolean =>
    on === "words"
      ? text[at] === " "
      : text[at] === ":" && at > 0 && (text[at - 1] === " " || text[at - 1] === "\t");
  const step = (
    at: number,
    partial: string,
    parts: string[],
  ): string[] => {
    if (at >= text.length) return partial ? [...parts, partial] : parts;
    if (splitsAt(at)) {
      const kept = on === "arguments" ? partial.slice(0, -1) : partial;
      return step(at + 1, "", kept ? [...parts, kept] : parts);
    }
    const char = text[at];
    const end = OPENERS.includes(char)
      ? balancedEnd(text, at)
      : char === '"' && text[at - 1] !== "\\"
        ? quotedEnd(text, at)
        : null;
    return end === null
      ? step(at + 1, partial + char, parts)
      : step(end, partial + text.slice(at, end), parts);
  };
  return step(0, "", []);
};

const NUMBER =
  /^[+-]?(?:\d+\.?|\d*\.\d+(?:e[+-]?\d+)?|\d+(?:\.\d*)?e[+-]?\d+)$/i;

/** `org-babel--string-to-number`. */
export const readNumber = (text: string): number | null =>
  !/\s/.test(text.trim()) && /^[0-9e.+ -]+$/.test(text) && NUMBER.test(text.trim())
    ? Number(text.trim())
    : null;

/** The text of a Lisp string literal that makes up all of `text`, or null. */
const readStringLiteral = (text: string): string | null => {
  const match = /^[\s]*"((?:[^"\\]|\\[\s\S])*)"[\s]*$/.exec(text);
  return match === null
    ? null
    : match[1].replace(/\\([\s\S])/g, (_, char: string) =>
        char === "n" ? "\n" : char === "t" ? "\t" : char,
      );
};

/**
 * `org-babel-read` with Lisp evaluation inhibited: numbers become numbers, a
 * lone double-quoted string loses its quotes, everything else stays as written.
 */
export const babelRead = (cell: string): string | number => {
  if (cell.trim() === "") return cell;
  return readNumber(cell) ?? readStringLiteral(cell) ?? cell;
};

const chomp = (text: string): string => text.replace(/[ \f\t\n\r\v]+$/, "");

/** `a=` `2` and `a` `=2` are one assignment each, as `org-babel-join-splits-near-ch` joins them. */
const joinAroundEquals = (words: string[]): string[] =>
  words.reduce<string[]>((joined, word) => {
    const head = joined[joined.length - 1];
    return head !== undefined && (head.endsWith("=") || word.startsWith("="))
      ? [...joined.slice(0, -1), head + word]
      : [...joined, word];
  }, []);

/** One `:var` entry per assignment behind a single `:var`. */
const splitVars = (params: Param[]): Param[] =>
  params.flatMap((param) => {
    if (param.key !== ":var") return [param];
    const words = joinAroundEquals(
      balancedSplit(param.value === null ? "" : String(param.value), "words"),
    );
    return words.length === 0
      ? [{ key: ":var", value: null }]
      : words.map((word) => ({ key: ":var", value: word.trim() }));
  });

/** `org-babel-parse-header-arguments` without evaluating Lisp values. */
export const parseHeaderArguments = (text: string | null): Param[] => {
  if (text === null || text.trim() === "") return [];
  const [first, ...rest] = balancedSplit(text, "arguments");
  const pieces = [first, ...rest.map((piece) => `:${piece}`)];
  return splitVars(
    pieces.map((piece) => {
      const match = /^([^ \f\t\n\r\v]+)[ \f\t\n\r\v]+([^ \f\t\n\r\v]+.*)/.exec(piece);
      return match
        ? { key: match[1], value: babelRead(chomp(match[2])) }
        : { key: chomp(piece), value: null };
    }),
  );
};

/**
 * Adds `added` to `words` the way Org does: every word is pushed onto the
 * front after the words it excludes are dropped, which also reverses the
 * words that were already there.
 */
const mergeWords = (
  groups: string[][],
  words: string[],
  added: string[],
): string[] =>
  [...words, ...added]
    .reduce<string[]>((kept, word) => {
      const rivals = groups.filter((group) => group.includes(word));
      return [
        word,
        ...kept.filter((old) => !rivals.some((group) => group.includes(old))),
      ];
    }, [])
    .filter((word, index, all) => all.indexOf(word) === index);

const varName = (value: HeaderValue): string | null =>
  /^([^= \f\t\n\r\v]+)[ \t]*=/.exec(String(value ?? ""))?.[1] ?? null;

interface Merged {
  vars: Param[];
  results: string[];
  exports: string[];
  /** Latest first, as Org conses them. */
  rest: Param[];
}

/**
 * `org-babel-merge-params`: later lists win, except that `:var` entries are
 * kept per variable and `:results` and `:exports` words pile up, a word
 * replacing only those it excludes. The order of the result is Org's.
 */
export const mergeParams = (...lists: Param[][]): Param[] => {
  const merged = lists
    .reduce<Param[]>((all, list) => all.concat(list), [])
    .reduce<Merged>(
      (acc, param) => {
        const text = param.value === null ? "" : String(param.value);
        const words = text.split(/\s+/).filter(Boolean);
        if (param.key === ":var") {
          const name = varName(param.value);
          if (name === null) return acc;
          return {
            ...acc,
            vars: [
              ...acc.vars.filter((old) => varName(old.value) !== name),
              param,
            ],
          };
        }
        if (param.key === ":results") {
          return { ...acc, results: mergeWords(RESULTS_GROUPS, acc.results, words) };
        }
        if (param.key === ":exports") {
          return { ...acc, exports: mergeWords(EXPORTS_GROUPS, acc.exports, words) };
        }
        return {
          ...acc,
          rest: [param, ...acc.rest.filter((old) => old.key !== param.key)],
        };
      },
      { vars: [], results: [], exports: [], rest: [] },
    );
  return [
    { key: ":results", value: merged.results.join(" ") },
    { key: ":exports", value: merged.exports.join(" ") },
    ...merged.vars,
    ...merged.rest,
  ];
};

/** The value of `:name` among `params`, null when absent or given without a value. */
export const param = (params: Param[], name: string): HeaderValue =>
  params.find(({ key }) => key === `:${name}`)?.value ?? null;

export const hasParam = (params: Param[], name: string): boolean =>
  params.some(({ key }) => key === `:${name}`);

export const paramText = (params: Param[], name: string): string | null => {
  const value = param(params, name);
  return value === null ? null : String(value);
};

/** The words of `:results`, which is what Org calls the result params. */
export const resultParams = (params: Param[]): string[] =>
  (paramText(params, "results") ?? "").split(/\s+/).filter(Boolean);

export const resultType = (params: Param[]): "output" | "value" =>
  resultParams(params).includes("output") ? "output" : "value";

export const varAssignments = (params: Param[]): string[] =>
  params
    .filter(({ key, value }) => key === ":var" && value !== null)
    .map(({ value }) => String(value));

const sameKey = (a: string, b: string): boolean =>
  a.toUpperCase() === b.toUpperCase();

const notNil = (value: string | undefined): string | undefined =>
  value === undefined || value === "nil" ? undefined : value;

/**
 * `org-entry-get` with inheritance: the nearest entry that sets `key` gives
 * the base value, `key+` lines on the way up to it append, and when no entry
 * sets it the file's own drawer and `#+PROPERTY:` lines supply the base.
 */
export const inheritedProperty = (
  src: Source,
  tree: OrgData,
  settings: FileSettings,
  offset: number,
  key: string,
): string | null => {
  const owners: (Headline | OrgData)[] = [
    ...headlinesAt(src, tree, offset).reverse(),
    tree,
  ];
  const climb = (index: number, value: string[]): string[] => {
    if (index >= owners.length) {
      const global = Object.keys(settings.properties).find((name) =>
        sameKey(name, key),
      );
      return global === undefined
        ? value
        : [settings.properties[global], ...value];
    }
    const properties = propertiesOf(owners[index]);
    const base = notNil(
      properties.find((property) => sameKey(property.key, key))?.value,
    );
    const extras = properties
      .filter((property) => sameKey(property.key, `${key}+`))
      .map((property) => property.value);
    const local = [...(base === undefined ? [] : [base]), ...extras];
    const joined = local.length > 0 ? [local.join(" "), ...value] : value;
    return base === undefined ? climb(index + 1, joined) : joined;
  };
  const found = climb(0, []);
  return found.length === 0 ? null : found.join(" ");
};

/** `org-babel-params-from-properties`: `header-args`, then `header-args:LANG`. */
export const paramsFromProperties = (
  src: Source,
  tree: OrgData,
  settings: FileSettings,
  offset: number,
  language: string | null,
): Param[][] => [
  parseHeaderArguments(
    inheritedProperty(src, tree, settings, offset, "header-args"),
  ),
  ...(language === null
    ? []
    : [
        parseHeaderArguments(
          inheritedProperty(
            src,
            tree,
            settings,
            offset,
            `header-args:${language}`,
          ),
        ),
      ]),
];
