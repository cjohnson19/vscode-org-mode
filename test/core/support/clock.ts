import { CommandContext } from "../../../src/core/edit";

const OPEN_CLOCK = /^[ \t]*CLOCK: \[[^\]]*\][ \t]*$/i;
const ANY_CLOCK = /^[ \t]*CLOCK: *\[[^\]]*\]/i;

/**
 * The context with the clock of its first open CLOCK line running, which is
 * the clock the recorded cases have Emacs pick up before the command.
 */
export const runningClock = (ctx: CommandContext): CommandContext => {
  const { lines, starts } = ctx.src;
  const open = lines.findIndex((line) => OPEN_CLOCK.test(line));
  const line = open === -1 ? lines.findIndex((text) => ANY_CLOCK.test(text)) : open;
  return line === -1 ? ctx : { ...ctx, clock: starts[line] };
};
