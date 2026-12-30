import { Backend, BrokenLink, ExportError, Info, exportData, exportDataWith } from "./data";
import { resolveFuzzyLink, resolveIdLink } from "./links";
import { ExportNode, flatten, parseSecondary, textNode } from "./tree";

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
  /** The link to the headline whose headlines are listed, which wins over `local`. */
  target: string | null;
}

/** What a `#+TOC: headlines` line asks for; null for a line that lists something else. */
export const headlinesToc = (value: string): HeadlinesToc | null => {
  if (!/\bheadlines\b/i.test(value)) return null;
  const depth = /\b[0-9]+\b/.exec(value);
  const target = /:target +(".+?"|[^ \f\t\n\r\v]+)/i.exec(value);
  return {
    depth: depth ? Number(depth[0]) : null,
    local: /\blocal\b/i.test(value),
    target: target && target[1].replace(/^"(.*)"$/, "$1"),
  };
};

/**
 * `org-export-resolve-link` for a link given by its path. A target that is
 * not there aborts the export whatever `broken-links` says.
 */
const resolvePath = (path: string, info: Info): ExportNode => {
  const unresolved = (at: string): ExportError =>
    new ExportError(`Unable to resolve link; aborting: ${JSON.stringify(at)}`);
  const link = parseSecondary(`[[${path}]]`, "keyword")
    .flatMap(flatten)
    .find((node) => node.type === "link");
  if (link === undefined || !["custom-id", "id", "fuzzy"].includes(link.key)) {
    throw unresolved(link?.value ?? path);
  }
  try {
    return link.key === "fuzzy" ? resolveFuzzyLink(link, info) : resolveIdLink(link, info);
  } catch (error) {
    throw error instanceof BrokenLink ? unresolved(error.path) : error;
  }
};

/** What a `#+TOC: headlines` line limits its list to; null for the whole document. */
export const tocScope = (
  toc: HeadlinesToc,
  keyword: ExportNode,
  info: Info,
): ExportNode | null => {
  if (toc.target !== null) return resolvePath(toc.target, info);
  return toc.local ? keyword : null;
};
