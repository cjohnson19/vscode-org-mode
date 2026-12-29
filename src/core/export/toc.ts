import { Backend, Info, exportData, exportDataWith } from "./data";
import { ExportNode, parseSecondary, textNode } from "./tree";

/**
 * The transcoders `org-export-toc-entry-backend` adds: an entry has no
 * footnotes or targets, and its links are their text.
 */
const TOC_ENTRY_TRANSCODERS: Backend["transcoders"] = {
  "footnote-reference": () => null,
  link: (node, contents, info) => contents ?? exportData(textNode(node.rawLink), info),
  "radio-target": (_node, contents) => contents,
  target: () => null,
};

/** `org-export-get-alt-title`: the `ALT_TITLE` of a headline, or its title. */
export const altTitle = (headline: ExportNode): ExportNode[] => {
  const alternative = headline.properties.ALT_TITLE;
  return alternative === undefined
    ? headline.secondary
    : parseSecondary(alternative, "headline");
};

/** The title of a headline as a table of contents shows it. */
export const tocEntryTitle = (headline: ExportNode, info: Info): string =>
  exportDataWith(altTitle(headline), TOC_ENTRY_TRANSCODERS, info);

export interface HeadlinesToc {
  depth: number | null;
  /** True for the headlines under the one the keyword is in. */
  local: boolean;
}

/** What a `#+TOC: headlines` line asks for; null for a line that lists something else. */
export const headlinesToc = (value: string): HeadlinesToc | null => {
  if (!/\bheadlines\b/i.test(value)) return null;
  const depth = /\b[0-9]+\b/.exec(value);
  return { depth: depth ? Number(depth[0]) : null, local: /\blocal\b/i.test(value) };
};
