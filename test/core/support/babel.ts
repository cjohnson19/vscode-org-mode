import * as assert from "assert";
import { CommandContext, EditResult } from "../../../src/core/edit";
import { BabelDocument } from "../../../src/core/babel/blocks";
import { BabelValue, HLINE } from "../../../src/core/babel/values";
import { OracleCase, oracleCases, unmark } from "./oracle";
import { configOf, createContext } from "../../../src/core/edit";

/** A JSON value from a fixture as the Babel value it stands for: `{"hline": true}` is a rule. */
export const babelValue = (json: unknown): BabelValue => {
  if (json === null) return null;
  if (typeof json === "string") return json;
  if (typeof json === "number") return { number: String(json) };
  if (Array.isArray(json)) return json.map(babelValue);
  if (typeof json === "object" && "hline" in (json as object)) return HLINE;
  if (typeof json === "object" && "number" in (json as object)) {
    return { number: String((json as { number: unknown }).number) };
  }
  throw new Error(`not a Babel value: ${JSON.stringify(json)}`);
};

export const documentOf = (ctx: CommandContext): BabelDocument => ({
  src: ctx.src,
  tree: ctx.tree,
  settings: ctx.settings,
  config: ctx.config,
});

export const changes = (edits: EditResult["changes"]): EditResult => ({
  changes: edits,
});

export type ValueFunction = (ctx: CommandContext, ...args: never[]) => string;

/**
 * One test per recorded case of `area` whose form returned a string: the
 * port's function must return the same string.
 */
export const checkValuesAgainstEmacs = (
  area: string,
  functions: Record<string, ValueFunction>,
): void =>
  oracleCases(area).forEach((entry: OracleCase) =>
    test(entry.name, () => {
      const compute = functions[entry.command] as
        | ((ctx: CommandContext, ...args: unknown[]) => string)
        | undefined;
      assert.ok(compute, `no function named ${entry.command}`);
      const { text, cursor, selection } = unmark(entry.input);
      const ctx = createContext(text, {
        cursor,
        selection,
        config: configOf(entry.config),
      });
      const actual = compute(ctx, ...(entry.args ?? []));
      if (entry.differs) {
        assert.notStrictEqual(actual, entry.value, "now agrees with Emacs: drop `differs`");
      } else {
        assert.strictEqual(actual, entry.value ?? entry.error);
      }
    }),
  );
