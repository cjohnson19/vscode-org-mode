import { TextChange } from "../edit";
import { ExportBlock, OrgData, OrgElement, SrcBlock } from "../element-types";
import { elementPathAt } from "../entry";
import { Source, indentation } from "../source";
import {
  BabelDocument,
  beginLine,
  endLine,
  escapeCode,
  preservesIndentation,
  rawBody,
  removeIndentation,
  unescapeCode,
} from "./blocks";

export type EditableBlock = SrcBlock | ExportBlock | (OrgElement & { type: "example-block" });

const isEditable = (element: OrgElement): element is EditableBlock =>
  element.type === "src-block" ||
  element.type === "example-block" ||
  element.type === "export-block";

/** The block `org-edit-special` would open at `offset`: source, example or export. */
export const editableBlockAt = (
  src: Source,
  tree: OrgData,
  offset: number,
): EditableBlock | null =>
  elementPathAt(src, tree, offset).find(isEditable) ?? null;

/** The language whose editor suits the block: a source block's own, an export block's back-end. */
export const editLanguage = (block: EditableBlock): string | null => {
  if (block.type === "src-block") return block.language;
  return block.type === "export-block" ? (block.backend?.toLowerCase() ?? null) : null;
};

/** `org-edit-src-content-indentation`. */
const DEFAULT_CONTENT_INDENTATION = 2;

/**
 * What `org-edit-src-code` puts in the edit buffer: the block's body without
 * the commas that protect it and without the block's own indentation.
 */
export const editContents = (doc: BabelDocument, block: EditableBlock): string => {
  const body = unescapeCode(rawBody(doc.src, block));
  if (body === "" && endLine(doc.src, block) === beginLine(doc.src, block) + 1) return "";
  const code = preservesIndentation(doc, block) ? body : removeIndentation(body);
  return `${code}\n`;
};

/** The offsets of the block's body: from the line after `#+begin` up to the `#+end` line. */
export const bodyRange = (
  src: Source,
  block: EditableBlock,
): { start: number; end: number } => ({
  start: src.starts[beginLine(src, block) + 1],
  end: src.starts[endLine(src, block)],
});

/**
 * `org-src--coordinates`: a place in an area of text as its line and how far
 * it is from that line's end. Measured from the end, it holds while lines
 * gain or lose indentation and protecting commas in front.
 */
type Place = "end" | { line: number; beforeLineEnd: number };

const lineEndIn = (text: string, offset: number, end: number): number => {
  const newline = text.indexOf("\n", offset);
  return newline === -1 ? end : Math.min(newline, end);
};

const placeOf = (text: string, offset: number, start: number, end: number): Place => {
  if (offset >= end) return "end";
  const at = Math.max(start, offset);
  return {
    line: text.slice(start, at).split("\n").length - 1,
    beforeLineEnd: lineEndIn(text, at, end) - at,
  };
};

/** `org-src--goto-coordinates`: the offset of `place` in the area from `start` to `end`. */
const offsetOf = (text: string, place: Place, start: number, end: number): number => {
  if (place === "end") return Math.max(end - 1, start);
  const lineStart = text
    .slice(start)
    .split("\n")
    .slice(0, place.line)
    .reduce((offset, line) => Math.min(offset + line.length + 1, text.length), start);
  return Math.max(lineStart, lineEndIn(text, lineStart, end) - place.beforeLineEnd);
};

/** A cursor and the other end of its selection: the same offset when nothing is selected. */
export interface Ends {
  anchor: number;
  active: number;
}

/**
 * What `org-edit-src-code` selects in the edit buffer: the cursor goes where
 * it is in the block, and the other end of a selection too when that lies in
 * the body.
 */
export const editSelection = (
  doc: BabelDocument,
  block: EditableBlock,
  { anchor, active }: Ends,
): Ends => {
  const { start, end } = bodyRange(doc.src, block);
  const contents = editContents(doc, block);
  const inEdit = (offset: number): number =>
    offsetOf(contents, placeOf(doc.src.text, offset, start, end), 0, contents.length);
  const cursor = inEdit(active);
  const selects = anchor !== active && anchor >= start && anchor <= end;
  return { anchor: selects ? inEdit(anchor) : cursor, active: cursor };
};

/**
 * Where `org-edit-src-exit` leaves the cursor: where `offset` was in the
 * edit buffer, in the block that `contents` has been written back to.
 */
export const blockOffset = (
  doc: BabelDocument,
  block: EditableBlock,
  contents: string,
  offset: number,
): number => {
  const { start, end } = bodyRange(doc.src, block);
  return offsetOf(doc.src.text, placeOf(contents, offset, 0, contents.length), start, end);
};

/**
 * `org-src--contents-for-write-back` and the end of `org-edit-src-exit`:
 * the edited code escaped, every line that is not empty moved right by the
 * block's indentation plus, in source and example blocks,
 * `org.src.contentIndentation`, and written over the body with a final
 * newline.
 */
export const writeBack = (
  doc: BabelDocument,
  block: EditableBlock,
  contents: string,
): TextChange => {
  const { src } = doc;
  const offset = preservesIndentation(doc, block)
    ? 0
    : indentation(src.lines[beginLine(src, block)]) +
      (block.type === "export-block"
        ? 0
        : doc.config.get("src.contentIndentation", DEFAULT_CONTENT_INDENTATION));
  const code = escapeCode(contents).replace(/^(?=[^\n])/gm, " ".repeat(offset));
  return {
    ...bodyRange(src, block),
    text: code === "" || code.endsWith("\n") ? code : `${code}\n`,
  };
};
