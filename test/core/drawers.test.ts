import * as assert from "assert";
import { CommandContext } from "../../src/core/edit";
import { insertDrawer } from "../../src/core/drawers";
import { checkWithCrlf } from "./support/line-ends";
import { checkAgainstEmacs, oracleCases, run } from "./support/oracle";

const COMMANDS = {
  insertDrawer: (ctx: CommandContext, name: string) => insertDrawer(ctx, name),
};

suite("inserting a drawer agrees with Emacs", () => {
  checkAgainstEmacs("drawers", COMMANDS);

  test("what Emacs refuses is refused with its message", () =>
    oracleCases("drawers")
      .filter(({ error }) => error !== undefined)
      .forEach((entry) =>
        assert.strictEqual(
          run(COMMANDS.insertDrawer, entry.input, entry).result?.message,
          entry.error,
          entry.name,
        ),
      ));

  test("a selection of blank lines gets an empty drawer at the cursor", () =>
    assert.strictEqual(
      run(COMMANDS.insertDrawer, "a\n⁁\n‸b\n", { args: ["N"] }).output,
      "a\n\n:N:\n‸\n:END:\nb\n",
    ));
});

suite("inserting a drawer with CRLF line ends", () => checkWithCrlf("drawers", COMMANDS));
