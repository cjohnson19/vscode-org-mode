import { headlinesAt, propertyValue } from "../entry";
import { lineAt } from "../source";
import {
  BabelDocument,
  BlockInfo,
  blockInfo,
  inSkippedHeading,
  preservesIndentation,
  removeIndentation,
  srcBlocks,
} from "./blocks";
import { removeCoderefs } from "./execute";
import { Param, hasParam, paramText } from "./header-args";
import { expandBody, languageOf } from "./languages";
import { expandNoweb, nowebAllowed, stripNoweb } from "./noweb";
import { resolveVariables } from "./vars";

export class TangleError extends Error {}

export interface TangleOptions {
  /** The Org file's absolute path, with `/` between its parts. */
  file: string;
  /** The user's shell, which decides how a "shell" block's variables are written. */
  shell: string;
  /** The home directory, for a `:tangle` target that starts with `~`. */
  home?: string;
}

export interface TangledFile {
  path: string;
  text: string;
  /** Permission bits a shebang or `:tangle-mode` asks for. */
  mode: number | null;
  /** Whether `:mkdirp` asks for the file's directory to be made. */
  makeDirectory: boolean;
}

export interface Tangled {
  files: TangledFile[];
  blocks: number;
  message: string;
}

/** `org-babel-tangle-lang-exts`, as it stands with Org's language files loaded. */
const EXTENSIONS: Record<string, string> = {
  "emacs-lisp": "el",
  elisp: "el",
  python: "py",
  ruby: "rb",
  perl: "pl",
  "C++": "cpp",
  D: "d",
  clojure: "clj",
  clojurescript: "cljs",
  fortran: "F90",
  haskell: "hs",
  julia: "jl",
  latex: "tex",
  LilyPond: "ly",
  maxima: "max",
  ocaml: "ml",
  processing: "pde",
};

type CommentSyntax = [string, string];

const HASH: CommentSyntax = ["# ", ""];
const SLASHES: CommentSyntax = ["// ", ""];
const SEMICOLONS: CommentSyntax = [";; ", ""];
const DASHES: CommentSyntax = ["-- ", ""];
const C_STYLE: CommentSyntax = ["/* ", " */"];
const MARKUP: CommentSyntax = ["<!-- ", " -->"];

/** How `comment-region` comments a line in the major mode of each language. */
const COMMENTS: Record<string, CommentSyntax> = {
  C: C_STYLE,
  css: C_STYLE,
  "C++": SLASHES,
  cpp: SLASHES,
  java: SLASHES,
  js: SLASHES,
  javascript: SLASHES,
  typescript: SLASHES,
  go: SLASHES,
  rust: SLASHES,
  "emacs-lisp": SEMICOLONS,
  elisp: SEMICOLONS,
  lisp: SEMICOLONS,
  scheme: SEMICOLONS,
  clojure: SEMICOLONS,
  sql: DASHES,
  lua: DASHES,
  haskell: DASHES,
  latex: ["% ", ""],
  html: MARKUP,
  xml: MARKUP,
};

const commented = (language: string, text: string): string => {
  const [open, close] = COMMENTS[language] ?? HASH;
  return `${open}${text}${close}\n`;
};

const directoryOf = (path: string): string =>
  path.slice(0, path.lastIndexOf("/") + 1);

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** `file-name-sans-extension`. */
const sansExtension = (path: string): string =>
  directoryOf(path) + baseName(path).replace(/(.)\.[^.]*$/, "$1");

const normalized = (path: string): string =>
  `/${path
    .split("/")
    .reduce<string[]>((parts, part) => {
      if (part === "" || part === ".") return parts;
      return part === ".." ? parts.slice(0, -1) : [...parts, part];
    }, [])
    .join("/")}`;

/** `expand-file-name`. */
const expanded = (path: string, directory: string, home?: string): string => {
  if (home !== undefined && /^~(?:\/|$)/.test(path)) return normalized(home + path.slice(1));
  return normalized(path.startsWith("/") ? path : `${directory}/${path}`);
};

