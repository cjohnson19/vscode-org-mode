import { ExportError, Info, mapNodes } from "./data";
import { ExportNode } from "./tree";

const isDefinition = (node: ExportNode): boolean =>
  node.type === "footnote-definition" ||
  (node.type === "footnote-reference" && node.inline);

const definitions = new WeakMap<ExportNode, Map<string, ExportNode>>();

const labeled = (info: Info): Map<string, ExportNode> => {
  const known = definitions.get(info.tree);
  if (known) return known;
  const found = new Map(
    mapNodes(info.tree, info)
      .filter((node) => node.label !== null && isDefinition(node))
      .map((node): [string, ExportNode] => [node.label ?? "", node]),
  );
  definitions.set(info.tree, found);
  return found;
};

/** `org-export-get-footnote-definition`: the contents a reference stands for. */
export const footnoteDefinition = (reference: ExportNode, info: Info): ExportNode[] => {
  if (reference.label === null) return reference.children;
  const definition = labeled(info).get(reference.label);
  if (definition === undefined) {
    throw new ExportError(`Definition not found for footnote ${reference.label}`);
  }
  return definition.children;
};

const references = (
  nodes: ExportNode[],
  info: Info,
  into: (node: ExportNode) => boolean,
): ExportNode[] =>
  nodes.flatMap((node) => {
    if (info.ignored.has(node)) return [];
    const inside = into(node)
      ? references([...node.secondary, ...node.children], info, into)
      : [];
    return node.type === "footnote-reference" ? [node, ...inside] : inside;
  });

const sequences = new WeakMap<ExportNode, ExportNode[]>();

/**
 * Every footnote reference in the order `org-export--footnote-reference-map`
 * visits them: through the document, entering a definition right after the
 * first reference to it.
 */
const referenceSequence = (info: Info): ExportNode[] => {
  const known = sequences.get(info.tree);
  if (known) return known;
  const seen = new Set<string>();
  const outsideDefinitions = (node: ExportNode): boolean =>
    node.type !== "footnote-definition";
  const visit = (nodes: ExportNode[]): ExportNode[] =>
    references(nodes, info, outsideDefinitions).flatMap((reference) => {
      const { label } = reference;
      if (label !== null && seen.has(label)) return [reference];
      if (label !== null) seen.add(label);
      return reference.inline
        ? [reference]
        : [reference, ...visit(footnoteDefinition(reference, info))];
    });
  const sequence = visit([info.tree]);
  sequences.set(info.tree, sequence);
  return sequence;
};

/** The first reference to each footnote, in numbering order. */
const numbered = (info: Info): ExportNode[] => {
  const seen = new Set<string>();
  return referenceSequence(info).filter((reference) => {
    if (reference.label === null) return true;
    if (seen.has(reference.label)) return false;
    seen.add(reference.label);
    return true;
  });
};

export interface NumberedFootnote {
  number: number;
  label: string | null;
  definition: ExportNode[];
}

/** `org-export-collect-footnote-definitions`. */
export const collectFootnotes = (info: Info): NumberedFootnote[] =>
  numbered(info).map((reference, index) => ({
    number: index + 1,
    label: reference.label,
    definition: footnoteDefinition(reference, info),
  }));

/** `org-export-get-footnote-number`. */
export const footnoteNumber = (footnote: ExportNode, info: Info): number =>
  numbered(info).findIndex((reference) =>
    footnote.label === null
      ? reference === footnote
      : reference.label === footnote.label,
  ) + 1;

/** `org-export-footnote-first-reference-p`. */
export const isFirstReference = (reference: ExportNode, info: Info): boolean =>
  reference.label === null ||
  referenceSequence(info).find((other) => other.label === reference.label) ===
    reference;
