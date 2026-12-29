import { entity } from "./entities";
import { iterate, unfold } from "./iterate";
import {
  LinkFormat,
  OBJECT_RESTRICTIONS,
  ObjectContainer,
  ObjectNode,
  ObjectType,
  OrgObject,
  PlainText,
  TimestampObject,
} from "./object-types";
import { BRACKET_LINK, WORD, WORD_CHAR, escapeRegExp } from "./patterns";
import { timestampAt } from "./timestamp";

export interface ObjectOptions {
  /** Added to every position, for text cut out of a larger document. */
  offset?: number;
  /** The document's `<<<radio targets>>>`; their text is a link wherever it occurs. */
  radioTargets?: string[];
  /** `#+LINK:` abbreviations. */
  linkAbbreviations?: Record<string, string>;
}

interface Env {
  radio: RegExp | null;
  abbreviations: Record<string, string>;
}

type Parser = (text: string, pos: number, env: Env) => OrgObject | null;

/** org-link-types of a plain Emacs, longest first so the alternation is greedy. */
export const LINK_TYPES = [
  "file+emacs",
  "file+sys",
  "docview",
  "bibtex",
  "mailto",
  "elisp",
  "https",
  "rmail",
  "shell",
  "bbdb",
  "file",
  "gnus",
  "help",
  "http",
  "info",
  "news",
  "doi",
  "eww",
  "ftp",
  "irc",
  "mhe",
  "w3m",
  "id",
];

const TYPES = LINK_TYPES.map(escapeRegExp).join("|");
const WORD_START = `(?<!${WORD_CHAR})`;

/** org-element--object-regexp: every place an object may start. */
const OBJECT_START = new RegExp(
  [
    String.raw`[_^][-{(*+.,\p{L}\p{N}]`,
    String.raw`[*+/=_~]\S`,
    `${WORD_START}(?:${TYPES}):`,
    String.raw`\[(?:cite[:/]|fn:|(?:[0-9]|(?:%|/[0-9]*)\])|\[)`,
    "@@",
    String.raw`\{\{\{`,
    `<(?:%%|<|[0-9]|(?:${TYPES}))`,
    String.raw`\$`,
    String.raw`\\(?:[a-zA-Z[(]|\\[ \t]*$|_ +)`,
    "(?:call|src)_",
  ].join("|"),
  "gimu",
);

const sticky = (source: string, flags = ""): RegExp =>
  new RegExp(source, `y${flags}`);

const matchAt = (
  pattern: RegExp,
  text: string,
  pos: number,
): RegExpExecArray | null => {
  pattern.lastIndex = pos;
  return pattern.exec(text);
};

const BLANK = sticky("[ \\t]*");

const blankAfter = (text: string, pos: number): number =>
  matchAt(BLANK, text, pos)?.[0].length ?? 0;

const atLineStart = (text: string, pos: number): boolean =>
  pos === 0 || text[pos - 1] === "\n";

const IS_WORD_CHAR = new RegExp(`^(?:${WORD_CHAR})$`, "u");

const atWordStart = (text: string, pos: number): boolean =>
  pos === 0 || !IS_WORD_CHAR.test(text[pos - 1]);

const base = (begin: number, afterObject: number, text: string) => {
  const postBlank = blankAfter(text, afterObject);
  return {
    begin,
    end: afterObject + postBlank,
    postBlank,
    contentsBegin: null,
    contentsEnd: null,
    children: [],
  };
};

/** The offset after the bracket that closes the one at `pos`, nesting counted. */
const closingBracket = (
  text: string,
  pos: number,
  open: string,
  close: string,
  maxDepth = Infinity,
): number | null => {
  const scan = iterate({ at: pos, depth: 0, done: false }, (state) => {
    if (state.done || state.at >= text.length) return undefined;
    const char = text[state.at];
    const depth =
      state.depth + (char === open ? 1 : char === close ? -1 : 0);
    if (depth > maxDepth) return undefined;
    return { at: state.at + 1, depth, done: depth === 0 };
  });
  return scan.done ? scan.at : null;
};

// Emacs counts the zero width space, Org's escape for markup inside a word,
// as white space; JavaScript's \s does not.
const SPACE = String.raw`\s\u200B`;
const EMPHASIS_BEFORE = new RegExp(`[${SPACE}\\-('"{]`);
const EMPHASIS_BORDER = new RegExp(`[${SPACE}]`);

