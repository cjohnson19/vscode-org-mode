import { CommandContext } from "../../src/core/edit";
import { BlockInfo, blockInfo, srcBlockAt } from "../../src/core/babel/blocks";
import { HeaderValue, parseHeaderArguments } from "../../src/core/babel/header-args";
import { lispText } from "../../src/core/babel/values";
import { checkValuesAgainstEmacs, documentOf } from "./support/babel";

const printed = (value: HeaderValue | null): string =>
  value === null ? "nil" : typeof value === "number" ? String(value) : lispText(value);

const paramLines = (params: BlockInfo["params"]): string =>
  params.map(({ key, value }) => `${key} ${printed(value)}`).join("\n");

suite("Babel header arguments agree with Emacs", () =>
  checkValuesAgainstEmacs("babel-header-args", {
    info: (ctx: CommandContext) => {
      const doc = documentOf(ctx);
      const block = srcBlockAt(ctx.src, ctx.tree, ctx.cursor);
      if (block === null) return "no block";
      const info = blockInfo(doc, block);
      return (
        `${printed(info.language)} ${printed(info.switches)} ${printed(info.name)}\n` +
        `${info.body}\n--\n${paramLines(info.params)}`
      );
    },
    parse: (_ctx: CommandContext, text: string) => paramLines(parseHeaderArguments(text)),
  }));
