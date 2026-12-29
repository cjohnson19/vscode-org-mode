import * as assert from "assert";
import { CommandContext, configOf, createContext } from "../../src/core/edit";
import { logDone } from "../../src/core/log-settings";
import {
  hasFastKeys,
  nextTodoState,
  todo,
  todoChoices,
  todoLeft,
  todoRight,
} from "../../src/core/todo";
import { checkAgainstEmacs, run, unmark } from "./support/oracle";

suite("org-todo agrees with Emacs", () => checkAgainstEmacs("todo", { todo }));

const at = (marked: string, config: Record<string, unknown> = {}): CommandContext => {
  const { text, cursor } = unmark(marked);
  return createContext(text, { cursor, config: configOf(config) });
};

suite("todo", () => {
  test("walks keywords the way each action asks", () => {
    const { todo: settings } = at("#+TODO: A B | C D\n#+TYP_TODO: X Y | Z\n").settings;
    const next = (current: string | null, action: Parameters<typeof nextTodoState>[2]) =>
      nextTodoState(settings, current, action);
    // Org puts the #+TYP_TODO sets ahead of the #+TODO ones.
    assert.strictEqual(next(null, "cycle"), "X");
    assert.strictEqual(next("C", "cycle"), "D");
    assert.strictEqual(next("D", "cycle"), null);
    assert.strictEqual(next("X", "cycle"), "Z");
    assert.strictEqual(nextTodoState(settings, "X", "cycle", { repeated: true }), "Y");
    assert.strictEqual(next("Z", "right"), "A");
    assert.strictEqual(next(null, "left"), "D");
    assert.strictEqual(next("B", "done"), "C");
    assert.strictEqual(next("Y", "nextset"), "A");
    assert.strictEqual(next("B", { keyword: "nope" }), undefined);
  });

  test("S-RIGHT and S-LEFT apply on a heading line only", () => {
    assert.strictEqual(run(todoRight, "* Ta‸sk\nbody\n").output, "* TODO Ta‸sk\nbody\n");
    assert.strictEqual(run(todoLeft, "* Ta‸sk\nbody\n").output, "* DONE Ta‸sk\nbody\n");
    assert.strictEqual(todoRight(at("* Task\nbo‸dy\n")), undefined);
    assert.strictEqual(todoLeft(at("te‸xt\n")), undefined);
  });

  test("does not apply before the first heading", () =>
    assert.strictEqual(todo(at("te‸xt\n* Task\n")), undefined));

  test("takes the done log from #+STARTUP before the setting", () => {
    assert.strictEqual(logDone(at("* A\n")), null);
    assert.strictEqual(logDone(at("* A\n", { logDone: "time" })), "time");
    assert.strictEqual(logDone(at("#+STARTUP: nologdone\n", { logDone: "time" })), null);
    assert.strictEqual(logDone(at("#+STARTUP: lognotedone\n")), "note");
  });

  test("offers fast selection when keywords declare keys", () => {
    const ctx = at("#+TODO: TODO(t) WAIT(w@/!) | DONE(d)\n");
    assert.ok(hasFastKeys(ctx));
    assert.deepStrictEqual(todoChoices(ctx), [
      { keyword: "TODO", fastKey: "t", done: false },
      { keyword: "WAIT", fastKey: "w", done: false },
      { keyword: "DONE", fastKey: "d", done: true },
    ]);
    assert.ok(!hasFastKeys(at("* A\n")));
  });
});