const emphasis =
  (
    mark: string,
    type: "bold" | "italic" | "underline" | "strike-through" | "code" | "verbatim",
  ): Parser =>
  (text, pos) => {
    const opens =
      atLineStart(text, pos) ||
      EMPHASIS_BEFORE.test(text[pos - 1]) ||
      (atLineStart(text, pos - 1) && text[pos - 1] === mark);
    if (!opens || pos + 1 >= text.length || EMPHASIS_BORDER.test(text[pos + 1])) {
      return null;
    }
    const closing = new RegExp(
      String.raw`[^${SPACE}]${escapeRegExp(mark)}(?=[${SPACE}\-.,;:!?'")}\\\[]|$)`,
      "gm",
    );
    closing.lastIndex = pos + 1;
    const match = closing.exec(text);
    if (match === null) return null;
    const after = match.index + 2;
    const object = base(pos, after, text);
    return type === "code" || type === "verbatim"
      ? { ...object, type, value: text.slice(pos + 1, after - 1) }
      : { ...object, type, contentsBegin: pos + 1, contentsEnd: after - 1 };
  };

const SCRIPT_WORD = sticky(String.raw`\*|[+-]?[\p{L}\p{N}.,\\]*[\p{L}\p{N}]`, "u");

/** org-match-substring-regexp, matched from the character before the mark. */
const script =
  (type: "subscript" | "superscript"): Parser =>
  (text, pos) => {
    if (type === "subscript" && atLineStart(text, pos)) return null;
    const start = atLineStart(text, pos) ? pos : pos - 1;
    if (!/\S/.test(text[start] ?? " ") || !/[_^]/.test(text[start + 1] ?? "")) {
      return null;
    }
    const body = start + 2;
    const braced = text[body] === "{";
    const after = braced
      ? closingBracket(text, body, "{", "}", 3)
      : text[body] === "("
        ? closingBracket(text, body, "(", ")", 3)
        : ((found) => (found ? body + found[0].length : null))(
            matchAt(SCRIPT_WORD, text, body),
          );
    if (after === null) return null;
    return {
      ...base(start + 1, after, text),
      type,
      useBrackets: braced,
      contentsBegin: braced ? body + 1 : body,
      contentsEnd: braced ? after - 1 : after,
    };
  };

const ENTITY = sticky(
  String.raw`\\(?:(_ +)|(there4|sup[123]|frac[13][24]|[a-zA-Z]+)($|\{\}|\P{L}))`,
  "mu",
);

const entityObject: Parser = (text, pos) => {
  const match = matchAt(ENTITY, text, pos);
  const name = match?.[1] ?? match?.[2];
  if (!match || name === undefined || entity(name) === undefined) return null;
  const useBrackets = match[3] === "{}";
  return {
    ...base(pos, pos + 1 + name.length + (useBrackets ? 2 : 0), text),
    type: "entity",
    name,
    useBrackets,
  };
};

