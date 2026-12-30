// What Org records about an entry, from the `org.*` settings, the file's
// `#+STARTUP:` words, the markers on its TODO keywords and the entry's
// LOGGING property.

import { CommandContext } from "./edit";
import { Headline } from "./element-types";
import { entryProperty } from "./properties";
import { TodoSettings, keywordOf } from "./todo-keywords";

/** A log line with the time only, or with a note the user is asked for. */
export type LogHow = "time" | "note";

/** What moving into and out of a state records: the `@` and `!` in `WAIT(w@/!)`. */
export interface StateLogging {
  enter: LogHow | null;
  leave: LogHow | null;
}

export interface LogSettings {
  /** `org-log-done': what a done state adds besides its own marker. */
  done: LogHow | null;
  /** `org-log-repeat': what a repeating task records when it is marked done. */
  repeat: LogHow | null;
  /** `org-todo-log-states', by keyword. */
  states: Map<string, StateLogging>;
}

type Words = Record<string, LogHow | null>;

const DONE_WORDS: Words = { logdone: "time", lognotedone: "note", nologdone: null };
const REPEAT_WORDS: Words = { logrepeat: "time", lognoterepeat: "note", nologrepeat: null };
const RESCHEDULE_WORDS: Words = {
  logreschedule: "time",
  lognotereschedule: "note",
  nologreschedule: null,
};
const REDEADLINE_WORDS: Words = {
  logredeadline: "time",
  lognoteredeadline: "note",
  nologredeadline: null,
};

/** The value of the last of `given` that is one of `values`; undefined without any. */
const lastWord = <T>(given: string[], values: Record<string, T>): T | undefined =>
  given
    .filter((word) => Object.prototype.hasOwnProperty.call(values, word))
    .slice(-1)
    .map((word) => values[word])[0];

/** What the file's `#+STARTUP:` words say, as one of `values`; undefined when they say nothing of it. Their case does not matter. */
export const startupOption = <T>(
  ctx: CommandContext,
  values: Record<string, T>,
): T | undefined =>
  lastWord(
    ctx.settings.startup.map((word) => word.toLowerCase()),
    values,
  );

/** A setting that is "none", "time" or "note", which the `#+STARTUP:` words `values` override. */
const howSetting = (
  ctx: CommandContext,
  values: Words,
  key: string,
  fallback: string,
): LogHow | null => {
  const word = startupOption(ctx, values);
  if (word !== undefined) return word;
  const configured = ctx.config.get<string>(key, fallback);
  return configured === "time" || configured === "note" ? configured : null;
};

/** `org-log-done': the `org.logDone` setting unless a `#+STARTUP:` word overrides it. */
export const logDone = (ctx: CommandContext): LogHow | null =>
  howSetting(ctx, DONE_WORDS, "logDone", "none");

/** `org-log-reschedule' and `org-log-redeadline'. */
export const logPlanning = (
  ctx: CommandContext,
  kind: "SCHEDULED" | "DEADLINE",
): LogHow | null =>
  kind === "SCHEDULED"
    ? howSetting(ctx, RESCHEDULE_WORDS, "logReschedule", "none")
    : howSetting(ctx, REDEADLINE_WORDS, "logRedeadline", "none");

/** `org-log-note-clock-out': true when stopping the clock asks for a note on the work done. */
export const logClockOut = (ctx: CommandContext): boolean =>
  startupOption(ctx, { "lognoteclock-out": true, "nolognoteclock-out": false }) ??
  ctx.config.get<boolean>("logNoteClockOut", false);

const HOW: Record<string, LogHow> = { "!": "time", "@": "note" };

/** Reads the `@/!` of a keyword; null for anything that is not such markers. */
const stateLogging = (markers: string | null): StateLogging | null => {
  const match = /^([!@])?(?:\/([!@]))?$/.exec(markers ?? "");
  return match === null || (!match[1] && !match[2])
    ? null
    : { enter: HOW[match[1]] ?? null, leave: HOW[match[2]] ?? null };
};

const stateMap = (
  keywords: { name: string; logging: string | null }[],
): LogSettings["states"] =>
  new Map(
    keywords.flatMap(({ name, logging }): [string, StateLogging][] => {
      const markers = stateLogging(logging);
      return markers ? [[name, markers]] : [];
    }),
  );

/** `org-local-logging': only what a LOGGING property lists is recorded. */
const localLogging = (value: string, todo: TodoSettings): LogSettings => {
  const words = value.split(/\s+/).filter(Boolean);
  return {
    done: lastWord(words, DONE_WORDS) ?? null,
    repeat: lastWord(words, REPEAT_WORDS) ?? null,
    states: stateMap(words.map(keywordOf).filter(({ name }) => todo.all.includes(name))),
  };
};

/** The entry's own or inherited LOGGING property; null without one. */
export const loggingProperty = (
  ctx: CommandContext,
  headline: Headline,
): LogSettings | null => {
  const value = entryProperty(ctx, headline, "LOGGING", {
    inherit: true,
    literalNil: true,
  });
  return value === null ? null : localLogging(value, ctx.settings.todo);
};

/** What a state change of `headline` records. */
export const logSettings = (ctx: CommandContext, headline: Headline): LogSettings =>
  loggingProperty(ctx, headline) ?? {
    done: logDone(ctx),
    repeat: howSetting(ctx, REPEAT_WORDS, "logRepeat", "time"),
    states: stateMap(ctx.settings.todo.sequences.flatMap(({ keywords }) => keywords)),
  };
