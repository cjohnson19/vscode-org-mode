import { CommandContext } from "../../src/core/edit";
import { blockInfo, srcBlockAt } from "../../src/core/babel/blocks";
import { insertResult } from "../../src/core/babel/results";
import { babelValue, changes, documentOf } from "./support/babel";
import { checkAgainstEmacs } from "./support/oracle";

suite("Babel result insertion agrees with Emacs", () =>
  checkAgainstEmacs("babel-results", {
    insertResult: (ctx: CommandContext, value: unknown, params: string[]) => {
      const doc = documentOf(ctx);
      const block = srcBlockAt(ctx.src, ctx.tree, ctx.cursor);
      return block === null
        ? undefined
        : changes(insertResult(doc, blockInfo(doc, block), babelValue(value), params).changes);
    },
  }));
