import * as assert from "assert";
import { CommandContext, configOf, createContext } from "../../src/core/edit";
import { LocalDateTime } from "../../src/core/timestamp";
import * as sparse from "../../src/core/sparse-tree";
import { OracleCase, oracleCases, unmark } from "./support/oracle";

const dateOf = (text: string): LocalDateTime => {
  const [year, month, day, hour = 0, minute = 0] = text.split(/[- :]/).map(Number);
  return { year, month, day, hour, minute };
};

const TREES: Record<string, (ctx: CommandContext, ...args: never[]) => sparse.SparseResult> = {
  occur: sparse.occur,
  todo: sparse.todoTree,
  todoKeyword: sparse.todoKeywordTree,
  match: sparse.matchTree,
  property: sparse.propertyTree,
  deadlines: sparse.deadlineTree,
  before: (ctx, date: string) => sparse.beforeDateTree(ctx, dateOf(date)),
  after: (ctx, date: string) => sparse.afterDateTree(ctx, dateOf(date)),
  range: (ctx, from: string, to: string) =>
    sparse.dateRangeTree(ctx, dateOf(from), dateOf(to)),
};

const treeOf = (command: string, entry: OracleCase, text = entry.input): sparse.SparseTree => {
  const ctx = createContext(text, {
    config: configOf(entry.config),
    now: entry.time ? dateOf(entry.time) : undefined,
  });
  const result = TREES[command](ctx, ...((entry.args ?? []) as never[]));
  if ("error" in result) throw new Error(result.error);
  return result;
};

const list = (values: unknown[]): string => (values.length === 0 ? "nil" : `(${values.join(" ")})`);

/** What shows, written the way the recording has it. */
const seen = ({ hidden, matches }: sparse.SparseTree): string => {
  const shown = hidden.flatMap((isHidden, line) => (isHidden ? [] : [line]));
  return `${list(shown)} ${list(matches.map(({ start, end }) => `(${start} ${end})`))}`;
};

const treeCases = oracleCases("sparse-tree").filter(({ command }) => command !== "move");

suite("sparse trees agree with Emacs", () => {
  treeCases.forEach((entry) =>
    test(entry.name, () => assert.strictEqual(seen(treeOf(entry.command, entry)), entry.value)),
  );

  test("the count is reported in Org's words", () =>
    treeCases
      .filter(({ message, command }) => message !== undefined && command !== "property")
      .forEach((entry) =>
        assert.strictEqual(treeOf(entry.command, entry).message, entry.message, entry.name),
      ));

  treeCases
    .filter(({ command }) => command !== "occur")
    .forEach((entry) =>
      test(`with CRLF line ends: ${entry.name}`, () =>
        assert.deepStrictEqual(
          treeOf(entry.command, entry, entry.input.replace(/\n/g, "\r\n")).hidden,
          treeOf(entry.command, entry).hidden,
        )),
    );
});

suite("moving between the matches of a sparse tree", () => {
  oracleCases("sparse-tree")
    .filter(({ command }) => command === "move")
    .forEach((entry) =>
      test(entry.name, () => {
        const { text, cursor } = unmark(entry.input);
        const [pattern, count] = entry.args as [string, number];
        const tree = sparse.occur(createContext(text), pattern) as sparse.SparseTree;
        const expected = entry.error ? undefined : unmark(entry.output).cursor;
        assert.strictEqual(sparse.matchFrom(tree.matches, cursor, count), expected);
      }),
    );

  test("a match at the very start of the file is reached from below", () =>
    assert.strictEqual(sparse.matchFrom([{ start: 0, end: 3 }], 8, -1), 0));
});

suite("a regular expression a sparse tree cannot use", () => {
  test("an empty one is refused as Org does", () =>
    assert.deepStrictEqual(sparse.occur(createContext("a\n"), ""), {
      error: "Regexp cannot be empty",
    }));

  test("a broken one is explained", () =>
    assert.match(
      (sparse.occur(createContext("a\n"), "a(") as { error: string }).error,
      /Invalid regular expression/,
    ));
});
