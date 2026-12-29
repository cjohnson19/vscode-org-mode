import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { TextDocument, Uri, workspace } from "vscode";
import { Config } from "./core/config";
import { OrgData } from "./core/element-types";
import { FileSettings, configuredTodo, fileSettings } from "./core/file-settings";
import { matchAll } from "./core/iterate";
import { parseOrg } from "./core/parse";
import { Source, createSource } from "./core/source";
import { KeywordLine, keywordLines, todoKeywordsOf } from "./core/todo-keywords";
import { flattenElements } from "./core/traverse";

export interface ParsedDocument {
  src: Source;
  tree: OrgData;
  settings: FileSettings;
}

interface SetupFiles {
  lines: KeywordLine[];
  /** The files read, each with its modification time, to notice when one changes. */
  stamps: string[];
}

interface CacheEntry {
  version: number;
  configKey: string;
  setupFiles: string[];
  parsed: ParsedDocument;
}

const cache = new WeakMap<TextDocument, CacheEntry>();

/** The settings a parse depends on; a change to any of them makes a cached parse stale. */
const PARSE_SETTINGS = [
  "todoKeywords",
  "priorityHighest",
  "priorityLowest",
  "priorityDefault",
];

const SETUPFILE = /^[ \t]*#\+SETUPFILE:[ \t]*(.+?)[ \t]*$/gim;
const NO_SETUP: SetupFiles = { lines: [], stamps: [] };

/** The `org.*` settings as they apply to the file at `scope`. */
export const editorConfig = (scope?: Uri): Config => ({
  get: <T>(key: string, fallback: T): T =>
    workspace.getConfiguration("org", scope).get<T>(key) ?? fallback,
});

const stamp = (file: string): string => {
  try {
    return `${file}@${fs.statSync(file).mtimeMs}`;
  } catch {
    return `${file}@missing`;
  }
};

const setupPath = (value: string, directory: string | undefined): string | undefined => {
  const name = value.replace(/^"(.*)"$/, "$1");
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(name)) return undefined;
  const expanded = name.startsWith("~/") ? path.join(os.homedir(), name.slice(2)) : name;
  if (path.isAbsolute(expanded)) return expanded;
  return directory === undefined ? undefined : path.resolve(directory, expanded);
};

/**
 * The keyword lines of the local files `text` names in `#+SETUPFILE:` lines,
 * and of the files those name in turn. Remote setup files are not fetched.
 */
function readSetupFiles(text: string, directory: string | undefined, seen: string[]): SetupFiles {
  if (!/#\+SETUPFILE:/i.test(text)) return NO_SETUP;
  return matchAll(SETUPFILE, text)
    .map((match) => setupPath(match[1], directory))
    .filter((file): file is string => file !== undefined && !seen.includes(file))
    .reduce<SetupFiles>((acc, file) => {
      try {
        const content = fs.readFileSync(file, "utf8");
        const nested = readSetupFiles(content, path.dirname(file), [...seen, file]);
        return {
          lines: [
            ...acc.lines,
            ...nested.lines,
            ...keywordLines(flattenElements(parseOrg(content))),
          ],
          stamps: [...acc.stamps, stamp(file), ...nested.stamps],
        };
      } catch {
        return { ...acc, stamps: [...acc.stamps, stamp(file)] };
      }
    }, NO_SETUP);
}

const directoryOf = (uri: Uri | undefined): string | undefined =>
  uri?.scheme === "file" ? path.dirname(uri.fsPath) : undefined;

function parseWithSetup(text: string, config: Config, uri?: Uri) {
  const setup = readSetupFiles(text, directoryOf(uri), []);
  const tree = parseOrg(text, {
    todoKeywords: todoKeywordsOf(configuredTodo(config)),
    setupLines: setup.lines,
  });
  return {
    setupFiles: setup.stamps,
    parsed: {
      src: createSource(text),
      tree,
      settings: fileSettings(tree, config, setup.lines),
    },
  };
}

/** Parses Org text with the editor's settings, as every feature should read it. */
export const parseText = (text: string, config: Config, uri?: Uri): ParsedDocument =>
  parseWithSetup(text, config, uri).parsed;

const unchanged = (setupFiles: string[]): boolean =>
  setupFiles.every((entry) => stamp(entry.slice(0, entry.lastIndexOf("@"))) === entry);

/** The parse of `document` as it stands now, shared by every feature. */
export function parsedDocument(document: TextDocument): ParsedDocument {
  const config = editorConfig(document.uri);
  const configKey = JSON.stringify(
    PARSE_SETTINGS.map((key) => config.get<unknown>(key, null)),
  );
  const cached = cache.get(document);
  if (
    cached?.version === document.version &&
    cached.configKey === configKey &&
    unchanged(cached.setupFiles)
  ) {
    return cached.parsed;
  }
  const { parsed, setupFiles } = parseWithSetup(document.getText(), config, document.uri);
  cache.set(document, { version: document.version, configKey, setupFiles, parsed });
  return parsed;
}
