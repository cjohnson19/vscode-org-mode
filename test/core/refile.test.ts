import * as assert from "assert";
import { CommandContext, EditResult, applyChanges, createContext } from "../../src/core/edit";
import { Headline } from "../../src/core/element-types";
import {
  RefileOptions,
  isSubtreeText,
  outlineEntries,
  realignTags,
  refileInsertion,
  refileRange,
  refileWithinFile,
  subtreeAtLevel,
} from "../../src/core/refile";
import { todoKeywordsOf } from "../../src/core/todo-keywords";
import { OracleCase, oracleCases, run } from "./support/oracle";
import { checkCases } from "./support/oracle-cases";

const entries = (ctx: CommandContext) =>
  outlineEntries(ctx.src, ctx.tree, todoKeywordsOf(ctx.settings.todo));

const headlineTitled = (ctx: CommandContext, title: string | null): Headline | null =>
  entries(ctx).find(({ path }) => path[path.length - 1] === title)?.headline ?? null;

const refile = (
  ctx: CommandContext,
  title: string | null,
  options: RefileOptions,
): EditResult | undefined => {
  const range = refileRange(ctx.src, ctx.tree, ctx.selection);
  const changes = range && refileWithinFile(ctx.src, range, headlineTitled(ctx, title), options);
  return changes ? { changes } : undefined;
};

/** Moves the range out of the source and returns the text to file elsewhere. */
const cut = (moved: { text: string }) => (ctx: CommandContext): EditResult | undefined => {
  const range = refileRange(ctx.src, ctx.tree, ctx.selection);
  if (range === null) return undefined;
  moved.text = ctx.src.text.slice(range.start, range.end);
  return { changes: [{ ...range, text: "" }] };
};

type RefileCase = OracleCase & { target?: string };

const cases = oracleCases("refile") as RefileCase[];

suite("refile within a file agrees with Emacs", () =>
  checkCases(
    cases.filter((entry) => entry.target === undefined),
    { refile },
  ));

suite("refile to another file agrees with Emacs", () =>
  cases
    .filter((entry) => entry.target !== undefined)
    .forEach((entry) =>
      test(entry.name, () => {
        const [title, options] = entry.args as [string | null, RefileOptions];
        const moved = { text: "" };
        assert.strictEqual(run(cut(moved), entry.input).output, entry.output);
        const target = createContext(entry.target);
        const insertion = refileInsertion(
          target.src,
          headlineTitled(target, title),
          moved.text,
          options,
        );
        assert.strictEqual(applyChanges(entry.target, [insertion]), entry.value);
      }),
    ));

suite("refile helpers", () => {
  test("outline paths drop keywords, cookies, tags and link syntax", () => {
    const ctx = createContext(
      "* TODO [#A] Project [1/2] :work:\n** See [[https://example.com][the site]]\n*** Deep\n",
    );
    assert.deepStrictEqual(
      outlineEntries(ctx.src, ctx.tree, todoKeywordsOf(ctx.settings.todo), 2).map(({ path }) => path),
      [["Project"], ["Project", "See the site"]],
    );
  });

  test("a subtree may not hold a heading above its first", () => {
    assert.ok(isSubtreeText("\n** A\n*** B\n** C\n"));
    assert.ok(!isSubtreeText("** A\n* B\n"));
    assert.ok(!isSubtreeText("text\n* A\n"));
  });

  test("tags keep one space when the title reaches their column", () => {
    const title = `* ${"x".repeat(80)}`;
    assert.strictEqual(realignTags(`${title}     :a:`), `${title} :a:`);
  });

  test("pasting adds the final newline a cut subtree may lack", () => {
    assert.strictEqual(subtreeAtLevel("* A\n** B", 2), "** A\n*** B\n");
  });
});
