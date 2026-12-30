import { matchAll, unfold } from "../iterate";

/**
 * A value read the way Emacs Lisp reads it: `nil` is false, `t` is true, and
 * symbols and strings are both strings.
 */
export type Lisp = boolean | number | string | Lisp[];

export type Options = Record<string, Lisp | null>;

/** How several lines of one keyword combine, as in `org-export-options-alist`. */
export type Behavior = "first" | "last" | "space" | "newline" | "split" | "parse";

export interface OptionSpec {
  property: string;
  /** The `#+KEYWORD:` that sets it. */
  keyword?: string;
  /** The `#+OPTIONS:` item that sets it. */
  item?: string;
  /** The `org.*` editor setting that sets it, where Org has a variable. */
  setting?: string;
  fallback: Lisp | null;
  behavior?: Behavior;
}

/** `org-export-creator-string`. */
export const CREATOR = "Emacs 30.2 (Org mode 9.7.11)";

export const item = (property: string, name: string, fallback: Lisp): OptionSpec => ({
  property,
  item: name,
  fallback,
});

export const keyword = (
  property: string,
  name: string,
  fallback: Lisp | null,
  behavior: Behavior = "first",
): OptionSpec => ({ property, keyword: name, fallback, behavior });

/** An option no line of a document sets: Org keeps it in a variable. */
export const variable = (
  property: string,
  fallback: Lisp | null,
  setting?: string,
): OptionSpec => ({ property, fallback, ...(setting === undefined ? {} : { setting }) });

export const CORE_OPTIONS: OptionSpec[] = [
  keyword("author", "AUTHOR", null, "parse"),
  keyword("creator", "CREATOR", CREATOR),
  keyword("date", "DATE", null, "parse"),
  keyword("email", "EMAIL", "", "last"),
  keyword("excludeTags", "EXCLUDE_TAGS", ["noexport"], "split"),
  keyword("language", "LANGUAGE", "en", "last"),
  keyword("selectTags", "SELECT_TAGS", ["export"], "split"),
  keyword("title", "TITLE", null, "parse"),
  item("headlineLevels", "H", 3),
  item("preserveBreaks", "\\n", false),
  item("sectionNumbers", "num", true),
  item("timeStampFile", "timestamp", true),
  item("withArchivedTrees", "arch", "headline"),
  item("withAuthor", "author", true),
  item("withBrokenLinks", "broken-links", false),
  item("withClocks", "c", false),
  item("withCreator", "creator", false),
  item("withDate", "date", true),
  item("withDrawers", "d", ["not", "LOGBOOK"]),
  item("withEmail", "email", false),
  item("withEmphasize", "*", true),
  item("withEntities", "e", true),
  item("withFixedWidth", ":", true),
  item("withFootnotes", "f", true),
  item("withInlinetasks", "inline", true),
  item("withLatex", "tex", true),
  item("withPlanning", "p", false),
  item("withPriority", "pri", false),
  item("withProperties", "prop", false),
  item("withSmartQuotes", "'", false),
  item("withSpecialStrings", "-", true),
  item("withStatisticsCookies", "stat", true),
  item("withSubSuperscript", "^", true),
  item("withToc", "toc", true),
  item("withTables", "|", true),
  item("withTags", "tags", true),
  item("withTasks", "tasks", true),
  item("withTimestamps", "<", true),
  item("withTitle", "title", true),
  item("withTodoKeywords", "todo", true),
];

const TOKEN = /\(|\)|"(?:[^"\\]|\\.)*"|[^\s()"]+/g;

const ESCAPES: Record<string, string> = { n: "\n", t: "\t" };

const atom = (token: string): Lisp => {
  if (token === "nil") return false;
  if (token === "t") return true;
  if (/^[-+]?\d+(?:\.\d+)?$/.test(token)) return Number(token);
  return token.startsWith('"')
    ? token.slice(1, -1).replace(/\\(.)/g, (_match, char: string) => ESCAPES[char] ?? char)
    : token;
};

const readForm = (tokens: string[], at: number): [Lisp, number] => {
  if (tokens[at] !== "(") return [atom(tokens[at]), at + 1];
  const forms = unfold(at + 1, (index): [[Lisp, number], number] | undefined => {
    if (index >= tokens.length || tokens[index] === ")") return undefined;
    const form = readForm(tokens, index);
    return [form, form[1]];
  });
  const end = forms.length > 0 ? forms[forms.length - 1][1] : at + 1;
  const values = forms.map(([value]) => value);
  return [values.length > 0 ? values : false, end + 1];
};

interface Form {
  value: Lisp;
  /** Offset just after the form. */
  end: number;
}

