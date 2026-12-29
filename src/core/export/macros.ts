import { TextChange, applyChanges, shiftOffset } from "../edit";
import { Keyword, NodeProperty, OrgData, OrgElement } from "../element-types";
import { headlineAt, propertyValue } from "../entry";
import { iterate } from "../iterate";
import { documentObjects } from "../object-contents";
import { Macro } from "../object-types";
import { flattenObjects, parseObjects } from "../objects";
import { Source, createSource, lineAt } from "../source";
import { LocalDateTime, parseTimestamp } from "../timestamp";
import { flattenElements } from "../traverse";
import { ExportError } from "./data";
import { formatTimeString } from "./time-format";

export interface MacroSettings {
  now: LocalDateTime;
  file: { name: string; modified: LocalDateTime | null } | null;
  /** Keywords whose values hold Org markup, where macros are expanded too. */
  parsedKeywords: string[];
  parse: (text: string) => OrgData;
}

interface Document {
  src: Source;
  tree: OrgData;
}

type Template = string | ((args: string[], at: number, document: Document) => string);

const keywordValues = (tree: OrgData, key: string): string[] =>
  flattenElements(tree)
    .filter((element): element is Keyword => element.type === "keyword" && element.key === key)
    .map((keyword) => keyword.value);

const collected = (tree: OrgData, key: string): string | null => {
  const values = keywordValues(tree, key);
  return values.length > 0 ? values.join(" ").trim() : null;
};

/** `org-macro--find-date`: a lone timestamp can be formatted by the macro's argument. */
const dateTemplate = (tree: OrgData): Template | null => {
  const value = keywordValues(tree, "DATE")[0];
  if (value === undefined) return null;
  const stamp = parseTimestamp(value.trim());
  return stamp === null
    ? value
    : ([format]) =>
        format !== undefined && format.trim() !== ""
          ? formatTimeString(format, { hour: 0, minute: 0, ...stamp.date, ...stamp.time })
          : value;
};

const normalize = (text: string): string => text.split(/\s+/).filter(Boolean).join(" ").toLowerCase();

const propertyAt = (
  { src, tree }: Document,
  key: string,
  location: string | undefined,
  at: number,
): string => {
  if (location === undefined || location.trim() === "") {
    return propertyValue(headlineAt(src, tree, at) ?? tree, key) ?? "";
  }
  const wanted = location.trim();
  const headline = flattenElements(tree).find(
    (element) =>
      element.type === "headline" &&
      (wanted.startsWith("#")
        ? propertyValue(element, "CUSTOM_ID") === wanted.slice(1)
        : normalize(element.rawValue) === normalize(wanted.replace(/^\*/, ""))),
  );
  if (headline === undefined || headline.type !== "headline") {
    throw new ExportError(`Macro property failed: cannot find location ${location}`);
  }
  return propertyValue(headline, key) ?? "";
};

/** `org-macro--counter-increment`, with the counters in `counters`. */
const count = (counters: Map<string, number>, name = "", action = ""): string => {
  const key = name.trim();
  const step = action.trim();
  if (step === "-") return String(counters.get(key) ?? 1);
  const value =
    step === "" ? (counters.get(key) ?? 0) + 1 : /^[0-9]+$/.test(step) ? Number(step) : 1;
  counters.set(key, value);
  return String(value);
};

/**
 * `org-macro-initialize-templates`: the document's own macros, where the
 * first definition of a name wins, then the ones Org provides.
 */
const templates = (
  tree: OrgData,
  settings: MacroSettings,
  counters: Map<string, number>,
): Map<string, Template> => {
  const own = keywordValues(tree, "MACRO").flatMap((value): Array<[string, Template]> => {
    const match = /^(\S+)[ \t]*/.exec(value);
    return match ? [[match[1].toLowerCase(), value.slice(match[0].length)]] : [];
  });
  const fromKeywords: Array<[string, Template | null]> = [
    ["author", collected(tree, "AUTHOR")],
    ["email", keywordValues(tree, "EMAIL")[0] ?? null],
    ["title", collected(tree, "TITLE")],
    ["date", dateTemplate(tree)],
  ];
  const modified = settings.file?.modified;
  const provided: Array<[string, Template]> = [
    ...(settings.file
      ? ([["input-file", settings.file.name]] as Array<[string, Template]>)
      : []),
    ...(modified
      ? ([
          ["modification-time", ([format = ""]) => formatTimeString(format, modified)],
        ] as Array<[string, Template]>)
      : []),
    ["keyword", ([key = ""]) => collected(tree, key.trim().toUpperCase()) ?? ""],
    ["n", ([name, action]) => count(counters, name, action)],
    ["property", ([key = "", location], at, document) =>
      propertyAt(document, key.trim(), location, at)],
    ["time", ([format = ""]) => formatTimeString(format, settings.now)],
    ["results", "$1"],
  ];
  const table = new Map<string, Template>();
  [...provided].reverse().forEach(([name, template]) => table.set(name, template));
  [...own].reverse().forEach(([name, template]) => table.set(name, template));
  fromKeywords.forEach(([name, template]) => {
    if (template !== null || !table.has(name)) table.set(name, template ?? "");
  });
  return table;
};

