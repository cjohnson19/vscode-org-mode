// The log lines Org writes under a heading: `org-log-note-headings',
// `org-add-note' and `org-store-log-note'. A line with a time only is stored
// with the command that makes it; one with a note waits in `EditResult.note`
// until the user has written it.

import { CommandContext, EditResult, composeChanges, sequence } from "./edit";
import { headlineAt } from "./entry";
import { LogSpot, logBeginning } from "./log-drawer";
import { LogHow } from "./log-settings";
import { entryAtCursor } from "./selection";
import { indentation, lineAt, lineEnd } from "./source";
import { displayWidth } from "./table";
import { LocalDateTime, formatTimestamp, timestampOf } from "./timestamp";

export type NotePurpose =
  | "done"
  | "state"
  | "note"
  | "reschedule"
  | "delschedule"
  | "redeadline"
  | "deldeadline"
  | "clock-out";

/** A log line about an entry, as `org-add-log-setup' keeps it until it is stored. */
export interface LogNote {
  purpose: NotePurpose;
  /** The new state. */
  state: string | null;
  /** The state or timestamp before the change. Org writes "" for a missing state in some places. */
  previous: string | null;
  /** When the change was made, which is the time the log line gets. */
  time: LocalDateTime;
  /** Whether the line has only a time or a note that the user writes. */
  how: LogHow;
  /** Where the entry's heading starts, or for `clock-out` the CLOCK line the note goes under. */
  at: number;
  /** A comment line that tells the user what the note is about. */
  about?: string;
}

const quoted = (value: string | null): string =>
  value === null ? "" : /^<\d{4}-/.test(value) ? `"[${value.slice(1, -1)}]"` : `"${value}"`;

/** `text` with spaces up to `width` columns, as `%-12s' pads: a wide character takes two. */
const padded = (text: string, width: number): string =>
  text + " ".repeat(Math.max(width - displayWidth(text), 0));

/** `org-log-note-headings', filled in. */
const noteHeading = ({ purpose, state, previous, time }: LogNote): string => {
  const stamp = formatTimestamp(timestampOf(time, { active: false, time }));
  switch (purpose) {
    case "done":
      return `CLOSING NOTE ${stamp}`;
    case "state":
      return `State ${padded(quoted(state), 12)} from ${padded(quoted(previous), 12)} ${stamp}`;
    case "note":
      return `Note taken on ${stamp}`;
    case "reschedule":
      return `Rescheduled from ${quoted(previous)} on ${stamp}`;
    case "delschedule":
      return `Not scheduled, was ${quoted(previous)} on ${stamp}`;
    case "redeadline":
      return `New deadline from ${quoted(previous)} on ${stamp}`;
    case "deldeadline":
      return `Removed deadline, was ${quoted(previous)} on ${stamp}`;
    case "clock-out":
      return "";
  }
};

const SUBJECTS: Record<Exclude<NotePurpose, "state">, string> = {
  done: "closed todo item",
  note: "this entry",
  reschedule: "rescheduling",
  delschedule: "no longer scheduled",
  redeadline: "changing deadline",
  deldeadline: "removing deadline",
  "clock-out": "stopped clock",
};

/** What a note's editor starts out with. These lines are not part of the note. */
export const notePrompt = ({ purpose, state, previous, about }: LogNote): string => {
  const subject =
    purpose === "state"
      ? `state change from "${previous ?? ""}" to "${state ?? ""}"`
      : SUBJECTS[purpose];
  return (
    `# Insert note for ${subject}.\n` +
    "# Finish with C-c C-c, or cancel with C-c C-k.\n\n" +
    (about === undefined ? "" : `# ${about}\n\n`)
  );
};

/** The lines of a note without the comment lines it starts with, split as `org-split-string' does. */
const noteLines = (text: string): string[] => {
  const written = text
    .replace(/\r\n?/g, "\n")
    .replace(/^(?:# .*\n[ \t\n]*)+/, "")
    .replace(/[ \t]+$/, "");
  return written === "" ? [] : written.replace(/^\n/, "").replace(/\n$/, "").split("\n");
};

/** Puts `lines` in at `spot` as a list item, on a line of its own. */
const insertItem = (ctx: CommandContext, spot: LogSpot, lines: string[]): EditResult => {
  const { text } = spot.buffer;
  const atLineStart = spot.at === 0 || text[spot.at - 1] === "\n";
  const [rest] = text.slice(spot.at).split("\n", 1);
  const onBlankLine = atLineStart && rest.trim() === "";
  const pad = " ".repeat(spot.indent);
  const item = lines
    .map((line, index) =>
      index === 0 ? `${pad}- ${line}` : line === "" ? "" : `${pad}  ${line}`,
    )
    .join("\n");
  // Org writes over a blank line. When that is the empty last line of the text,
  // Emacs ends the text with a newline again on saving it.
  const last = spot.at + rest.length === text.length && ctx.src.text.endsWith("\n");
  const change = {
    start: spot.at,
    end: spot.at + (onBlankLine ? rest.length : 0),
    text: `${atLineStart ? "" : "\n"}${item}${atLineStart && (!onBlankLine || last) ? "\n" : ""}`,
  };
  return {
    changes: composeChanges(ctx.src.text, spot.changes, [change]),
    message: "Note stored",
  };
};

/** The end of the line at `offset`, for a log line that goes under it. */
const underLine = ({ src, cursor }: CommandContext, offset: number): LogSpot => {
  const line = lineAt(src, offset);
  return {
    buffer: { text: src.text, point: cursor },
    changes: [],
    at: lineEnd(src, line),
    indent: indentation(src.lines[line]),
  };
};

/**
 * `org-store-log-note': writes the log line for `note`, with `text` as what
 * the user wrote, where the entry keeps its log. Undefined when the entry is
 * gone.
 */
export const storeNote = (
  ctx: CommandContext,
  note: LogNote,
  text = "",
): EditResult | undefined => {
  const headline = headlineAt(ctx.src, ctx.tree, note.at);
  if (headline === null) return undefined;
  const written = noteLines(text);
  const heading = noteHeading(note);
  const lines =
    heading === ""
      ? written
      : [`${heading}${written.length > 0 ? " \\\\" : ""}`, ...written];
  if (lines.length === 0) return { changes: [] };
  const spot =
    note.purpose === "clock-out"
      ? underLine(ctx, note.at)
      : logBeginning(ctx, headline, { create: true });
  return insertItem(ctx, spot, lines);
};

/**
 * What Org does right after a command that left a log line: stores the line
 * when it has only a time, and leaves one that takes a note to the editor.
 */
export const settleLog = (ctx: CommandContext, result: EditResult): EditResult => {
  const { note, ...rest } = result;
  return note?.how === "time"
    ? sequence(ctx, rest, (after) => ({ changes: storeNote(after, note)?.changes ?? [] }))
    : result;
};

/** `org-add-note': asks for a note on the entry at the cursor. Undefined before the first heading. */
export const addNote = (ctx: CommandContext): EditResult | undefined => {
  const headline = entryAtCursor(ctx);
  return headline === null
    ? undefined
    : {
        changes: [],
        note: {
          purpose: "note",
          state: null,
          previous: null,
          time: ctx.now,
          how: "note",
          at: headline.begin,
        },
      };
};