const LATEX_MACRO = sticky(
  String.raw`\\[a-zA-Z]+\*?(?:\[[^\][\n{}]*\]|\{[^{}\n]*\})*`,
);
/** What Org's syntax table calls punctuation, white space, a paren or a quote. */
const AFTER_MATH = /^[\s!#,.:;?@^`"'()<>[\]{}]|^[\u0080-\u{10FFFF}](?<=[\p{P}\p{Z}])/u;

const afterText = (text: string, needle: string, from: number): number | null => {
  const found = text.indexOf(needle, from);
  return found === -1 ? null : found + needle.length;
};

const latexEnd = (text: string, pos: number): number | null => {
  if (text[pos] !== "$") {
    if (text[pos + 1] === "(") return afterText(text, "\\)", pos);
    if (text[pos + 1] === "[") return afterText(text, "\\]", pos);
    const macro = matchAt(LATEX_MACRO, text, pos);
    return macro ? pos + macro[0].length : null;
  }
  if (text[pos + 1] === "$") return afterText(text, "$$", pos + 2);
  if (text[pos - 1] === "$" || /[ \t\n,.;]/.test(text[pos + 1] ?? "\n")) {
    return null;
  }
  const after = afterText(text, "$", pos + 1);
  if (after === null || /[ \t\n,.]/.test(text[after - 2])) return null;
  return after === text.length || AFTER_MATH.test(text[after]) ? after : null;
};

const latexFragment: Parser = (text, pos) => {
  const after = latexEnd(text, pos);
  return after === null
    ? null
    : { ...base(pos, after, text), type: "latex-fragment", value: text.slice(pos, after) };
};

const LINE_BREAK = sticky(String.raw`\\\\[ \t]*$`, "m");

const lineBreak: Parser = (text, pos) => {
  if (text[pos - 1] === "\\" || matchAt(LINE_BREAK, text, pos) === null) {
    return null;
  }
  const newline = text.indexOf("\n", pos);
  return {
    begin: pos,
    end: newline === -1 ? text.length : newline + 1,
    postBlank: 0,
    contentsBegin: null,
    contentsEnd: null,
    children: [],
    type: "line-break",
  };
};

const EXPORT_SNIPPET = sticky("@@([-A-Za-z0-9]+):");

const exportSnippet: Parser = (text, pos) => {
  const match = matchAt(EXPORT_SNIPPET, text, pos);
  if (match === null) return null;
  const valueBegin = pos + match[0].length;
  const valueEnd = text.indexOf("@@", valueBegin);
  return valueEnd === -1
    ? null
    : {
        ...base(pos, valueEnd + 2, text),
        type: "export-snippet",
        backEnd: match[1],
        value: text.slice(valueBegin, valueEnd),
      };
};

const MACRO = sticky(
  String.raw`\{\{\{([a-zA-Z][-a-zA-Z0-9_]*)(?:\(([\s\S]*?)\))?\}\}\}`,
);

/** org-macro-extract-arguments: commas split, `\,` is a literal comma. */
export const macroArguments = (text: string): string[] =>
  text
    .replace(/(\\*),/g, (_, slashes: string) =>
      "\\".repeat(Math.floor(slashes.length / 2)) +
      (slashes.length % 2 === 0 ? "\u0000" : ","),
    )
    .split("\u0000");

const macro: Parser = (text, pos) => {
  const match = matchAt(MACRO, text, pos);
  return match === null
    ? null
    : {
        ...base(pos, pos + match[0].length, text),
        type: "macro",
        key: match[1].toLowerCase(),
        value: match[0],
        args:
          match[2] === undefined
            ? []
            : macroArguments(match[2].trim().replace(/[ \t\r\n]+/g, " ")),
      };
};

const TARGET_BODY = String.raw`([^<>\n \t]|[^<>\n \t][^<>\n]*[^<>\n \t])`;
const RADIO_TARGET = sticky(`<<<${TARGET_BODY}>>>`);
const TARGET = sticky(`<<${TARGET_BODY}>>`);

const radioTarget: Parser = (text, pos) => {
  const match = matchAt(RADIO_TARGET, text, pos);
  return match === null
    ? null
    : {
        ...base(pos, pos + match[0].length, text),
        type: "radio-target",
        value: match[1],
        contentsBegin: pos + 3,
        contentsEnd: pos + 3 + match[1].length,
      };
};

const target: Parser = (text, pos) => {
  const match = matchAt(TARGET, text, pos);
  return match === null
    ? null
    : { ...base(pos, pos + match[0].length, text), type: "target", value: match[1] };
};

const COOKIE = sticky(String.raw`\[[0-9]*(?:%|/[0-9]*)\]`);

const statisticsCookie: Parser = (text, pos) => {
  const match = matchAt(COOKIE, text, pos);
  return match === null
    ? null
    : {
        ...base(pos, pos + match[0].length, text),
        type: "statistics-cookie",
        value: match[0],
      };
};

const FOOTNOTE = sticky(String.raw`\[fn:(?:(${WORD}+)?(:)|(${WORD}+)\])`, "u");

const footnoteReference: Parser = (text, pos) => {
  const match = matchAt(FOOTNOTE, text, pos);
  const after = match && closingBracket(text, pos, "[", "]");
  if (!match || after === null) return null;
  const inline = match[2] !== undefined;
  return {
    ...base(pos, after, text),
    type: "footnote-reference",
    label: match[1] ?? match[3] ?? null,
    referenceType: inline ? "inline" : "standard",
    contentsBegin: inline ? pos + match[0].length : null,
    contentsEnd: inline ? after - 1 : null,
  };
};

const RAW_TIMESTAMP =
  /^([<[](%%)?.*?)[\]>](?:--([[<]\d{4}-\d{2}-\d{2}(?: .*?)?[\]>]))?/;
const TIME_RANGE = /[012]?[0-9]:[0-5][0-9]-[012]?[0-9]:[0-5][0-9]/;

const timestampType = (
  active: boolean,
  diary: boolean,
  range: boolean,
): TimestampObject["timestampType"] =>
  diary
    ? "diary"
    : active
      ? range
        ? "active-range"
        : "active"
      : range
        ? "inactive-range"
        : "inactive";

const timestamp: Parser = (text, pos) => {
  const rest = text.slice(pos);
  const rawValue = timestampAt(rest);
  const match = rawValue === null ? null : RAW_TIMESTAMP.exec(rest);
  if (rawValue === null || match === null) return null;
  const diary = match[2] !== undefined;
  const dateEnd = match[3] !== undefined;
  const timeRange = !diary && TIME_RANGE.test(match[1]);
  return {
    ...base(pos, pos + rawValue.length, text),
    type: "timestamp",
    timestampType: timestampType(text[pos] === "<", diary, dateEnd || timeRange),
    rangeType: dateEnd ? "daterange" : timeRange ? "timerange" : null,
    rawValue,
  };
};

/** The contents of the bracket pair at `pos`, and where it ends. */
const paired = (
  text: string,
  pos: number,
  open: string,
  close: string,
): { inside: string; after: number } | null => {
  const after = text[pos] === open ? closingBracket(text, pos, open, close) : null;
  return after === null ? null : { inside: text.slice(pos + 1, after - 1), after };
};

const headerArguments = (inside: string | undefined): string | null =>
  inside !== undefined && inside.trim() !== ""
    ? inside.trim().replace(/\n[ \t]*/g, " ")
    : null;

const INLINE_SRC = sticky(String.raw`src_([^ \t\n[{]+)(?=[{[])`);

const inlineSrcBlock: Parser = (text, pos) => {
  const match = atWordStart(text, pos) ? matchAt(INLINE_SRC, text, pos) : null;
  if (match === null) return null;
  const afterName = pos + match[0].length;
  const header = paired(text, afterName, "[", "]");
  const body = paired(text, header?.after ?? afterName, "{", "}");
  return body === null
    ? null
    : {
        ...base(pos, body.after, text),
        type: "inline-src-block",
        language: match[1],
        parameters: headerArguments(header?.inside),
        value: body.inside,
      };
};

const INLINE_CALL = sticky(String.raw`call_([^ \t\n[(]+)(?=[([])`);

const inlineBabelCall: Parser = (text, pos) => {
  const match = atWordStart(text, pos) ? matchAt(INLINE_CALL, text, pos) : null;
  if (match === null) return null;
  const afterName = pos + match[0].length;
  const inside = paired(text, afterName, "[", "]");
  const args = paired(text, inside?.after ?? afterName, "(", ")");
  if (args === null) return null;
  const end = paired(text, args.after, "[", "]");
  const after = end?.after ?? args.after;
  return {
    ...base(pos, after, text),
    type: "inline-babel-call",
    call: match[1],
    insideHeader: headerArguments(inside?.inside),
    arguments: args.inside.trim() === "" ? null : args.inside,
    endHeader: headerArguments(end?.inside),
    value: text.slice(pos, after),
  };
};

const UNBRACKETED = String.raw`[^\][ \t\n()<>]`;
const BRACKETED = `[(<[](?:${UNBRACKETED}|[(<[]${UNBRACKETED}*[\\])>])*[\\])>]`;
const NOT_PUNCTUATION = String.raw`[^\x00-\x2F\x3A-\x40\x5B-\x60\x7B-\x7F\p{P}\p{S}\p{Z}]`;
/** org-link-plain-re. */
const PLAIN_LINK = sticky(
  `(${TYPES}):((?:${UNBRACKETED}|${BRACKETED})+(?:${NOT_PUNCTUATION}|/|${BRACKETED}))`,
  "iu",
);
/** org-link-angle-re. */
const ANGLE_LINK = sticky(
  String.raw`<(${TYPES}):([^>\n]*(?:\n[ \t]*[^> \t\n][^>\n]*)*)>`,
  "i",
);
const BRACKET_LINK_AT = sticky(BRACKET_LINK.source);
const EXPLICIT_TYPE = new RegExp(`^(${TYPES}):`, "i");

/** org-link-unescape: a run of backslashes before a bracket or the end halves. */
const unescapeLink = (link: string): string =>
  link.replace(/(\\+)(?=$|[[\]])/g, (slashes) =>
    "\\".repeat(Math.floor(slashes.length / 2)),
  );

/** org-link-expand-abbrev, for the `%s`, `%h` and plain prefix forms. */
const expandAbbreviation = (
  link: string,
  abbreviations: Record<string, string>,
): string => {
  const match = /^([^:]*)(?:::?(.*))?$/.exec(link);
  const replacement = match ? abbreviations[match[1]] : undefined;
  if (!match || replacement === undefined) return link;
  const tag = match[2] ?? "";
  if (replacement.includes("%s")) return replacement.replace("%s", () => tag);
  if (replacement.includes("%h")) {
    return replacement.replace("%h", () => encodeURIComponent(tag));
  }
  return replacement + tag;
};

const typedPath = (
  rawLink: string,
): { linkType: string; path: string } => {
  if (/^(?:[/~]|\.\.?\/)/.test(rawLink)) return { linkType: "file", path: rawLink };
  const explicit = EXPLICIT_TYPE.exec(rawLink);
  if (explicit) {
    return { linkType: explicit[1], path: rawLink.slice(explicit[0].length) };
  }
  if (rawLink.startsWith("(") && rawLink.endsWith(")")) {
    return { linkType: "coderef", path: rawLink.slice(1, -1) };
  }
  return rawLink.startsWith("#")
    ? { linkType: "custom-id", path: rawLink.slice(1) }
    : { linkType: "fuzzy", path: rawLink };
};

interface LinkParts {
  format: LinkFormat;
  linkType: string;
  path: string;
  rawLink: string;
  after: number;
  contentsBegin: number | null;
  contentsEnd: number | null;
}

const linkParts = (text: string, pos: number, env: Env): LinkParts | null => {
  const bracket = matchAt(BRACKET_LINK_AT, text, pos);
  if (bracket) {
    const rawLink = expandAbbreviation(
      unescapeLink(bracket[1].replace(/[ \t]*\n[ \t]*/g, " ")),
      env.abbreviations,
    );
    const contentsBegin =
      bracket[2] === undefined ? null : pos + bracket[1].length + 4;
    return {
      format: "bracket",
      ...typedPath(rawLink),
      rawLink,
      after: pos + bracket[0].length,
      contentsBegin,
      contentsEnd:
        contentsBegin === null ? null : contentsBegin + (bracket[2] ?? "").length,
    };
  }
  const plain = atWordStart(text, pos) ? matchAt(PLAIN_LINK, text, pos) : null;
  if (plain) {
    return {
      format: "plain",
      linkType: plain[1],
      path: plain[2],
      rawLink: plain[0],
      after: pos + plain[0].length,
      contentsBegin: null,
      contentsEnd: null,
    };
  }
  const angle = matchAt(ANGLE_LINK, text, pos);
  return angle
    ? {
        format: "angle",
        linkType: angle[1],
        path: angle[2].replace(/[ \t]*\n[ \t]*/g, ""),
        rawLink: angle[0].slice(1, -1),
        after: pos + angle[0].length,
        contentsBegin: null,
        contentsEnd: null,
      }
    : null;
};

const link: Parser = (text, pos, env) => {
  const parts = linkParts(text, pos, env);
  if (parts === null) return null;
  const file = /^file(?:\+(.+))?$/.exec(parts.linkType);
  const search = file ? /::(.*)$/.exec(parts.path) : null;
  const filePath = search ? parts.path.slice(0, search.index) : parts.path;
  return {
    ...base(pos, parts.after, text),
    type: "link",
    linkType: file ? "file" : parts.linkType,
    path: file ? filePath.replace(/^\/\/\/*(.:)?\//, "$1/") : parts.path,
    format: parts.format,
    rawLink: parts.rawLink,
    application: file?.[1] ?? null,
    searchOption: search?.[1] ?? null,
    contentsBegin: parts.contentsBegin,
    contentsEnd: parts.contentsEnd,
  };
};

/** The text a radio target makes into a link, starting at `begin`. */
const radioLink = (text: string, begin: number, path: string): OrgObject => ({
  ...base(begin, begin + path.length, text),
  type: "link",
  linkType: "radio",
  path,
  format: "plain",
  rawLink: path,
  application: null,
  searchOption: null,
  contentsBegin: begin,
  contentsEnd: begin + path.length,
});

const TABLE_CELL = sticky(String.raw`([ \t]*)(.*?)[ \t]*(?:\||$)`, "m");

const tableCell: Parser = (text, pos) => {
  const match = matchAt(TABLE_CELL, text, pos);
  if (match === null) return null;
  const contentsBegin = pos + match[1].length;
  return {
    begin: pos,
    end: pos + match[0].length,
    postBlank: 0,
    contentsBegin,
    contentsEnd: contentsBegin + match[2].length,
    children: [],
    type: "table-cell",
  };
};

const PARSERS: Record<string, [ObjectType, Parser][]> = {
  "^": [["superscript", script("superscript")]],
  _: [
    ["underline", emphasis("_", "underline")],
    ["subscript", script("subscript")],
  ],
  "*": [["bold", emphasis("*", "bold")]],
  "/": [["italic", emphasis("/", "italic")]],
  "~": [["code", emphasis("~", "code")]],
  "=": [["verbatim", emphasis("=", "verbatim")]],
  "+": [["strike-through", emphasis("+", "strike-through")]],
  "@": [["export-snippet", exportSnippet]],
  "{": [["macro", macro]],
  $: [["latex-fragment", latexFragment]],
  "<<": [
    ["radio-target", radioTarget],
    ["target", target],
  ],
  "<": [
    ["timestamp", timestamp],
    ["link", link],
  ],
  "\\\\": [["line-break", lineBreak]],
  "\\": [
    ["entity", entityObject],
    ["latex-fragment", latexFragment],
  ],
  "[f": [["footnote-reference", footnoteReference]],
  "[%": [["statistics-cookie", statisticsCookie]],
  "[/": [["statistics-cookie", statisticsCookie]],
  "[": [
    ["timestamp", timestamp],
    ["statistics-cookie", statisticsCookie],
  ],
  call: [["inline-babel-call", inlineBabelCall]],
  src: [["inline-src-block", inlineSrcBlock]],
  link: [["link", link]],
};

/** The parsers org-element--object-lex tries where `matched` starts an object. */
const candidates = (
  matched: string,
  allowed: Set<ObjectType>,
): [ObjectType, Parser][] => {
  const lower = matched.toLowerCase();
  if (lower.startsWith("call_")) return PARSERS.call;
  if (lower.startsWith("src_")) return PARSERS.src;
  const pair = matched.slice(0, 2);
  if (pair === "[[" && allowed.has("link")) return PARSERS.link;
  if (pair === "[f" && allowed.has("footnote-reference")) return PARSERS["[f"];
  if (matched[0] === "[") return PARSERS[pair] ?? PARSERS["["];
  return PARSERS[pair] ?? PARSERS[matched[0]] ?? PARSERS.link;
};

const objectAt = (
  text: string,
  pos: number,
  matched: string,
  allowed: Set<ObjectType>,
  env: Env,
): OrgObject | null =>
  candidates(matched, allowed).reduce<OrgObject | null>(
    (found, [type, parser]) =>
      found ?? (allowed.has(type) ? parser(text, pos, env) : null),
    null,
  );

/** Where the next radio link starts at or after `from`, with its text. */
const nextRadio = (
  text: string,
  from: number,
  env: Env,
): { begin: number; path: string } | null => {
  if (env.radio === null) return null;
  const search = (at: number): { begin: number; path: string } | null => {
    env.radio.lastIndex = at;
    const match = env.radio.exec(text);
    return match
      ? { begin: match.index + match[1].length, path: match[2] }
      : null;
  };
  const found = search(atLineStart(text, from) ? from : from - 1);
  // A one-character radio link that ends where we start was already taken.
  return found && found.begin < from ? search(from) : found;
};

/** org-element--object-lex: the next object at or after `from`. */
const nextObject = (
  text: string,
  from: number,
  allowed: Set<ObjectType>,
  env: Env,
): OrgObject | null => {
  if (allowed.has("table-cell")) return tableCell(text, from, env);
  const radio = allowed.has("link") ? nextRadio(text, from, env) : null;
  const limit = radio ? radio.begin + 1 : text.length;
  const scanner = new RegExp(OBJECT_START.source, OBJECT_START.flags);
  const search = iterate<{ from: number; found: OrgObject | null; done: boolean }>(
    { from, found: null, done: false },
    (state) => {
      if (state.found || state.done) return undefined;
      scanner.lastIndex = state.from;
      const match = scanner.exec(text);
      if (match === null || match.index + match[0].length > limit) {
        return { ...state, done: true };
      }
      return {
        from: match.index + 1,
        found: objectAt(text, match.index, match[0], allowed, env),
        done: false,
      };
    },
  );
  return search.found ?? (radio ? radioLink(text, radio.begin, radio.path) : null);
};

const shifted = <T extends ObjectNode>(node: T, by: number): T => ({
  ...node,
  begin: node.begin + by,
  end: node.end + by,
  ...("contentsBegin" in node && node.contentsBegin !== null
    ? {
        contentsBegin: node.contentsBegin + by,
        contentsEnd: (node.contentsEnd ?? 0) + by,
      }
    : {}),
});

const plainText = (text: string, begin: number, end: number): PlainText[] =>
  begin < end
    ? [{ type: "plain-text", begin, end, value: text.slice(begin, end) }]
    : [];

const parseRange = (
  text: string,
  offset: number,
  restriction: ObjectType[],
  env: Env,
): ObjectNode[] => {
  const allowed = new Set(restriction);
  const withChildren = (object: OrgObject): OrgObject =>
    object.contentsBegin === null || object.contentsEnd === null
      ? object
      : {
          ...object,
          children: parseRange(
            text.slice(object.contentsBegin, object.contentsEnd),
            offset + object.contentsBegin,
            OBJECT_RESTRICTIONS[object.type] ?? [],
            env,
          ),
        };
  return unfold<number, ObjectNode[]>(0, (pos) => {
    if (pos >= text.length) return undefined;
    const object = nextObject(text, pos, allowed, env);
    return object === null
      ? [plainText(text, pos, text.length), text.length]
      : [
          [...plainText(text, pos, object.begin), withChildren(object)],
          object.end,
        ];
  })
    .reduce((all, nodes) => all.concat(nodes), [])
    .map((node) => shifted(node, offset));
};

const radioPattern = (targets: string[]): RegExp | null =>
  targets.length === 0
    ? null
    : new RegExp(
        String.raw`(^|[^\p{L}\p{N}])(` +
          targets
            .map((value) => escapeRegExp(value).replace(/ +/g, String.raw`\s+`))
            .join("|") +
          String.raw`)(?=$|[^\p{L}\p{N}])`,
        "gimu",
      );

/**
 * Parses the objects in `text`, which is the contents of a `container` (a
 * paragraph's text, a heading's title…) or the list of types to look for.
 * Text between objects comes back as `plain-text` nodes, so the result
 * covers `text` exactly.
 */
export function parseObjects(
  text: string,
  container: ObjectContainer | ObjectType[],
  options: ObjectOptions = {},
): ObjectNode[] {
  const restriction =
    typeof container === "string"
      ? (OBJECT_RESTRICTIONS[container] ?? [])
      : container;
  return parseRange(text, options.offset ?? 0, restriction, {
    radio: radioPattern(options.radioTargets ?? []),
    abbreviations: options.linkAbbreviations ?? {},
  });
}

/** Every object under `nodes` in document order, each before its children. */
export const flattenObjects = (nodes: ObjectNode[]): OrgObject[] =>
  nodes.reduce<OrgObject[]>(
    (all, node) =>
      node.type === "plain-text"
        ? all
        : all.concat([node], flattenObjects(node.children)),
    [],
  );
