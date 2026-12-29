import * as assert from "assert";
import { createContext } from "../../src/core/edit";
import {
  priority,
  priorityChoices,
  priorityDown,
  priorityUp,
} from "../../src/core/priority";
import { repeatable } from "../../src/core/repeat";
import { checkAgainstEmacs, run, unmark } from "./support/oracle";

suite("org-priority agrees with Emacs", () =>
  checkAgainstEmacs("priority", { priority }));

suite("priority", () => {
  test("S-UP and S-DOWN apply on a heading line only", () => {
    assert.strictEqual(run(priorityUp, "* Ta‸sk\n").output, "* [#B] Ta‸sk\n");
    assert.strictEqual(run(priorityDown, "* [#B] Ta‸sk\n").output, "* [#C] Ta‸sk\n");
    const { text, cursor } = unmark("* Task\nbo‸dy\n");
    assert.strictEqual(priorityUp(createContext(text, { cursor })), undefined);
  });

  test("lists the file's priorities from highest to lowest", () => {
    assert.deepStrictEqual(priorityChoices(createContext("* A\n")), ["A", "B", "C"]);
    assert.deepStrictEqual(
      priorityChoices(createContext("#+PRIORITIES: 1 4 2\n")),
      ["1", "2", "3", "4"],
    );
  });

  test("a command counts as repeated only right after itself", () => {
    const seen: boolean[] = [];
    const up = repeatable("up", (ctx, repeated) => {
      seen.push(repeated);
      return priority(ctx, "up", { repeated });
    });
    const down = repeatable("down", (ctx) => priority(ctx, "down"));
    const first = run(up, "* Ta‸sk\n");
    const second = run(up, first.output);
    run(up, "* Other ‸task\n");
    run(down, second.output);
    run(up, second.output);
    assert.deepStrictEqual(seen, [false, true, false, false]);
  });
});
