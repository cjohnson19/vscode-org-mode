import * as assert from "assert";
import { CommandContext } from "../../src/core/edit";
import { EntrySortKey, ListSortKey, SortOptions, sortEntries, sortList } from "../../src/core/sort";
import { checkWithCrlf } from "./support/line-ends";
import { checkAgainstEmacs, oracleCases, run } from "./support/oracle";

const COMMANDS = {
  entries: (ctx: CommandContext, options: SortOptions<EntrySortKey>) =>
    sortEntries(ctx, options),
  list: (ctx: CommandContext, options: SortOptions<ListSortKey>) => sortList(ctx, options),
};

suite("sorting entries and items agrees with Emacs", () => {
  checkAgainstEmacs("sort", COMMANDS);

  test("where Emacs has nothing to sort the port gives its reason", () =>
    oracleCases("sort")
      .filter(({ error, differs }) => error !== undefined && !differs)
      .forEach((entry) =>
        assert.strictEqual(
          run(COMMANDS[entry.command as "entries"], entry.input, entry).result?.message,
          entry.error,
          entry.name,
        ),
      ));

  test("a heading above the first one to sort stops it, and the cursor stays", () => {
    const { output, result } = run(COMMANDS.entries, "* P‸\n*** b\n** d\n*** a\n", {
      args: [{ key: "a" }],
    });
    assert.strictEqual(output, "* P‸\n*** b\n** d\n*** a\n");
    assert.strictEqual(
      result?.message,
      "Region to sort contains a level above the first entry",
    );
  });

  test("an item without text sorts as an empty one", () => {
    const sorted = run(COMMANDS.list, "- b‸\n-\n- a", { args: [{ key: "a" }] });
    assert.strictEqual(sorted.text, "- \n- a\n- b");
  });

  test("a line that starts no item is not a list to sort", () =>
    assert.strictEqual(
      run(COMMANDS.list, "- a\n  text‸\n", { args: [{ key: "a" }] }).result,
      undefined,
    ));
});

suite("sorting with CRLF line ends", () => checkWithCrlf("sort", COMMANDS));
