import { CommandContext, EditResult, minimalChange } from "../edit";
import { indentation, lineAt } from "../source";
import {
  BabelDocument,
  affiliatedKeywords,
  beginLine,
  blockInfo,
  blockSwitches,
  endLine,
  escapeCode,
  preservesIndentation,
  removeIndentation,
  srcBlockAt,
} from "./blocks";
import { removeResult } from "./results";

/** `org-structure-template-alist`: the key Org offers for each kind of block. */
export const STRUCTURE_TEMPLATES: { key: string; type: string }[] = [
  { key: "a", type: "export ascii" },
  { key: "c", type: "center" },
  { key: "C", type: "comment" },
  { key: "e", type: "example" },
  { key: "E", type: "export" },
  { key: "h", type: "export html" },
  { key: "l", type: "export latex" },
  { key: "q", type: "quote" },
  { key: "s", type: "src" },
  { key: "v", type: "verse" },
];

const lineStartOf = (text: string, offset: number): number =>
  offset === 0 ? 0 : text.lastIndexOf("\n", offset - 1) + 1;

const lineEndOf = (text: string, offset: number): number => {
  const end = text.indexOf("\n", offset);
  return end === -1 ? text.length : end;
};

const documentOf = (ctx: CommandContext): BabelDocument => ({
  src: ctx.src,
  tree: ctx.tree,
  settings: ctx.settings,
  config: ctx.config,
});

/**
 * `org-insert-structure-template`: a `#+begin_TYPE` … `#+end_TYPE` block at
 * the cursor, or around the selection. A type written in upper case gives
 * upper-case keywords; `src` and `export` leave the cursor after the type,
 * where the language goes.
 */
export const insertStructureTemplate = (
  ctx: CommandContext,
  type: string,
): EditResult | undefined => {
  const word = type.split(/\s+/).filter((part) => part !== "")[0];
  if (word === undefined) return undefined;
  const { text } = ctx.src;
  const region = ctx.selection.start !== ctx.selection.end;
  const start = region ? ctx.selection.start : ctx.cursor;
  const extended = /^(?:src|export)$/i.test(type);
  const verbatim = /^(?:example|export|src|comment)/i.test(type);
  const upper = word === word.toUpperCase();
  const lineStart = lineStartOf(text, start);
  const indent = " ".repeat(indentation(text.slice(lineStart, lineEndOf(text, start))));
  const atIndentation = /^[ \t]*$/.test(text.slice(lineStart, start));
  const split = atIndentation ? lineStart : start;
  const head = text.slice(0, split) + (atIndentation ? "" : "\n");
  const begin = `${indent}#+${upper ? "BEGIN" : "begin"}_${type}${extended ? " " : ""}\n`;
  const selected = region ? text.slice(split, ctx.selection.end) : "";
  const wrapped = verbatim ? escapeCode(selected) : selected;
  const rest = text.slice(region ? ctx.selection.end : split);
  const opened = head + begin + wrapped;
  const closeAt = region
    ? lineEndOf(opened + rest, opened.replace(/[ \r\t\n]+$/, "").length)
    : opened.length;
  const all = opened + rest;
  const before = all.slice(0, closeAt);
  const lineRest = all.slice(closeAt, lineEndOf(all, closeAt));
  const blank = /^[ \t]*$/.test(lineRest);
  const after = all.slice(closeAt + (blank ? lineRest.length : 0));
  const end =
    (before === "" || before.endsWith("\n") ? "" : "\n") +
    `${indent}#+${upper ? "END" : "end"}_${word}` +
    (blank ? "" : "\n");
  const result = before + end + (after === "" ? "\n" : after);
  const bodyStart = head.length + begin.length;
  const cursor = extended
    ? bodyStart - 1
    : bodyStart + (/^[ \t]*/.exec(result.slice(bodyStart))?.[0].length ?? 0);
  return { changes: [minimalChange(0, text, result)], cursor };
};

/** `org-edit-src-content-indentation`. */
const DEFAULT_CONTENT_INDENTATION = 2;

/** Whether the cursor is on a source block itself, not on the blank lines after it. */
const onBlock = (ctx: CommandContext): boolean => {
  const block = srcBlockAt(ctx.src, ctx.tree, ctx.cursor);
  return block !== null && lineAt(ctx.src, ctx.cursor) <= endLine(ctx.src, block);
};

/** The language `demarcateBlock` would use outside a block: that of the block just above. */
export const demarcateLanguage = (ctx: CommandContext): string | null =>
  onBlock(ctx) ? null : (srcBlockAt(ctx.src, ctx.tree, ctx.cursor)?.language ?? null);

