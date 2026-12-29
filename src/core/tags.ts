import { CommandContext, EditResult } from "./edit";
import { Headline } from "./element-types";
import { DEFAULT_TAGS_COLUMN, rewriteHeading } from "./entry";
import {
  allHeadlines,
  ancestorsOf,
  entryAtCursor,
  targetHeadlines,
} from "./selection";
import { todoKeywordsOf } from "./todo-keywords";

/** `org-tags-column` as the `org.tagsColumn` setting. */
export const tagsColumn = (ctx: CommandContext): number =>
  ctx.config.get("tagsColumn", DEFAULT_TAGS_COLUMN);

/** Characters Org allows in a tag; anything else separates tags. */
const INVALID_TAG_CHARS = /[^\p{L}\p{M}\p{Nd}\p{Nl}_@#%]+/u;

/** Reads tags as typed at Org's prompt: `a:b`, `:a:b:` or separated by spaces. */
export const parseTags = (input: string): string[] => {
  const tags = input.split(INVALID_TAG_CHARS).filter(Boolean);
  return tags.filter((tag, index) => tags.indexOf(tag) === index);
};

/** The tags written on the heading of the entry at the cursor. */
export const tagsAtCursor = (ctx: CommandContext): string[] =>
  entryAtCursor(ctx)?.tags ?? [];

/** A heading's tags with those it inherits from `#+FILETAGS:` and its ancestors. */
export const inheritedTags = (ctx: CommandContext, headline: Headline): string[] => {
  const tags = [
    ...ctx.settings.filetags,
    ...ancestorsOf(ctx, headline).flatMap((ancestor) => ancestor.tags),
    ...headline.tags,
  ];
  return tags.filter((tag, index) => tags.indexOf(tag) === index);
};

/** The tags to offer for completion: those `#+TAGS:` declares, then every tag the file uses. */
export const tagCandidates = ({
  tree,
  settings,
}: Pick<CommandContext, "tree" | "settings">): string[] => {
  const tags = [
    ...settings.tags.map(({ name }) => name),
    ...settings.filetags,
    ...allHeadlines(tree).flatMap((headline) => headline.tags),
  ];
  return tags.filter((tag, index) => tags.indexOf(tag) === index);
};

/**
 * `org-set-tags` on the heading of the entry at the cursor, or with a
 * selection on every heading in it. Undefined before the first heading.
 */
export const setTags = (
  ctx: CommandContext,
  tags: string[],
): EditResult | undefined => {
  const headlines = targetHeadlines(ctx);
  if (headlines.length === 0) return undefined;
  return {
    changes: headlines.flatMap((headline) =>
      rewriteHeading(
        ctx.src,
        headline,
        todoKeywordsOf(ctx.settings.todo),
        { tags },
        tagsColumn(ctx),
      ),
    ),
  };
};
