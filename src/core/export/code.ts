import { escapeRegExp } from "../patterns";
import { BrokenLink, Info, mapNodes } from "./data";
import { ExportNode } from "./tree";

const TAB_WIDTH = 8;

const column = (blank: string): number =>
  [...blank].reduce(
    (at, char) => (char === "\t" ? at + TAB_WIDTH - (at % TAB_WIDTH) : at + 1),
    0,
  );

const leadingBlank = (line: string): string => /^[ \t]*/.exec(line)?.[0] ?? "";

/** Drops `columns` columns of leading blank, splitting a tab that straddles the cut. */
const dropColumns = (line: string, columns: number): string => {
  const blank = leadingBlank(line);
  const cut = [...blank].findIndex((_, index) => column(blank.slice(0, index + 1)) >= columns);
  const kept = column(blank.slice(0, cut + 1)) - columns;
  return " ".repeat(kept) + line.slice(cut + 1);
};

/** `org-remove-indentation`: removes the indentation every line of `code` shares. */
export const removeIndentation = (code: string): string => {
  const lines = code.split("\n");
  const indents = lines
    .filter((line) => /\S/.test(line))
    .map((line) => column(leadingBlank(line)));
  const common = indents.length > 0 ? Math.min(...indents) : 0;
  if (common === 0) return code;
  return lines
    .map((line) => {
      if (line === "") return line;
      return column(leadingBlank(line)) < common ? "" : dropColumns(line, common);
    })
    .join("\n");
};

/**
 * What Babel does to a source block it puts back while exporting: the
 * indentation of every line is made of spaces, and blank lines are emptied.
 */
const withSpacesForIndentation = (code: string): string =>
  code
    .split("\n")
    .map((line) => {
      const blank = leadingBlank(line);
      return blank.length === line.length
        ? ""
        : " ".repeat(column(blank)) + line.slice(blank.length);
    })
    .join("\n");

const DEFAULT_LABEL_FORMAT = "(ref:%s)";
const LABEL = "([-a-zA-Z0-9_][-a-zA-Z0-9_ ]*)";

/** `org-src-coderef-regexp`: a code reference label at the end of a line. */
const coderefPattern = (format: string | null, label: string | null): RegExp =>
  new RegExp(
    `([ \\t]*(${escapeRegExp(format ?? DEFAULT_LABEL_FORMAT).replace(
      "%s",
      label === null ? LABEL : escapeRegExp(label),
    )})[ \\t]*)$`,
  );

export interface UnraveledCode {
  code: string;
  /** Reference label by line number, from 1. */
  references: Map<number, string>;
}

/** `org-export-unravel-code`: the code without its reference labels. */
export const unravelCode = (block: ExportNode): UnraveledCode => {
  const value =
    block.type === "src-block" && !block.preserveIndent
      ? withSpacesForIndentation(block.value)
      : block.value;
  const code = (block.preserveIndent ? value : removeIndentation(value)).replace(/\n$/, "");
  const pattern = coderefPattern(block.labelFormat, null);
  const lines = code.split("\n").map((line) => {
    const match = pattern.exec(line);
    return match
      ? { text: line.slice(0, match.index), reference: match[3] }
      : { text: line, reference: null };
  });
  return {
    code: lines.map(({ text }) => text).join("\n"),
    references: new Map(
      lines.flatMap(({ reference }, index): Array<[number, string]> =>
        reference === null ? [] : [[index + 1, reference]],
      ),
    ),
  };
};

/** `org-export-format-code`: `format` on every line, one newline after each. */
export const formatCode = (
  code: string,
  format: (line: string, number: number | null, reference: string | null) => string,
  firstNumber: number | null,
  references: Map<number, string>,
): string =>
  code
    .split("\n")
    .map((line, index) =>
      format(
        line,
        firstNumber === null ? null : firstNumber + index + 1,
        references.get(index + 1) ?? null,
      ),
    )
    .join("\n") + "\n";

/**
 * `org-export-format-code-default`: line numbers two blanks before the code,
 * and the labels of code references six columns after the widest line.
 */
export const formatCodeDefault = (block: ExportNode, info: Info): string => {
  const { code, references } = unravelCode(block);
  const lines = code.split("\n");
  const start = linesBefore(block, info);
  const numberWidth = start === null ? 0 : String(lines.length + start).length;
  const numberText = (number: number | null): string =>
    number === null ? "" : `${String(number).padStart(numberWidth)}  `;
  const widest =
    Math.max(...lines.map((line) => [...line].length)) + numberText(start).length;
  return formatCode(
    code,
    (line, number, reference) => {
      const numbered = numberText(number) + line;
      return reference === null
        ? numbered
        : `${numbered}${" ".repeat(6 + widest - [...numbered].length)}(${reference})`;
    },
    start,
    block.retainLabels ? references : new Map(),
  );
};

const lineCount = (text: string): number => {
  if (text === "") return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
};

const isCodeBlock = (node: ExportNode): boolean =>
  node.type === "src-block" || node.type === "example-block";

/**
 * `org-export-get-loc`: the number of the line before the first line of a
 * block that numbers its lines, null for one that does not.
 */
export const linesBefore = (block: ExportNode, info: Info): number | null => {
  if (block.numberLines === null) return null;
  if (!block.numberLines.continued) return block.numberLines.start;
  const blocks = mapNodes(info.tree, info).filter(isCodeBlock);
  const earlier = blocks.slice(0, blocks.indexOf(block)).reduce((total, other) => {
    if (other.numberLines === null) return total;
    const lines = other.numberLines.start + lineCount(other.value);
    return other.numberLines.continued ? total + lines : lines;
  }, 0);
  return earlier + block.numberLines.start;
};

/** `org-export-resolve-coderef`: what a `(ref)` link shows, a label or a line number. */
export const resolveCoderef = (reference: string, info: Info): string => {
  const found = mapNodes(info.tree, info)
    .filter(isCodeBlock)
    .flatMap((block) => {
      const pattern = coderefPattern(block.labelFormat, reference);
      const lines = block.value.trim().split("\n");
      const line = lines.map((text) => pattern.test(text)).lastIndexOf(true);
      if (line === -1) return [];
      return [
        block.useLabels
          ? reference
          : String((linesBefore(block, info) ?? 0) + line + 1),
      ];
    });
  if (found.length === 0) throw new BrokenLink(reference);
  return found[0];
};

/** `org-export-get-coderef-format`. */
export const coderefFormat = (path: string, description: string | null): string => {
  if (description === null) return "%s";
  return description.includes(`(${path})`)
    ? description.replace(`(${path})`, "%s")
    : description;
};
