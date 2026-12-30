import * as assert from "assert";
import { CommandContext } from "../../src/core/edit";
import { ctrlCMinus, ctrlCStar, toggleHeading, toggleItem } from "../../src/core/toggle";
import { checkWithCrlf } from "./support/line-ends";
import { checkAgainstEmacs, run } from "./support/oracle";

const COMMANDS = {
  heading: (ctx: CommandContext, stars?: number) =>
    stars === undefined ? ctrlCStar(ctx) : toggleHeading(ctx, stars),
  item: (ctx: CommandContext, single?: boolean) => toggleItem(ctx, single),
  minus: ctrlCMinus,
};

suite("toggling headings and items agrees with Emacs", () => {
  checkAgainstEmacs("toggle", COMMANDS);

  test("C-c * leaves a table to its own command", () =>
    assert.strictEqual(run(ctrlCStar, "| a‸ |\n").result, undefined));
});

suite("toggling headings and items, where Emacs is not followed", () => {
  const checks: [string, keyof typeof COMMANDS, string, string][] = [
    ["a comment in an item is kept", "heading", "⁁- a\n  # note\n- b‸\n", "‸* a\n# note\n* b\n"],
    ["a keyword is kept as written", "heading", "⁁- a\n  #+CAPTION: c\n  | x |\n- b‸\n", "‸* a\n#+CAPTION: c\n| x |\n* b\n"],
    ["spaces after a timestamp are kept", "heading", "- <2024-01-02 Tue>  two‸\n", "‸* <2024-01-02 Tue>  two\n"],
    ["a list before the first heading becomes top-level entries", "heading", "⁁- a\n* H\n- b‸\n", "* a\n* H\n‸** b\n"],
    ["a selection that ends where an item starts leaves that item out", "heading", "⁁- a\n- b\n‸- c\n", "‸* a\n* b\n- c\n"],
  ];
  checks.forEach(([name, command, input, output]) =>
    test(name, () => assert.strictEqual(run(COMMANDS[command], input).output, output)),
  );
});

suite("toggling with CRLF line ends", () => checkWithCrlf("toggle", COMMANDS));
