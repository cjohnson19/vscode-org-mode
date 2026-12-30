import { BrokenLink, Info, mapNodes } from "./data";
import { footnoteNumber } from "./footnotes";
import { headlineNumber } from "./headlines";
import { ExportNode, NodeType, ancestors, flatten, isObject } from "./tree";

const words = (text: string): string[] => text.split(/[ \f\t\n\r\v]+/).filter(Boolean);

const cell = (kind: string, parts: string[]): string => `${kind}\u0000${parts.join(" ")}`;

const upcase = (parts: string[]): string[] => parts.map((part) => part.toUpperCase());

const STATISTICS_COOKIE = /\[[0-9]*(?:%|\/[0-9]*)\]/g;

/** `org-export-search-cells`: what a fuzzy link has to say to reach `node`. */
const searchCells = (node: ExportNode): string[] => {
  if (node.type === "headline") {
    const title = upcase(words(node.rawValue.replace(STATISTICS_COOKIE, " ")));
    return [cell("headline", title), cell("other", title)];
  }
  if (node.type === "target") return [cell("target", upcase(words(node.value)))];
  return node.name === null ? [] : [cell("other", words(node.name))];
};

/** `org-export-string-to-search-cell`. */
const linkCells = (path: string): string[] => {
  if (path.startsWith("*")) return [cell("headline", upcase(words(path.slice(1))))];
  if (path.startsWith("#")) return [cell("custom-id", [path.slice(1)])];
  const search = words(path);
  return [
    ...new Set([
      cell("target", search),
      cell("other", search),
      cell("target", upcase(search)),
      cell("other", upcase(search)),
    ]),
  ];
};

const destinations = new WeakMap<ExportNode, Map<string, ExportNode[]>>();

const destinationTable = (info: Info): Map<string, ExportNode[]> => {
  const known = destinations.get(info.tree);
  if (known) return known;
  const table = flatten(info.tree)
    .filter((node) => node.type === "target" || !isObject(node))
    .reduce((acc, node) => {
      searchCells(node).forEach((key) => acc.set(key, [node, ...(acc.get(key) ?? [])]));
      return acc;
    }, new Map<string, ExportNode[]>());
  destinations.set(info.tree, table);
  return table;
};

/**
 * `org-export-resolve-fuzzy-link`: a target, a named element or a headline.
 * Anything else wins over a headline with the same words.
 */
export const resolveFuzzyLink = (link: ExportNode, info: Info): ExportNode => {
  const table = destinationTable(info);
  const matches = linkCells(link.value).flatMap((key) => table.get(key) ?? []);
  if (matches.length === 0) throw new BrokenLink(link.value);
  return matches.find((node) => node.type !== "headline") ?? matches[0];
};

/** `org-export-resolve-id-link`: the headline with that `ID` or `CUSTOM_ID`. */
export const resolveIdLink = (link: ExportNode, info: Info): ExportNode => {
  const headline = mapNodes(info.tree, info).find(
    (node) =>
      node.type === "headline" &&
      (node.properties.ID === link.value || node.properties.CUSTOM_ID === link.value),
  );
  if (headline === undefined) throw new BrokenLink(link.value);
  return headline;
};

const cleanWhitespace = (text: string): string => words(text).join(" ").toLowerCase();

/** `org-export-resolve-radio-link`. */
export const resolveRadioLink = (link: ExportNode, info: Info): ExportNode | null =>
  mapNodes(info.tree, info).find(
    (node) =>
      node.type === "radio-target" &&
      cleanWhitespace(node.value) === cleanWhitespace(link.value),
  ) ?? null;

const hex = (value: number): string => {
  const digits = value.toString(16);
  return "0".repeat(Math.max(7 - digits.length, 0)) + digits;
};

/**
 * `org-export-get-reference`: an id for `node`, the same on every call. Emacs
 * draws them at random; these count up, so exporting twice gives one result.
 */
export const getReference = (node: ExportNode, info: Info): string => {
  const known = info.references.get(node);
  if (known) return known;
  const reference = `org${hex(info.references.size + 1)}`;
  info.references.set(node, reference);
  return reference;
};

export type ImageRules = Array<[type: string, path: RegExp]>;

/** `org-export-inline-image-p`. */
export const isInlineImage = (link: ExportNode, rules: ImageRules): boolean =>
  link.children.length === 0 &&
  rules.some(([type, path]) => link.key === type && path.test(link.value));

/** `expand-file-name` for a path from the root or from `~`; any other stays as it is. */
export const expandAbsolute = (name: string, info: Info): string => {
  const path =
    info.home === null ? name : name.replace(/^~(?=\/|$)/, info.home.replace(/\\/g, "/"));
  if (!path.startsWith("/")) return path;
  const parts = path.split("/").reduce<string[]>((kept, part, index, all) => {
    const last = index === all.length - 1;
    if (part === "..") return kept.slice(0, -1);
    return part === "." || (part === "" && !last) ? kept : [...kept, part];
  }, []);
  return `/${parts.join("/")}`;
};

/** `org-export-file-uri`. */
export const fileUri = (name: string, info: Info): string => {
  if (name.startsWith("//")) return `file:${name}`;
  const path = expandAbsolute(name, info);
  if (path.startsWith("/")) return `file://${path}`;
  return /^[A-Za-z]:\//.test(path) && path !== name ? `file:///${path}` : path;
};

/** The number of a list item among its siblings, counters included. */
export const itemNumber = (item: ExportNode): number => {
  const all = item.parent?.children ?? [item];
  const before = all.slice(0, all.indexOf(item) + 1).reverse();
  const counted = before.findIndex((other) => other.counter !== null);
  return counted === -1 ? before.length : (before[counted].counter ?? 0) + counted;
};

export type OrdinalPredicate = (node: ExportNode, info: Info) => boolean;

/**
 * `org-export-get-ordinal`: the number of a headline, item or footnote, or the
 * rank of `node` among the nodes of its type that pass `predicate`. Null when
 * the node itself does not pass.
 */
export const getOrdinal = (
  node: ExportNode,
  info: Info,
  types: NodeType[] = [],
  predicate: OrdinalPredicate | null = null,
): number | number[] | null => {
  const counted =
    node.type === "target"
      ? ancestors(node).find((ancestor) =>
          ["footnote-definition", "footnote-reference", "headline", "item", "table"].includes(
            ancestor.type,
          ),
        )
      : node;
  if (counted === undefined) return null;
  if (counted.type === "headline") return headlineNumber(counted, info);
  if (counted.type === "item") {
    return [counted, ...ancestors(counted)]
      .filter((ancestor) => ancestor.type === "item")
      .map(itemNumber)
      .reverse();
  }
  if (counted.type === "footnote-definition" || counted.type === "footnote-reference") {
    return footnoteNumber(counted, info);
  }
  if (predicate !== null && !predicate(counted, info)) return null;
  const kinds = [counted.type, ...types];
  const peers = mapNodes(info.tree, info).filter(
    (other) => kinds.includes(other.type) && (predicate === null || predicate(other, info)),
  );
  return peers.indexOf(counted) + 1;
};
