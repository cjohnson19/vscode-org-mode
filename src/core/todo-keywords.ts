import { OrgElement } from "./element-types";

export interface TodoKeywords {
  active: string[];
  done: string[];
}

export const DEFAULT_TODO_KEYWORDS: TodoKeywords = {
  active: ["TODO"],
  done: ["DONE"],
};

/** The order Org reads these in, which decides the keyword that comes last. */
const IN_BUFFER_KEYS = ["TYP_TODO", "TODO", "SEQ_TODO"];

export interface TodoKeyword {
  name: string;
  /** The selection key from `TODO(t)`. */
  fastKey: string | null;
  /** What follows the key inside the parentheses, such as `@/!`. */
  logging: string | null;
}

export interface TodoSequence {
  /** A `#+TYP_TODO:` line makes a set of types, any other line a sequence. */
  type: "sequence" | "type";
  keywords: TodoKeyword[];
  done: string[];
}

export interface TodoSettings {
  sequences: TodoSequence[];
  /** Every keyword in the order cycling walks them. */
  all: string[];
  active: string[];
  done: string[];
}

export interface KeywordLine {
  key: string;
  value: string;
}

/** Reads a keyword as a `#+TODO:` line writes it, such as `WAIT(w@/!)`. */
export const keywordOf = (word: string): TodoKeyword => {
  const match = /^(.*?)(?:\(([^!@/])?(.*?)\))?$/.exec(word);
  return {
    name: match?.[1] ?? word,
    fastKey: match?.[2] ?? null,
    logging: match?.[3] || null,
  };
};

/**
 * Without a `|`, the last keyword of a sequence is its done state. Org takes
 * everything after the first `|` as done, a second `|` included, which never
 * matches a heading but does count as the sequence having a done state.
 */
const sequence = ({ key, value }: KeywordLine): TodoSequence => {
  const words = value.split(/\s+/).filter(Boolean);
  const bar = words.indexOf("|");
  const keywords = words.filter((word) => word !== "|").map(keywordOf);
  const names = keywords.map(({ name }) => name);
  return {
    type: key === "TYP_TODO" ? "type" : "sequence",
    keywords,
    done:
      bar === -1
        ? names.slice(-1)
        : words.slice(bar + 1).map((word) => keywordOf(word).name),
  };
};

/** The TODO setup Org derives from `#+TODO:`-style lines, in any order. */
export const todoSettings = (lines: KeywordLine[]): TodoSettings => {
  const sequences = IN_BUFFER_KEYS.flatMap((key) =>
    lines.filter((line) => line.key === key).map(sequence),
  );
  const all = sequences.flatMap(({ keywords }) =>
    keywords.map(({ name }) => name),
  );
  const named = sequences.flatMap(({ done }) => done);
  // When no sequence names a done state, the last keyword of all is one.
  const done = named.length > 0 ? named : all.slice(-1);
  return {
    sequences,
    all,
    active: all.filter((name) => !done.includes(name)),
    done: all.filter((name) => done.includes(name)),
  };
};

export const todoKeywordsOf = ({ active, done }: TodoSettings): TodoKeywords => ({
  active,
  done,
});

/** Every `#+KEY: value` line among `elements`. */
export const keywordLines = (elements: OrgElement[]): KeywordLine[] =>
  elements.flatMap((element) =>
    element.type === "keyword"
      ? [{ key: element.key, value: element.value }]
      : [],
  );

/** The `#+TODO:`-style lines among `lines`. */
export const todoKeywordLines = (lines: KeywordLine[]): KeywordLine[] =>
  lines.filter(({ key }) => IN_BUFFER_KEYS.includes(key));

/** Keywords set by `#+TODO:` lines among `elements`; null without any. */
export const inBufferTodoKeywords = (
  elements: OrgElement[],
): TodoKeywords | null => {
  const lines = todoKeywordLines(keywordLines(elements));
  return lines.length === 0 ? null : todoKeywordsOf(todoSettings(lines));
};
