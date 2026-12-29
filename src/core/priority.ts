import { CommandContext, EditResult } from "./edit";
import { rewriteHeading } from "./entry";
import { entryAtCursor } from "./selection";
import { lineAt } from "./source";
import { tagsColumn } from "./tags";
import { todoKeywordsOf } from "./todo-keywords";

/** What `org-priority` can be asked for; `value` is a cookie letter or digit. */
export type PriorityAction = "up" | "down" | "remove" | { value: string };

export interface PriorityOptions {
  /** True when the command just before was this same one, which lets cycling wrap through no cookie. */
  repeated?: boolean;
}

/** Org orders priorities by character code, with numbers standing for themselves. */
const valueOf = (cookie: string): number =>
  /^[0-9]+$/.test(cookie) ? Number(cookie) : cookie.charCodeAt(0);

const cookieOf = (value: number): string =>
  value < 65 ? String(value) : String.fromCharCode(value);

interface Bounds {
  highest: number;
  lowest: number;
  standard: number;
}

const boundsOf = (ctx: CommandContext): Bounds => ({
  highest: valueOf(ctx.settings.priorities.highest),
  lowest: valueOf(ctx.settings.priorities.lowest),
  standard: valueOf(ctx.settings.priorities.default),
});

const isValid = (value: number, { highest, lowest }: Bounds): boolean =>
  Number.isInteger(value) &&
  ((value >= 0 && value <= 64) || (value >= 65 && value <= 90)) &&
  highest <= value &&
  value <= lowest;

/** The priorities a file allows, highest first. */
export const priorityChoices = (ctx: CommandContext): string[] => {
  const { highest, lowest } = boundsOf(ctx);
  return Array.from({ length: Math.max(lowest - highest + 1, 0) }, (_, index) =>
    cookieOf(highest + index),
  );
};

const range = (ctx: CommandContext): string =>
  `\`${ctx.settings.priorities.highest}' and \`${ctx.settings.priorities.lowest}'`;

/**
 * `org-priority`: sets, steps or removes the `[#A]` cookie of the entry the
 * cursor is in. Stepping past either end removes the cookie, and stepping
 * from no cookie starts at the default priority. Undefined before the first
 * heading.
 */
export const priority = (
  ctx: CommandContext,
  action: PriorityAction,
  options: PriorityOptions = {},
): EditResult | undefined => {
  const headline = entryAtCursor(ctx);
  if (headline === null) return undefined;
  const bounds = boundsOf(ctx);
  const current = headline.priority === null ? null : valueOf(headline.priority);
  const stepped = (step: 1 | -1): number =>
    current !== null
      ? current + step
      : !options.repeated
        ? bounds.standard
        : step === -1
          ? bounds.lowest
          : bounds.highest;
  const value =
    action === "remove"
      ? null
      : action === "up"
        ? stepped(-1)
        : action === "down"
          ? stepped(1)
          : valueOf(action.value.toUpperCase());
  const valid = value !== null && isValid(value, bounds);
  if (typeof action === "object" && !valid) {
    return { changes: [], message: `Priority must be between ${range(ctx)}` };
  }
  if (!valid && current === null) {
    return {
      changes: [],
      message:
        action === "remove" || options.repeated
          ? "No priority cookie found in line"
          : "The default priority is outside the range of priorities",
    };
  }
  const cookie = valid ? cookieOf(value) : null;
  const changes = rewriteHeading(
    ctx.src,
    headline,
    todoKeywordsOf(ctx.settings.todo),
    { priority: cookie },
    tagsColumn(ctx),
  );
  // After a keyword Org adds the cookie right behind it, so a cursor at the
  // start of the title stays with the title.
  const [first] = changes;
  const pushesCursor =
    current === null &&
    headline.todoKeyword !== null &&
    first !== undefined &&
    first.start === first.end &&
    first.start === ctx.cursor;
  return {
    changes,
    ...(pushesCursor ? { cursor: ctx.cursor + first.text.length } : {}),
    message:
      cookie === null
        ? "Priority removed"
        : `Priority of current item set to ${cookie}`,
  };
};

const onHeadingLine = (ctx: CommandContext): boolean =>
  /^\*+ /.test(ctx.src.lines[lineAt(ctx.src, ctx.cursor)] ?? "");

/** S-UP on a heading line. */
export const priorityUp = (
  ctx: CommandContext,
  options: PriorityOptions = {},
): EditResult | undefined =>
  onHeadingLine(ctx) ? priority(ctx, "up", options) : undefined;

/** S-DOWN on a heading line. */
export const priorityDown = (
  ctx: CommandContext,
  options: PriorityOptions = {},
): EditResult | undefined =>
  onHeadingLine(ctx) ? priority(ctx, "down", options) : undefined;
