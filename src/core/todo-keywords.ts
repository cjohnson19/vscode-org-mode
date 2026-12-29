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

const withoutFastKey = (word: string): string =>
  /^(.*?)(?:\(.*\))?$/.exec(word)?.[1] ?? word;

const names = (words: string[]): string[] =>
  words.filter((word) => word !== "|").map(withoutFastKey);

/**
 * Without a `|`, the last keyword of a sequence is its done state. Org takes
 * everything after the first `|` as done, a second `|` included, which never
 * matches a heading but does count as the sequence having a done state.
 */
const sequence = (value: string): { all: string[]; done: string[] } => {
  const words = value.split(/\s+/).filter(Boolean);
  const bar = words.indexOf("|");
  const all = names(words);
  const done =
    bar === -1 ? all.slice(-1) : words.slice(bar + 1).map(withoutFastKey);
  return { all, done };
};

/** Keywords set by `#+TODO:` lines among `elements`; null without any. */
export const inBufferTodoKeywords = (
  elements: OrgElement[],
): TodoKeywords | null => {
  const sequences = IN_BUFFER_KEYS.flatMap((key) =>
    elements.flatMap((element) =>
      element.type === "keyword" && element.key === key
        ? [sequence(element.value)]
        : [],
    ),
  );
  if (sequences.length === 0) return null;
  const all = sequences.flatMap((keywords) => keywords.all);
  const named = sequences.flatMap((keywords) => keywords.done);
  // When no sequence names a done state, the last keyword of all is one.
  const done = named.length > 0 ? named : all.slice(-1);
  return {
    active: all.filter((name) => !done.includes(name)),
    done: all.filter((name) => done.includes(name)),
  };
};
