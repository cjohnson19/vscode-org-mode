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
