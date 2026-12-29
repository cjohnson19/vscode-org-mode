import { TextChange } from "../edit";
import { Keyword, OrgData } from "../element-types";
import { createSource, lineAt } from "../source";
import { flattenElements } from "../traverse";

export interface SetupFile {
  /** The file as resolved, for the setup files it names in turn. */
  path: string;
  text: string;
}

/**
 * Reads the file a `#+SETUPFILE:` line names, as written there. `relativeTo`
 * is the setup file the line is in, or null for the exported document. Null
 * when the file cannot be read: Org skips such a line.
 */
export type SetupReader = (name: string, relativeTo: string | null) => SetupFile | null;

/** Keywords that stand for content, which a setup file does not contribute. */
const CONTENT_KEYWORDS = new Set(["HTML", "TOC", "INCLUDE"]);

const keywordsOf = (tree: OrgData): Keyword[] =>
  flattenElements(tree).filter((element): element is Keyword => element.type === "keyword");

const fileNamed = (keyword: Keyword): string =>
  keyword.value.trim().replace(/^"(.*)"$/, "$1");

/** The keyword lines the setup file of `keyword` stands for, with those of the files it names. */
const setupLines = (
  keyword: Keyword,
  parse: (text: string) => OrgData,
  read: SetupReader,
  relativeTo: string | null,
  seen: string[],
): string[] => {
  const file = read(fileNamed(keyword), relativeTo);
  if (file === null || seen.includes(file.path)) return [];
  return keywordsOf(parse(file.text.replace(/\r\n/g, "\n"))).flatMap((inner) => {
    if (inner.key.toUpperCase() === "SETUPFILE") {
      return setupLines(inner, parse, read, file.path, [...seen, file.path]);
    }
    return CONTENT_KEYWORDS.has(inner.key.toUpperCase())
      ? []
      : [`#+${inner.key}: ${inner.value}`];
  });
};

/**
 * Puts the settings of every `#+SETUPFILE:` before its line, which is where
 * Org reads them: lines after it override them, lines before it do not. The
 * line itself stays, as the keyword it is in Org's parse tree.
 */
export const setupFileChanges = (
  text: string,
  parse: (text: string) => OrgData,
  read: SetupReader,
): TextChange[] => {
  const src = createSource(text);
  return keywordsOf(parse(text))
    .filter((keyword) => keyword.key.toUpperCase() === "SETUPFILE")
    .map((keyword) => {
      const start = src.starts[lineAt(src, keyword.begin)];
      return {
        start,
        end: start,
        text: setupLines(keyword, parse, read, null, [])
          .map((line) => `${line}\n`)
          .join(""),
      };
    });
};