const macrosOf = (text: string, offset: number): Macro[] =>
  flattenObjects(parseObjects(text, ["macro"], { offset })).filter(
    (object): object is Macro => object.type === "macro",
  );

const CAPTION = /^[ \t]*#\+CAPTION(?:\[.*\])?:/i;

const lineMacros = (src: Source, from: number, to: number, pattern: RegExp): Macro[] =>
  src.lines
    .slice(from, to)
    .flatMap((line, index) =>
      pattern.test(line) ? macrosOf(line, src.starts[from + index]) : [],
    );

const isExportProperty = (element: OrgElement, keys: string[]): element is NodeProperty =>
  element.type === "node-property" &&
  keys.some((key) => new RegExp(`^EXPORT_${key}\\+?$`, "i").test(element.key));

/** The macros `org-macro-replace-all` would find, in the order of the text. */
const findMacros = ({ src, tree }: Document, settings: MacroSettings): Macro[] => {
  const inText = documentObjects(src, tree).filter(
    (object): object is Macro => object.type === "macro",
  );
  const inLines = flattenElements(tree).flatMap((element) => {
    const first = lineAt(src, element.begin);
    if (
      (element.type === "keyword" && settings.parsedKeywords.includes(element.key)) ||
      isExportProperty(element, settings.parsedKeywords)
    ) {
      return lineMacros(src, first, first + 1, /./);
    }
    return lineMacros(src, first, lineAt(src, element.postAffiliated), CAPTION);
  });
  return [...inText, ...inLines].sort((a, b) => a.begin - b.begin);
};

const expand = (
  macro: Macro,
  table: Map<string, Template>,
  document: Document,
): string => {
  const template = table.get(macro.key.toLowerCase());
  if (template === undefined) {
    throw new ExportError(`Undefined Org macro: ${macro.key}; aborting`);
  }
  if (typeof template !== "string") return template(macro.args, macro.begin, document);
  if (/^\(eval\b/.test(template)) {
    throw new ExportError(
      `Macro ${macro.key} is written in Emacs Lisp, which only Emacs can evaluate`,
    );
  }
  return template.replace(/\$([0-9]+)/g, (_whole, index: string) => macro.args[Number(index) - 1] ?? "");
};

const MAX_PASSES = 50;

export interface Expansion {
  text: string;
  /** Where an offset into the original text ended up. */
  shift: (offset: number) => number;
}

/**
 * `org-macro-replace-all`: replaces every macro call with its expansion, and
 * again while expansions bring in more macros.
 */
export const expandMacros = (text: string, settings: MacroSettings): Expansion => {
  const counters = new Map<string, number>();
  const first: Document = { src: createSource(text), tree: settings.parse(text) };
  const table = templates(first.tree, settings, counters);
  interface State {
    document: Document;
    passes: number;
    shift: (offset: number) => number;
  }
  const done = iterate<State>(
    { document: first, passes: 0, shift: (offset) => offset },
    ({ document, passes, shift }) => {
      const changes = findMacros(document, settings).map(
        (macro): TextChange => ({
          start: macro.begin,
          end: macro.end - macro.postBlank,
          text: expand(macro, table, document),
        }),
      );
      if (changes.length === 0) return undefined;
      if (passes >= MAX_PASSES) {
        throw new ExportError("Circular macro expansion");
      }
      const next = applyChanges(document.src.text, changes);
      return {
        document: { src: createSource(next), tree: settings.parse(next) },
        passes: passes + 1,
        shift: (offset) => shiftOffset(changes, shift(offset)),
      };
    },
  );
  return { text: done.document.src.text, shift: done.shift };
};
