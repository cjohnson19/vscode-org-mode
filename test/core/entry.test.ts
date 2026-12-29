import { CommandContext, EditResult } from "../../src/core/edit";
import {
  HeadingFields,
  PlanningKind,
  deleteProperty,
  headlineAt,
  rewriteHeading,
  setPlanning,
  setProperty,
} from "../../src/core/entry";
import { todoKeywordsOf } from "../../src/core/todo-keywords";
import { checkAgainstEmacs } from "./support/oracle";

const entry = (ctx: CommandContext) => headlineAt(ctx.src, ctx.tree, ctx.cursor);

const changes = (edits: EditResult["changes"]): EditResult => ({ changes: edits });

suite("entry edits agree with Emacs", () =>
  checkAgainstEmacs("entry", {
    setProperty: (ctx: CommandContext, key: string, value: string) =>
      changes(setProperty(ctx.src, entry(ctx) ?? ctx.tree, key, value)),
    deleteProperty: (ctx: CommandContext, key: string) =>
      changes(deleteProperty(ctx.src, entry(ctx) ?? ctx.tree, key)),
    setPlanning: (ctx: CommandContext, kind: PlanningKind, stamp: string | null) =>
      changes(setPlanning(ctx.src, entry(ctx), kind, stamp)),
    rewriteHeading: (ctx: CommandContext, patch: Partial<HeadingFields>) =>
      changes(rewriteHeading(ctx.src, entry(ctx), todoKeywordsOf(ctx.settings.todo), patch)),
  }));