/** `file-relative-name`. */
const relativeName = (path: string, directory: string): string => {
  const from = normalized(directory).split("/").filter((part) => part !== "");
  const to = path.split("/").filter((part) => part !== "");
  const shared = from.findIndex((part, index) => part !== to[index]);
  const common = shared === -1 ? from.length : shared;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
};

/** `org-babel-effective-tangled-filename`. */
const targetFile = (
  options: TangleOptions,
  language: string,
  target: string,
): string =>
  target === "yes"
    ? `${sansExtension(options.file)}.${EXTENSIONS[language] ?? language}`
    : expanded(target, directoryOf(options.file), options.home);

/** `org-link--normalize-string`. */
const normalizedText = (text: string, context: boolean): string => {
  const packed = text
    .replace(/\[\d*(?:%|\/\d*)\]/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  return context ? packed.replace(/^[#*]+[ \t]*/, "") : packed;
};

/**
 * `org-babel-tangle--unbracketed-link`: a link back to the block, by its
 * name, its heading's CUSTOM_ID or title, or its first line before any
 * heading, with the Org file given relative to the tangled file.
 */
const linkTo = (
  doc: BabelDocument,
  info: BlockInfo,
  options: TangleOptions,
): string => {
  const heading = headlinesAt(doc.src, doc.tree, info.block.begin).slice(-1)[0];
  const customId = heading ? propertyValue(heading, "CUSTOM_ID") : null;
  const search =
    info.name ??
    (heading === undefined
      ? normalizedText(doc.src.lines[lineAt(doc.src, info.block.postAffiliated)], true)
      : customId !== null
        ? `#${customId}`
        : `*${normalizedText(heading.rawValue, false)}`);
  const target = paramText(info.params, "tangle") ?? "";
  const base = expanded(
    directoryOf(target),
    directoryOf(options.file),
    options.home,
  );
  const file = relativeName(options.file, base);
  return `file:${file}${search === "" ? "" : `::${search}`}`;
};

/** `org-fill-template`, which fills the shorter keys first. */
const filled = (template: string, values: [string, string][]): string =>
  [...values]
    .sort(([a], [b]) => a.length - b.length)
    .reduce((text, [key, value]) => text.split(`%${key}`).join(value), template);

/** `org-babel-tangle-comment-format-beg` and `-end`. */
const COMMENT_BEGIN = "[[%link][%source-name]]";
const COMMENT_END = "%source-name ends here";

const LINKING = ["both", "link", "yes", "noweb"];

/** `org-babel-interpret-file-mode` for octal and `ls` style modes. */
const fileMode = (mode: string): number => {
  if (/^o0?[0-7]{3}$/.test(mode)) return parseInt(mode.slice(1), 8);
  if (/^[r-][w-][xs-][r-][w-][xs-][r-][w-][x-]$/.test(mode)) {
    return [...mode].reduce((bits, char) => bits * 2 + (char === "-" ? 0 : 1), 0);
  }
  if (/^\d+$/.test(mode) && /^[0-7]{3}$/.test(Number(mode).toString(8))) {
    return Number(mode);
  }
  throw new TangleError(`File mode "${mode}" not recognized as a valid format`);
};

interface Piece {
  file: string;
  language: string;
  params: Param[];
  text: string;
}

/** `org-babel-tangle-single-block` and `org-babel-spec-to-string` for one block. */
const pieceOf = (
  doc: BabelDocument,
  info: BlockInfo,
  counter: number,
  options: TangleOptions,
): Piece => {
  const { params } = info;
  const language = info.language as string;
  const body = !nowebAllowed(params, "tangle")
    ? info.body
    : paramText(params, "noweb") === "strip-tangle"
      ? stripNoweb(info.body)
      : expandNoweb(doc, info);
  const backend = languageOf(language, {});
  const variables = hasParam(params, "var")
    ? resolveVariables(doc, params).variables
    : [];
  const program = backend?.program || options.shell;
  const whole = hasParam(params, "no-expand")
    ? body
    : expandBody(body, params, backend?.assignments(variables, params, program) ?? []);
  const cleaned = /-r/.test(info.switches) ? removeCoderefs(whole) : whole;
  const code = preservesIndentation(doc, info.block)
    ? cleaned.replace(/^(?:[ \t]*\n)+/, "").replace(/[ \t\n\r]+$/, "")
    : removeIndentation(cleaned).trim();
  const heading = headlinesAt(doc.src, doc.tree, info.block.begin).slice(-1)[0];
  const sourceName = info.name ?? `${heading?.rawValue ?? "No heading"}:${counter}`;
  const comments = paramText(params, "comments");
  const values: [string, string][] = [
    ["start-line", String(lineAt(doc.src, info.block.postAffiliated) + 1)],
    ["file", options.file],
    ["link", comments === "no" ? "" : linkTo(doc, info, options)],
    ["source-name", sourceName],
  ];
  const linked = comments !== null && LINKING.includes(comments);
  return {
    file: targetFile(options, language, paramText(params, "tangle") as string),
    language,
    params,
    text:
      (linked ? commented(language, filled(COMMENT_BEGIN, values)) : "") +
      `${code}\n` +
      (linked ? commented(language, filled(COMMENT_END, values)) : ""),
  };
};

/** `org-babel-tangle` for one file's blocks, in the order they come in the document. */
const fileOf = (path: string, pieces: Piece[]): TangledFile => {
  const shebang = pieces
    .map((piece) => paramText(piece.params, "shebang") ?? "")
    .find((line) => line !== "");
  const banged = pieces.findIndex((piece) => (paramText(piece.params, "shebang") ?? "") !== "");
  const text = pieces.reduce(
    (out, piece, index) =>
      out +
      (paramText(piece.params, "padline") === "no" || out === "" ? "" : "\n") +
      (index === banged ? `${shebang}\n` : "") +
      piece.text,
    "",
  );
  const modes = pieces.flatMap((piece) => {
    const mode = paramText(piece.params, "tangle-mode");
    if (mode !== null) return [fileMode(mode)];
    return (paramText(piece.params, "shebang") ?? "") === "" ? [] : [0o755];
  });
  return {
    path,
    text,
    mode: modes[0] ?? null,
    makeDirectory: pieces.some(
      (piece) =>
        hasParam(piece.params, "mkdirp") &&
        !["no", null].includes(paramText(piece.params, "mkdirp")),
    ),
  };
};

/** A block's number among the blocks under its heading, which names unnamed blocks. */
const counters = (doc: BabelDocument, begins: number[]): number[] =>
  begins.reduce<{ heading: number; counts: number[] }>(
    ({ heading, counts }, begin) => {
      const current = headlinesAt(doc.src, doc.tree, begin).slice(-1)[0]?.begin ?? -1;
      const last = counts[counts.length - 1] ?? 0;
      return {
        heading: current,
        counts: [...counts, counts.length > 0 && current === heading ? last + 1 : 1],
      };
    },
    { heading: -1, counts: [] },
  ).counts;

/**
 * `org-babel-tangle`: the files the document's source blocks are written to.
 * Every block with a language and a `:tangle` target other than "no" takes
 * part, except under COMMENT headings and ARCHIVE tags.
 */
export const tangle = (doc: BabelDocument, options: TangleOptions): Tangled => {
  const blocks = srcBlocks(doc.tree).filter((block) => block.language !== null);
  const numbers = counters(doc, blocks.map((block) => block.begin));
  const pieces = blocks
    .map((block, index) => ({ block, counter: numbers[index] }))
    .filter(({ block }) => !inSkippedHeading(doc, block.begin, true))
    .map(({ block, counter }) => ({ info: blockInfo(doc, block), counter }))
    .filter(({ info }) => {
      const target = paramText(info.params, "tangle");
      return target !== null && target !== "" && target !== "no";
    })
    .map(({ info, counter }) => pieceOf(doc, info, counter, options));
  const paths = pieces
    .map((piece) => piece.file)
    .filter((path, index, all) => all.indexOf(path) === index);
  if (paths.includes(normalized(options.file))) {
    throw new TangleError("Not allowed to tangle into the same file as self");
  }
  return {
    files: paths.map((path) =>
      fileOf(path, pieces.filter((piece) => piece.file === path)),
    ),
    blocks: pieces.length,
    message: `Tangled ${pieces.length} code block${pieces.length === 1 ? "" : "s"} from ${baseName(options.file)}`,
  };
};
