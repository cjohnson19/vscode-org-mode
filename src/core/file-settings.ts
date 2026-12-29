import { Config } from "./config";
import { OrgData } from "./element-types";
import {
  KeywordLine,
  TodoSettings,
  keywordLines,
  todoKeywordLines,
  todoSettings,
} from "./todo-keywords";
import { flattenElements } from "./traverse";

export interface TagSetting {
  name: string;
  /** The selection key from `name(k)`. */
  fastKey: string | null;
}

export interface Priorities {
  highest: string;
  lowest: string;
  default: string;
}

/** What a file's `#+KEYWORD:` lines set, over the editor's settings. */
export interface FileSettings {
  todo: TodoSettings;
  /** `#+TAGS:` names, group markers left out. */
  tags: TagSetting[];
  filetags: string[];
  priorities: Priorities;
  /** `#+STARTUP:` words. */
  startup: string[];
  /** `#+PROPERTY:` values, which every entry inherits. */
  properties: Record<string, string>;
  category: string | null;
  /** `#+ARCHIVE:` location. */
  archive: string | null;
  /** `#+LINK:` abbreviations. */
  links: Record<string, string>;
  /** Every keyword line by upper-case key, values in document order. */
  keywords: Record<string, string[]>;
}

/** `org.todoKeywords` read as the words of a `#+TODO:` line. */
export const configuredTodo = (config: Config): TodoSettings =>
  todoSettings([
    {
      key: "TODO",
      value: config.get<string[]>("todoKeywords", ["TODO", "DONE"]).join(" "),
    },
  ]);

const words = (values: string[]): string[] =>
  values.flatMap((value) => value.split(/\s+/).filter(Boolean));

const TAG_WORD = /^([\p{L}\p{M}\p{Nd}\p{Nl}_@#%]+)(?:\((.)\))?$/u;

const tagSettings = (values: string[]): TagSetting[] =>
  words(values).flatMap((word) => {
    const match = TAG_WORD.exec(word);
    return match ? [{ name: match[1], fastKey: match[2] ?? null }] : [];
  });

const priorities = (values: string[], config: Config): Priorities => {
  const [highest, lowest, standard] = words(values.slice(-1));
  return {
    highest: highest ?? config.get("priorityHighest", "A"),
    lowest: lowest ?? config.get("priorityLowest", "C"),
    default: standard ?? config.get("priorityDefault", "B"),
  };
};

/** `#+PROPERTY: key value` lines; `key+` appends to what the key holds. */
const properties = (values: string[]): Record<string, string> =>
  values.reduce<Record<string, string>>((acc, value) => {
    const match = /^(\S+)[ \t]+(.*)$/.exec(value.trim());
    if (match === null) return acc;
    const [, key, text] = match;
    const name = key.endsWith("+") ? key.slice(0, -1) : key;
    const appended =
      key.endsWith("+") && name in acc ? `${acc[name]} ${text}` : text;
    return { ...acc, [name]: appended };
  }, {});

const linkAbbreviations = (values: string[]): Record<string, string> =>
  values.reduce<Record<string, string>>((acc, value) => {
    const match = /^(\S+)[ \t]+(.+)$/.exec(value.trim());
    return match ? { ...acc, [match[1]]: match[2] } : acc;
  }, {});

/**
 * The settings of a parsed file. `setupLines` are the keyword lines of its
 * `#+SETUPFILE:` files, which Org reads as if they stood in the file itself.
 */
export function fileSettings(
  tree: OrgData,
  config: Config,
  setupLines: KeywordLine[] = [],
): FileSettings {
  const lines = [...setupLines, ...keywordLines(flattenElements(tree))];
  const keywords = lines.reduce<Record<string, string[]>>(
    (acc, { key, value }) => ({ ...acc, [key]: [...(acc[key] ?? []), value] }),
    {},
  );
  const valuesOf = (key: string): string[] => keywords[key] ?? [];
  const todoLines = todoKeywordLines(lines);
  return {
    todo: todoLines.length > 0 ? todoSettings(todoLines) : configuredTodo(config),
    tags: tagSettings(valuesOf("TAGS")),
    filetags: valuesOf("FILETAGS").flatMap((value) =>
      value.split(":").filter(Boolean),
    ),
    priorities: priorities(valuesOf("PRIORITIES"), config),
    startup: words(valuesOf("STARTUP")),
    properties: properties(valuesOf("PROPERTY")),
    category: valuesOf("CATEGORY")[0] ?? null,
    archive: valuesOf("ARCHIVE")[0] ?? null,
    links: linkAbbreviations(valuesOf("LINK")),
    keywords,
  };
}
