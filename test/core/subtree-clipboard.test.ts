import * as assert from "assert";
import { CommandContext } from "../../src/core/edit";
import { FoldRange } from "../../src/core/folding";
import {
  PastePlace,
  markSubtree,
  pasteSubtree,
  takeSubtrees,
} from "../../src/core/subtree-clipboard";
import { checkWithCrlf } from "./support/line-ends";
import { checkAgainstEmacs, oracleCases, run, unmark } from "./support/oracle";
import { createContext } from "../../src/core/edit";

const COMMANDS = {
  mark: (ctx: CommandContext, up?: number) => markSubtree(ctx, up),
  copy: (ctx: CommandContext, count?: number) => takeSubtrees(ctx, count).result,
  cut: (ctx: CommandContext, count?: number) => takeSubtrees(ctx, count, true).result,
  paste: (ctx: CommandContext, text: string, place?: PastePlace | null, folds?: FoldRange[]) =>
    pasteSubtree(ctx, text, place ?? undefined, folds),
};

suite("marking, taking and pasting subtrees agrees with Emacs", () => {
  checkAgainstEmacs("subtrees", COMMANDS);

  test("the mark goes to the end of the subtree", () =>
    oracleCases("subtrees")
      .filter(({ command, error }) => command === "mark" && error === undefined)
      .forEach((entry) =>
        assert.strictEqual(
          String(run(COMMANDS.mark, entry.input, entry).result?.anchor),
          entry.value,
          entry.name,
        ),
      ));

  test("the text taken is the text Emacs puts on the kill ring", () =>
    oracleCases("subtrees")
      .filter(({ command }) => command === "copy" || command === "cut")
      .forEach((entry) => {
        const { text, cursor } = unmark(entry.input);
        const [count] = (entry.args ?? []) as number[];
        const taken = takeSubtrees(createContext(text, { cursor }), count, entry.command === "cut");
        assert.strictEqual(taken.text, entry.value, entry.name);
        if (entry.message) assert.strictEqual(taken.result.message, entry.message);
      }));

  test("where Emacs signals an error the port says so and changes nothing", () =>
    oracleCases("subtrees")
      .filter(({ error }) => error !== undefined)
      .forEach((entry) => {
        const { result } = run(COMMANDS[entry.command as "mark"], entry.input, entry);
        assert.deepStrictEqual(result?.changes, [], entry.name);
        assert.ok(result?.message, entry.name);
      }));
});

suite("marking, taking and pasting subtrees with CRLF line ends", () =>
  checkWithCrlf("subtrees", COMMANDS));