/** Whether `demarcateBlock` needs to be told a language to make a new block at the cursor. */
export const demarcateNeedsLanguage = (ctx: CommandContext): boolean =>
  !onBlock(ctx) && demarcateLanguage(ctx) === null;

const wrapInBlock = (ctx: CommandContext, language: string): EditResult => {
  const { text } = ctx.src;
  const { start, end } = ctx.selection;
  const body = text.slice(start, end);
  const atLineStart = start === 0 || text[start - 1] === "\n";
  const block =
    `${atLineStart ? "" : "\n"}#+begin_src ${language}\n${body}` +
    `${body === "" || /[\r\n]$/.test(body) ? "" : "\n"}#+end_src\n`;
  const after = text.slice(0, start) + block + text.slice(end);
  return {
    changes: [{ start, end, text: block }],
    cursor: lineEndOf(after, start),
  };
};

const SPLIT_ERROR = "Select within the source block body to split it";

/** `org-element-normalize-string`. */
const withOneNewline = (text: string): string =>
  text === "" ? "" : `${text.replace(/\n+$/, "")}\n`;

const splitBlock = (ctx: CommandContext): EditResult => {
  const { src } = ctx;
  const doc = documentOf(ctx);
  const block = srcBlockAt(src, ctx.tree, ctx.cursor);
  if (block === null) return { changes: [], message: SPLIT_ERROR };
  const bodyBegin = src.starts[beginLine(src, block) + 1];
  const bodyEnd = src.starts[endLine(src, block)];
  const region = ctx.selection.start !== ctx.selection.end;
  const points = region ? [ctx.selection.start, ctx.selection.end] : [ctx.cursor];
  const bounds = [bodyBegin, ...points, bodyEnd];
  if (bounds.some((bound, index) => index > 0 && bound < bounds[index - 1])) {
    return { changes: [], message: SPLIT_ERROR };
  }
  const columnOf = (offset: number): number =>
    indentation(
      src.text.slice(src.starts[lineAt(src, offset)], offset).replace(/[^\t]/g, " "),
    );
  const pads = [0, ...points.map(columnOf)];
  const preserved = preservesIndentation(doc, block);
  const contentIndent = " ".repeat(
    ctx.config.get("src.contentIndentation", DEFAULT_CONTENT_INDENTATION),
  );
  const header = [block.language, blockSwitches(src, block), block.parameters]
    .filter((part) => part !== null && part !== "")
    .map((part) => ` ${part}`)
    .join("");
  const interpreted = (part: string, pad: number): string => {
    const value = " ".repeat(pad) + part;
    const code = preserved
      ? value
      : removeIndentation(value).replace(/^(?=[ \t]*\S)/gm, contentIndent);
    return `#+begin_src${header}\n${withOneNewline(escapeCode(code))}#+end_src\n`;
  };
  const keywords = (kept: (key: string) => boolean): string =>
    affiliatedKeywords(src, block)
      .filter(({ key }) => kept(key))
      .map(({ key, value }) => `#+${key.toLowerCase()}: ${value}\n`)
      .join("");
  const repeated = keywords((key) => key !== "NAME" && key !== "CAPTION");
  const blocks = bounds
    .slice(1)
    .map((bound, index) => interpreted(src.text.slice(bounds[index], bound), pads[index]))
    .map((text, index) => (index === 0 ? keywords(() => true) : repeated) + text);
  const blanks = "\n".repeat(block.postBlank);
  const earlier = blocks.slice(0, -1).map((text) => `${text}\n`).join("");
  return {
    changes: [{ start: block.begin, end: block.end, text: blocks.join("\n") + blanks }],
    cursor: block.begin + earlier.length + (blocks.length > 1 ? repeated.length : 0),
  };
};

/**
 * `org-babel-demarcate-block`: on a source block, splits it at the cursor,
 * or around the selection, into blocks with the same header; elsewhere,
 * wraps the selection in a new block of `language`.
 */
export const demarcateBlock = (
  ctx: CommandContext,
  language: string | null = null,
): EditResult | undefined => {
  if (onBlock(ctx)) return splitBlock(ctx);
  const chosen = demarcateLanguage(ctx) ?? language;
  return chosen === null ? undefined : wrapInBlock(ctx, chosen);
};

/** `org-babel-remove-result` for the block at the cursor. */
export const removeResultAtPoint = (ctx: CommandContext): EditResult | undefined => {
  const doc = documentOf(ctx);
  const block = srcBlockAt(ctx.src, ctx.tree, ctx.cursor);
  return block === null
    ? undefined
    : { changes: removeResult(doc, blockInfo(doc, block)) };
};
