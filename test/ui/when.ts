import { CursorFlag, contextKey } from "../../src/core/context";

/** Everything a keybinding's when clause can ask about, for one place the keys are pressed in. */
export interface KeyContext {
  language: string;
  flags: CursorFlag[];
  selection: boolean;
  /** The `org.*` settings, by their full names. */
  settings: Record<string, unknown>;
  /** The context keys the extension turns on for a state, such as `org.noteActive`. */
  state: string[];
}

const NEVER = ["suggestWidgetVisible", "inSnippetMode", "inlineSuggestionVisible"];

/** The value VS Code holds for a context key in `context`. A key that is not modeled throws. */
export const valueIn =
  (context: KeyContext) =>
  (key: string): unknown => {
    if (key === "editorTextFocus") return true;
    if (NEVER.includes(key)) return false;
    if (key === "editorLangId") return context.language;
    if (key === "editorHasSelection") return context.selection;
    if (key.startsWith("config.")) return context.settings[key.slice("config.".length)];
    if (key.startsWith("org.at")) return context.flags.map(contextKey).includes(key);
    if (key.startsWith("org.")) return context.state.includes(key);
    throw new Error(`The tests do not model the context key ${key}`);
  };

const TEST = /^(!)?([\w.]+)(?:\s*(==|!=)\s*'([^']*)')?$/;

/** The tests a when clause joins with `&&`. */
export const testsOf = (when: string | undefined): string[] =>
  (when ?? "")
    .split("&&")
    .map((part) => part.trim())
    .filter((part) => part !== "");

/**
 * Whether a when clause holds, read the way VS Code reads it. Only what the
 * extension's clauses use is understood: tests joined by `&&`, each a key, a
 * negated key or a comparison with a quoted value.
 */
export const holds = (when: string | undefined, value: (key: string) => unknown): boolean =>
  testsOf(when).every((part) => {
    const match = TEST.exec(part);
    if (!match) throw new Error(`The tests cannot read the when clause part "${part}"`);
    const [, not, key, operator, literal] = match;
    const actual = value(key);
    if (operator === undefined) return Boolean(actual) !== (not !== undefined);
    return (String(actual) === literal) === (operator === "==");
  });
