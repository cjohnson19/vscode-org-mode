import { CommandContext, EditResult } from "./edit";

/** The markers of `org-emphasis-alist`, in its order. */
export const EMPHASIS_MARKERS = ["*", "/", "_", "=", "~", "+"];

/** Stands for Org's SPC answer: take the emphasis off. */
export const NO_EMPHASIS = " ";

// What may come right before and right after emphasis for Org to see it,
// from `org-emphasis-regexp-components'.
const BEFORE = /[-\s('"{]/;
const AFTER = /[-\s.,:!?;'")}\\[]/;

const withoutMarkers = (text: string): string =>
  text.length > 1 && text[0] === text[text.length - 1] && EMPHASIS_MARKERS.includes(text[0])
    ? withoutMarkers(text.slice(1, -1))
    : text;

/**
 * `org-emphasize`: wraps the selection in `marker`, in place of any markers
 * already around it, or takes them off for `NO_EMPHASIS`. Without a
 * selection it inserts an empty pair with the cursor inside. A space is
 * added on a side where the neighboring character would keep Org from
 * reading the result as emphasis.
 */
export const emphasize = (ctx: CommandContext, marker: string): EditResult => {
  if (marker !== NO_EMPHASIS && !EMPHASIS_MARKERS.includes(marker)) {
    return { changes: [], message: `No such emphasis marker: "${marker}"` };
  }
  const { text } = ctx.src;
  const { start, end } = ctx.selection;
  const side = marker === NO_EMPHASIS ? "" : marker;
  const wrapped = side + withoutMarkers(text.slice(start, end)) + side;
  const lead = start === 0 || BEFORE.test(text[start - 1]) ? "" : " ";
  const trail = end === text.length || AFTER.test(text[end]) ? "" : " ";
  const inside = start === end && side !== "" ? 1 : 0;
  return {
    changes: [{ start, end, text: lead + wrapped + trail }],
    cursor: start + lead.length + wrapped.length - inside,
  };
};
