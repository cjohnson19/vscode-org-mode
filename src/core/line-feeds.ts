import { CoreCommand, applyChanges, createContext } from "./edit";

const toLineFeeds = (text: string): string => text.replace(/\r\n/g, "\n");

/** Where `offset` of text with LF line ends falls once every line ends in CRLF. */
const withReturns = (text: string, offset: number): number =>
  offset + text.slice(0, offset).split("\n").length - 1;

/**
 * Runs `command` on a copy of the document whose lines end in LF and maps
 * what it did back. Commands that replay Org's edits on the raw text use
 * this, so the `\r` of a CRLF document never counts as part of a line.
 */
export const withLineFeeds =
  (command: CoreCommand): CoreCommand =>
  (ctx) => {
    const { text } = ctx.src;
    if (!text.includes("\r\n")) return command(ctx);
    const plain = toLineFeeds(text);
    const plainOffset = (offset: number): number =>
      toLineFeeds(text.slice(0, offset)).length;
    const result = command(
      createContext(plain, {
        cursor: plainOffset(ctx.cursor),
        selection: {
          start: plainOffset(ctx.selection.start),
          end: plainOffset(ctx.selection.end),
        },
        config: ctx.config,
        now: ctx.now,
      }),
    );
    if (result === undefined) return undefined;
    const after = applyChanges(plain, result.changes);
    return {
      ...result,
      changes: result.changes.map((change) => ({
        start: withReturns(plain, change.start),
        end: withReturns(plain, change.end),
        text: change.text.replace(/\n/g, "\r\n"),
      })),
      ...(result.cursor === undefined
        ? {}
        : { cursor: withReturns(after, result.cursor) }),
      ...(result.anchor === undefined
        ? {}
        : { anchor: withReturns(after, result.anchor) }),
    };
  };
