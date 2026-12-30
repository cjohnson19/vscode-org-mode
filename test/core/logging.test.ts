import * as assert from "assert";
import { clockIn, clockOut } from "../../src/core/clock-commands";
import { EditResult, createContext, sequence } from "../../src/core/edit";
import { addNote, notePrompt, storeNote } from "../../src/core/log-note";
import { removePlanningDate, setPlanningDate } from "../../src/core/timestamp-commands";
import { TodoAction, TodoOptions, todo } from "../../src/core/todo";
import { TestCommand, checkAgainstEmacs, oracleCases, run } from "./support/oracle";
import { runningClock } from "./support/clock";

type Command = (ctx: Parameters<typeof todo>[0], ...args: never[]) => EditResult | undefined;

/**
 * A command followed by what the note editor does: stores `typed` below the
 * prompt, or with null closes it without storing anything.
 */
const noting =
  (command: Command): TestCommand =>
  (ctx, typed: string | null, ...args: never[]) => {
    const result = command(ctx, ...args);
    const note = result?.note;
    if (!result || !note || typed === null) return result;
    return sequence(ctx, result, (after) => storeNote(after, note, notePrompt(note) + typed));
  };

const commands: Record<string, TestCommand> = {
  todo: noting(todo),
  todoClocked: noting((ctx, action?: TodoAction, options?: TodoOptions) =>
    todo(runningClock(ctx), action, options),
  ),
  addNote: noting(addNote),
  setPlanningDate: noting(setPlanningDate),
  removePlanningDate: noting(removePlanningDate),
  clockIn: noting(clockIn),
  clockInRunning: noting((ctx) => clockIn(runningClock(ctx))),
  clockOut: noting((ctx) => clockOut(runningClock(ctx))),
};

/** Where the port asks for a note when Emacs does not, the other way around, or with other words. */
const promptsDiffering = (area: string) =>
  oracleCases(area)
    .filter((entry) => !entry.differs)
    .map((entry) => {
      const [, ...args] = entry.args ?? [];
      const { result } = run(commands[entry.command], entry.input, { ...entry, args: [null, ...args] });
      return { name: entry.name, emacs: entry.value, port: result?.note && notePrompt(result.note) };
    })
    .filter(({ emacs, port }) => emacs !== port);

suite("state logging and notes agree with Emacs", () => {
  checkAgainstEmacs("logging", commands);

  test("and ask for a note where Emacs does", () =>
    assert.deepStrictEqual(promptsDiffering("logging"), []));

  test("a note written with CRLF line ends is stored as with LF", () => {
    const ctx = createContext("* Task\n");
    const note = addNote(ctx)?.note;
    assert.ok(note);
    const written = notePrompt(note) + "one\n\n  two\n";
    assert.deepStrictEqual(
      storeNote(ctx, note, written.replace(/\n/g, "\r\n")),
      storeNote(ctx, note, written),
    );
  });

  test("a note needs an entry", () => {
    const ctx = createContext("intro\n* Task\n");
    assert.strictEqual(addNote(ctx), undefined);
    assert.strictEqual(
      storeNote(ctx, { purpose: "note", state: null, previous: null, time: ctx.now, how: "note", at: 0 }),
      undefined,
    );
  });
});

suite("repeating tasks agree with Emacs", () => {
  checkAgainstEmacs("repeat", commands);

  test("and ask for a note where Emacs does", () =>
    assert.deepStrictEqual(promptsDiffering("repeat"), []));

  test("and say what Emacs says", () => {
    const differing = oracleCases("repeat")
      .filter((entry) => !entry.differs && entry.args?.[0] === null)
      .filter((entry) => entry.message?.startsWith("Entry repeats"))
      .map((entry) => ({
        name: entry.name,
        emacs: entry.message,
        port: run(commands[entry.command], entry.input, entry).result?.message,
      }))
      .filter(({ emacs, port }) => emacs !== port);
    assert.deepStrictEqual(differing, []);
  });
});
