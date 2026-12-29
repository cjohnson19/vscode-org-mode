import { TextDocument, workspace } from "vscode";
import { OrgData } from "./core/element-types";
import { parseOrg } from "./core/parse";
import { Source, createSource } from "./core/source";
import { TodoKeywords } from "./core/todo-keywords";

export interface ParsedDocument {
  src: Source;
  tree: OrgData;
}

interface CacheEntry {
  version: number;
  keywords: string;
  parsed: ParsedDocument;
}

const cache = new WeakMap<TextDocument, CacheEntry>();

/**
 * `org.todoKeywords` read as Org reads a `#+TODO:` line that has no `|`: the
 * last word is the done state.
 */
const todoKeywords = (words: string[]): TodoKeywords => ({
  active: words.slice(0, -1),
  done: words.slice(-1),
});

/** The parse of `document` as it stands now, shared by every feature. */
export function parsedDocument(document: TextDocument): ParsedDocument {
  const words =
    workspace.getConfiguration("org").get<string[]>("todoKeywords") ?? [];
  const keywords = JSON.stringify(words);
  const cached = cache.get(document);
  if (cached?.version === document.version && cached.keywords === keywords) {
    return cached.parsed;
  }
  const text = document.getText();
  const parsed = {
    src: createSource(text),
    tree: parseOrg(text, { todoKeywords: todoKeywords(words) }),
  };
  cache.set(document, { version: document.version, keywords, parsed });
  return parsed;
}
