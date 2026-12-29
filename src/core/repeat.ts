import {
  CommandContext,
  CoreCommand,
  EditResult,
  applyChanges,
  shiftOffset,
} from "./edit";

interface LastRun {
  id: string;
  text: string;
  cursor: number;
}

let lastRun: LastRun | undefined;

/**
 * Wraps a command that, like `org-priority-up`, behaves differently when it
 * is run twice in a row. `repeated` is true when the last command wrapped
 * here had the same `id` and the document and cursor are still as it left
 * them, which stands in for Emacs' `(eq last-command this-command)`.
 */
export const repeatable =
  (
    id: string,
    command: (ctx: CommandContext, repeated: boolean) => EditResult | undefined,
  ): CoreCommand =>
  (ctx) => {
    const repeated =
      lastRun !== undefined &&
      lastRun.id === id &&
      lastRun.cursor === ctx.cursor &&
      lastRun.text === ctx.src.text;
    const result = command(ctx, repeated);
    lastRun =
      result === undefined
        ? undefined
        : {
            id,
            text: applyChanges(ctx.src.text, result.changes),
            cursor: result.cursor ?? shiftOffset(result.changes, ctx.cursor),
          };
    return result;
  };
