import { CommandContext } from "./edit";
import { Headline, OrgData } from "./element-types";
import { headlineAt, headlinesAt } from "./entry";
import { flattenElements } from "./traverse";

export const hasSelection = (ctx: CommandContext): boolean =>
  ctx.selection.start !== ctx.selection.end;

/** The headline of the entry the cursor is in; null before the first one. */
export const entryAtCursor = (ctx: CommandContext): Headline | null =>
  headlineAt(ctx.src, ctx.tree, ctx.cursor);

/** The entry the cursor is in, or the file itself before the first headline. */
export const ownerAtCursor = (ctx: CommandContext): Headline | OrgData =>
  entryAtCursor(ctx) ?? ctx.tree;

export const allHeadlines = (tree: OrgData): Headline[] =>
  flattenElements(tree).filter(
    (element): element is Headline => element.type === "headline",
  );

/**
 * `headline` of `before` as the text of `after` has it, where the edits in
 * between added and removed no headings. Offsets do not carry over as well:
 * edits that touch are reported as one, and what is inside it has no place.
 */
export const sameHeadline = (
  before: CommandContext,
  headline: Headline,
  after: CommandContext,
): Headline | null =>
  allHeadlines(after.tree)[allHeadlines(before.tree).indexOf(headline)] ?? null;

/**
 * The headlines a command acts on, as `org-loop-over-headlines-in-active-region`
 * has it: with a selection every headline whose line starts inside it, else
 * the headline of the entry at the cursor.
 */
export const targetHeadlines = (ctx: CommandContext): Headline[] => {
  if (!hasSelection(ctx)) {
    const entry = entryAtCursor(ctx);
    return entry ? [entry] : [];
  }
  const { start, end } = ctx.selection;
  return allHeadlines(ctx.tree).filter(
    (headline) => start <= headline.begin && headline.begin < end,
  );
};

/** The headlines above `headline` in the outline, outermost first. */
export const ancestorsOf = (ctx: CommandContext, headline: Headline): Headline[] =>
  headlinesAt(ctx.src, ctx.tree, headline.begin).slice(0, -1);

/** The headline that holds `headline` as a subheading; null at the top level. */
export const parentOf = (ctx: CommandContext, headline: Headline): Headline | null =>
  ancestorsOf(ctx, headline).slice(-1)[0] ?? null;

export const childHeadlines = (owner: Headline | OrgData): Headline[] =>
  owner.children.filter(
    (element): element is Headline => element.type === "headline",
  );
