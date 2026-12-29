import {
  BabelDocument,
  BlockInfo,
  blockInfo,
  inSkippedHeading,
  namedSrcBlock,
  srcBlocks,
} from "./blocks";
import { Param, hasParam, paramText } from "./header-args";

export type NowebContext = "tangle" | "eval";

const ALLOWED: Record<NowebContext, string[]> = {
  tangle: ["yes", "tangle", "no-export", "strip-export", "strip-tangle"],
  eval: ["yes", "no-export", "strip-export", "eval", "strip-tangle"],
};

/** `org-babel-noweb-p`: whether `:noweb` asks for references to be expanded here. */
export const nowebAllowed = (params: Param[], context: NowebContext): boolean =>
  (paramText(params, "noweb") ?? "")
    .split(/\s+/)
    .some((word) => ALLOWED[context].includes(word));

/** `org-babel-noweb-wrap`: a `<<reference>>`. */
const REFERENCE = "<<([^ \\t\\n](?:.*?[^ \\t\\n])?)>>";

/** A reference with the text before it on its line, or since the last reference. */
const PREFIXED_REFERENCE = new RegExp(`(.*?)${REFERENCE}`, "g");

/** The body with its `<<references>>` taken out, as `:noweb strip-tangle` wants. */
export const stripNoweb = (body: string): string =>
  body.replace(new RegExp(REFERENCE, "g"), "");

/** A cycle of references never ends; Emacs runs out of stack on one. */
const MAX_DEPTH = 50;

export class NowebError extends Error {}

/**
 * `org-babel-expand-noweb-references`: each `<<name>>` in the block's body
 * becomes the body of the block of that name, or of every block whose
 * `:noweb-ref` is that name, with the text before the reference repeated in
 * front of each line. A name nothing answers to expands to nothing.
 */
export const expandNoweb = (
  doc: BabelDocument,
  info: BlockInfo,
  depth = 0,
): string => {
  if (depth > MAX_DEPTH) {
    throw new NowebError("Noweb references nest too deeply; is there a cycle?");
  }
  const body = (other: BlockInfo): string =>
    nowebAllowed(other.params, "eval")
      ? expandNoweb(doc, other, depth + 1)
      : other.body;
  const byNowebRef = (id: string): string => {
    const found = srcBlocks(doc.tree)
      .filter((block) => !inSkippedHeading(doc, block.begin))
      .map((block) => blockInfo(doc, block))
      .filter((other) => paramText(other.params, "noweb-ref") === id);
    return found
      .map((other, index) =>
        index === found.length - 1
          ? body(other)
          : body(other) + (paramText(other.params, "noweb-sep") ?? "\n"),
      )
      .join("");
  };
  const expansion = (id: string): string => {
    if (/\(.*\)/.test(id)) {
      throw new NowebError(
        `<<${id}>> asks for a block to be run, which noweb expansion here does not do`,
      );
    }
    const named = namedSrcBlock(doc, id);
    return named === null ? byNowebRef(id) : body(blockInfo(doc, named));
  };
  const prefixed =
    !hasParam(info.params, "noweb-prefix") ||
    !["no", "nil", null].includes(paramText(info.params, "noweb-prefix"));
  return info.body.replace(
    PREFIXED_REFERENCE,
    (_match, prefix: string, id: string) =>
      prefix +
      (prefixed
        ? expansion(id).split(/[\n\r]/).join(`\n${prefix}`)
        : expansion(id)),
  );
};
