import { fillString, translated } from "./ascii-text";
import { coderefFormat, resolveCoderef } from "./code";
import { BrokenLink, Info, Transcoder, exportData } from "./data";
import { headlineNumber } from "./headlines";
import { getOrdinal, resolveFuzzyLink, resolveIdLink } from "./links";
import { isOn } from "./options";
import { isBlank, trim } from "./strings";
import { ExportNode, ancestors, isObject } from "./tree";

const INTERNAL = ["custom-id", "fuzzy", "id"];
const DOI_SERVER = "https://doi.org/";

const hasCaption = (node: ExportNode): boolean => node.caption.length > 0;

/**
 * `node` and the links under it, those of titles and captions too, without
 * going into a headline: what `org-ascii--unique-links` maps over.
 */
const linksUnder = (node: ExportNode, info: Info): ExportNode[] =>
  info.ignored.has(node)
    ? []
    : [
        ...(node.type === "link" ? [node] : []),
        ...[
          ...node.secondary,
          ...(isObject(node) ? [] : node.caption.flat()),
          ...(node.type === "headline" ? [] : node.children),
        ].flatMap((child) => linksUnder(child, info)),
      ];

const footprint = (link: ExportNode): string =>
  `${link.rawLink}\u0000${
    link.children.length === 0 ? "" : trim(link.rawValue).replace(/[ \r\t\n]+/g, " ")
  }`;

/**
 * `org-ascii--unique-links`: the links of a section, or of the title and the
 * first part of a headline, that were written out, each destination and
 * description once.
 */
export const uniqueLinks = (element: ExportNode, info: Info): ExportNode[] => {
  const roots =
    element.type === "section" ? [element] : [...element.secondary, ...element.children.slice(0, 1)];
  return roots
    .flatMap((root) => linksUnder(root, info))
    .filter((link) => !isBlank(info.exported.get(link) ?? null))
    .filter(
      (link, index, all) =>
        all.findIndex((other) => footprint(other) === footprint(link)) === index,
    );
};

const sectionNumber = (headline: ExportNode, number: string | null, info: Info): string =>
  translated("See section %s", info).replace(
    "%s",
    () => number ?? exportData(headline.secondary, info),
  );

const shown = (number: number | number[]): string =>
  Array.isArray(number) ? `(${number.join(" ")})` : String(number);

/** `org-ascii--describe-datum`: where a link inside the document leads, in words. */
export const describeDatum = (datum: ExportNode, info: Info): string => {
  if (datum.type === "headline") {
    return sectionNumber(datum, headlineNumber(datum, info)?.join(".") ?? null, info);
  }
  const number = getOrdinal(datum, info, [], hasCaption);
  const enumerable = [datum, ...ancestors(datum)].find(({ type }) =>
    ["headline", "paragraph", "src-block", "table"].includes(type),
  );
  if (enumerable?.type === "headline") {
    const numbered = headlineNumber(enumerable, info) !== null && number !== null;
    return sectionNumber(
      enumerable,
      numbered ? (Array.isArray(number) ? number.join(".") : String(number)) : null,
      info,
    );
  }
  const kinds: Record<string, string> = {
    paragraph: "See figure %s",
    "src-block": "See listing %s",
    table: "See table %s",
  };
  const kind = enumerable === undefined ? undefined : kinds[enumerable.type];
  return number === null || kind === undefined
    ? translated("Unknown reference", info)
    : translated(kind, info).replace("%s", shown(number));
};

const resolve = (link: ExportNode, info: Info): ExportNode =>
  link.key === "fuzzy" ? resolveFuzzyLink(link, info) : resolveIdLink(link, info);

const resolved = (link: ExportNode, info: Info): ExportNode | null => {
  try {
    return resolve(link, info);
  } catch (error) {
    if (error instanceof BrokenLink) return null;
    throw error;
  }
};

/** The note about one link, or null for a link that needs none. */
const describeLink = (link: ExportNode, width: number, info: Info): string | null => {
  if (["coderef", "radio", "doi"].includes(link.key) || link.children.length === 0) return null;
  const anchor = exportData(link.children, info);
  if (!INTERNAL.includes(link.key)) {
    return fillString(`[${anchor}] <${link.rawLink}>`, width, info);
  }
  const destination = resolved(link, info);
  return destination === null
    ? null
    : fillString(`[${anchor}] ${describeDatum(destination, info)}`, width, info);
};

/** `org-ascii--describe-links`: the notes that say where described links lead. */
export const describeLinks = (links: ExportNode[], width: number, info: Info): string =>
  links
    .map((link) => describeLink(link, width, info))
    .filter((note): note is string => note !== null)
    .map((note) => `${note}\n\n`)
    .join("");

const described = (description: string, target: string, info: Info): string =>
  isOn(info.options.asciiLinksToNotes) ? `[${description}]` : `[${description}] (${target})`;

const internalLink = (link: ExportNode, description: string | null, info: Info): string => {
  const destination = resolve(link, info);
  if (description !== null) {
    return isOn(info.options.asciiLinksToNotes)
      ? `[${description}]`
      : `[${description}] (${describeDatum(destination, info)})`;
  }
  if (destination.type === "headline") {
    return (
      headlineNumber(destination, info)?.join(".") ?? exportData(destination.secondary, info)
    );
  }
  const number = getOrdinal(destination, info, [], hasCaption);
  if (number === null) return "???";
  return Array.isArray(number) ? number.join(".") : String(number);
};

/** `org-ascii-link`. */
export const link: Transcoder = (node, description, info) => {
  if (node.key === "doi") {
    // `org-link-doi-export`, which Org calls before its own rules.
    const uri = `${DOI_SERVER}${node.value}`;
    return description === null ? `<${uri}>` : described(description, `<${uri}>`, info);
  }
  if (node.key === "coderef") {
    return coderefFormat(node.value, description).replace("%s", resolveCoderef(node.value, info));
  }
  if (node.key === "radio") return description;
  if (INTERNAL.includes(node.key)) return internalLink(node, description, info);
  return description === null || isBlank(description)
    ? `<${node.rawLink}>`
    : described(description, `<${node.rawLink}>`, info);
};
