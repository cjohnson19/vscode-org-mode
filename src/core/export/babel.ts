import { BabelDocument, BlockInfo, blockInfo, inSkippedHeading, srcBlocks } from "../babel/blocks";
import { paramText } from "../babel/header-args";
import { removeResult } from "../babel/results";
import { TextChange } from "../edit";
import { lastTextLine } from "../element-lines";
import { findIndexFrom } from "../iterate";
import { Source, isBlank } from "../source";

// `org-babel-exp-process-buffer`, without running any code: what `:exports`
// says about a source block decides whether the block, and the results the
// document holds for it, are exported.

const blocksThatExport = (doc: BabelDocument, ...what: string[]): BlockInfo[] =>
  srcBlocks(doc.tree)
    .filter((block) => !inSkippedHeading(doc, block.begin, true))
    .map((block) => blockInfo(doc, block))
    .filter(({ params }) => what.includes(paramText(params, "exports") ?? "code"));

/** Takes out the stored results of the blocks that do not export them. */
export const resultChanges = (doc: BabelDocument): TextChange[] =>
  blocksThatExport(doc, "code", "none")
    .flatMap((info) => removeResult(doc, info))
    .filter(
      ({ start }, index, all) => all.findIndex((other) => other.start === start) === index,
    );

/** Takes out a block with its keywords and the blank lines after it. */
const removeBlock = (src: Source, { block }: BlockInfo): TextChange => {
  const next = findIndexFrom(
    src.lines,
    lastTextLine(src, block) + 1,
    src.lines.length,
    (line) => !isBlank(line),
  );
  return {
    start: block.begin,
    end: next === -1 ? src.text.length : src.starts[next],
    text: "",
  };
};

/** Takes out the blocks that do not export their code. */
export const blockChanges = (doc: BabelDocument): TextChange[] =>
  blocksThatExport(doc, "results", "none").map((info) => removeBlock(doc.src, info));
