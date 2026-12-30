import { matchAll } from "../iterate";
import { ExportNode, textNode } from "./tree";

/** A property list in order: key without its colon, then value or null. */
export type Plist = Array<[key: string, value: string | null]>;

const ATTRIBUTE_KEY = /(?:^|[ \t]+):([-a-zA-Z0-9_]+)(?=[ \t]|$)/g;

const prepare = (text: string): string | null => {
  const value = text.replace(/^[ \t]+/, "");
  if (value === "" || value === "nil") return null;
  const quotes = /^"("+)?"$/.exec(value);
  return quotes ? (quotes[1] ?? "") : value;
};

/** `org-export-read-attribute`: the `#+ATTR_BACKEND:` lines of a node as a plist. */
export const readAttribute = (node: ExportNode, backend: string): Plist => {
  const line = (node.attributes[backend] ?? []).join(" ");
  const keys = matchAll(ATTRIBUTE_KEY, line);
  return keys.map((match, index): [string, string | null] => [
    match[1],
    prepare(
      line.slice(
        match.index + match[0].length,
        index + 1 < keys.length ? keys[index + 1].index : line.length,
      ),
    ),
  ]);
};

export const plistGet = (plist: Plist, key: string): string | null =>
  [...plist].reverse().find(([name]) => name === key)?.[1] ?? null;

export const plistHas = (plist: Plist, key: string): boolean =>
  plist.some(([name]) => name === key);

/** `plist-put`: replaces the value in place or adds the pair at the end. */
export const plistPut = (plist: Plist, key: string, value: string | null): Plist =>
  plistHas(plist, key)
    ? plist.map(([name, old]): [string, string | null] => [name, name === key ? value : old])
    : [...plist, [key, value]];

/** `org-combine-plists`: later lists win. */
export const combinePlists = (...plists: Plist[]): Plist =>
  plists.reduce<Plist>(
    (acc, plist) => plist.reduce((merged, [key, value]) => plistPut(merged, key, value), acc),
    [],
  );

const captionLines = (lines: ExportNode[][]): ExportNode[] =>
  lines
    .filter((line) => line.length > 0)
    .reduce<ExportNode[]>(
      (acc, line) => (acc.length > 0 ? [...acc, textNode(" "), ...line] : line),
      [],
    );

/** `org-export-get-caption`: the caption lines in a row, a space between them. */
export const getCaption = (node: ExportNode): ExportNode[] => captionLines(node.caption);

/** The caption for a list of tables or listings: the short one where a line gives it. */
export const getListCaption = (node: ExportNode): ExportNode[] => {
  const short = captionLines(node.shortCaption);
  return short.length > 0 ? short : getCaption(node);
};