/** Reads the Lisp form that starts at `from`, as `read` does. */
const readAt = (text: string, from: number): Form => {
  const tokens = matchAll(TOKEN, text.slice(from));
  if (tokens.length === 0) return { value: false, end: text.length };
  const [value, next] = readForm(
    tokens.map((match) => match[0]),
    0,
  );
  const last = tokens[Math.min(next, tokens.length) - 1];
  return { value, end: from + last.index + last[0].length };
};

/** Reads one Lisp value, such as the value of an `#+OPTIONS:` item. */
export const readLisp = (text: string): Lisp => readAt(text, 0).value;

export const isOn = (value: Lisp | null | undefined): boolean =>
  value !== false && value !== null && value !== undefined;

export const textOf = (value: Lisp | null | undefined): string =>
  typeof value === "string" ? value : "";

export const listOf = (value: Lisp | null | undefined): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];

/** The `item:value` pairs of an `#+OPTIONS:` line; an item without a value is skipped. */
const optionItems = (line: string): Array<[string, Lisp]> =>
  unfold(0, (from): [Array<[string, Lisp]>, number] | undefined => {
    const scanner = /\s*(.+?):/g;
    scanner.lastIndex = from;
    const match = scanner.exec(line);
    if (match === null) return undefined;
    const after = match.index + match[0].length;
    if (after >= line.length || /\s/.test(line[after])) return [[], after];
    const { value, end } = readAt(line, after);
    return [[[match[1], value]], end];
  }).reduce((all, items) => [...all, ...items], []);

/** `org-export--parse-option-keyword`: the items of one `#+OPTIONS:` line. */
export const parseOptionLine = (line: string, specs: OptionSpec[]): Options => {
  const items = optionItems(line).reduce<Record<string, Lisp>>(
    (acc, [name, value]) => ({ ...acc, [name.toLowerCase()]: value }),
    {},
  );
  return specs.reduce<Options>(
    (acc, spec) =>
      spec.item !== undefined && spec.item.toLowerCase() in items
        ? { ...acc, [spec.property]: items[spec.item.toLowerCase()] }
        : acc,
    {},
  );
};

const combine = (values: string[], behavior: Behavior): Lisp => {
  switch (behavior) {
    case "parse":
    case "newline":
      return values.join("\n");
    case "space":
      return values.join(" ");
    case "split":
      return values.flatMap((value) => value.split(/\s+/).filter(Boolean));
    case "last":
      return values[values.length - 1];
    default:
      return values[0];
  }
};

const keywordOptions = (
  keywords: Record<string, string[]>,
  specs: OptionSpec[],
): Options =>
  specs.reduce<Options>((acc, spec) => {
    const values = spec.keyword ? keywords[spec.keyword] : undefined;
    return values && values.length > 0
      ? { ...acc, [spec.property]: combine(values, spec.behavior ?? "first") }
      : acc;
  }, {});

export const defaultOptions = (specs: OptionSpec[]): Options =>
  specs.reduce<Options>(
    (acc, spec) =>
      spec.property in acc ? acc : { ...acc, [spec.property]: spec.fallback },
    {},
  );

/**
 * `org-export--get-inbuffer-options`: what `#+OPTIONS:` and the export
 * keywords of a document set. `keywords` maps upper-case keys to their values
 * in document order.
 */
export const inBufferOptions = (
  keywords: Record<string, string[]>,
  specs: OptionSpec[],
): Options => ({
  ...(keywords.OPTIONS ?? []).reduce<Options>(
    (acc, line) => ({ ...acc, ...parseOptionLine(line, specs) }),
    {},
  ),
  ...(keywords.FILETAGS
    ? {
        filetags: [
          ...new Set(
            keywords.FILETAGS.flatMap((value) => value.split(":").filter(Boolean)),
          ),
        ],
      }
    : {}),
  ...keywordOptions(keywords, specs),
});

/**
 * `org-export--get-subtree-options`: what the `EXPORT_*` properties of the
 * heading being exported set. `title` is the heading's own text, the fallback
 * for `EXPORT_TITLE`.
 */
export const subtreeOptions = (
  properties: Record<string, string>,
  title: string,
  specs: OptionSpec[],
): Options => {
  const values: Record<string, string> = { EXPORT_TITLE: title, ...properties };
  return {
    ...(values.EXPORT_OPTIONS
      ? parseOptionLine(values.EXPORT_OPTIONS, specs)
      : {}),
    ...specs.reduce<Options>((acc, spec) => {
      const value = spec.keyword ? values[`EXPORT_${spec.keyword}`] : undefined;
      return value === undefined
        ? acc
        : {
            ...acc,
            [spec.property]:
              spec.behavior === "split"
                ? value.split(/\s+/).filter(Boolean)
                : value,
          };
    }, {}),
  };
};
