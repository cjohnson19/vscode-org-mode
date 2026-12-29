import { Config } from "../config";
import { Span } from "./calendar";
import { AgendaOptions, DEFAULT_AGENDA_OPTIONS } from "./types";

/** The agenda's `org.*` settings, with Org's defaults for the ones not set. */
export const agendaOptions = (config: Config): AgendaOptions => {
  const defaults = DEFAULT_AGENDA_OPTIONS;
  return {
    tagsColumn: config.get("agendaTagsColumn", defaults.tagsColumn),
    deadlineWarningDays: config.get(
      "deadlineWarningDays",
      defaults.deadlineWarningDays,
    ),
    startOnWeekday: config.get("agendaStartOnWeekday", defaults.startOnWeekday),
    showAllDates: config.get("agendaShowAllDates", defaults.showAllDates),
    useTimeGrid: config.get("agendaUseTimeGrid", defaults.useTimeGrid),
    skipScheduledIfDone: config.get(
      "agendaSkipScheduledIfDone",
      defaults.skipScheduledIfDone,
    ),
    skipDeadlineIfDone: config.get(
      "agendaSkipDeadlineIfDone",
      defaults.skipDeadlineIfDone,
    ),
    skipTimestampIfDone: config.get(
      "agendaSkipTimestampIfDone",
      defaults.skipTimestampIfDone,
    ),
  };
};

const SPAN_NAMES = ["day", "week", "fortnight", "month", "year"];

/** A span as a setting gives it: a name or a number of days. */
export const spanOf = (value: unknown, fallback: Span = "week"): Span =>
  typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : typeof value === "string" && SPAN_NAMES.includes(value)
      ? (value as Span)
      : fallback;

/** `org-agenda-span`. */
export const defaultSpan = (config: Config): Span =>
  spanOf(config.get<unknown>("agendaSpan", "week"));

export type CustomType = "agenda" | "todo" | "tags" | "tags-todo";

/** An entry of `org.agendaCustomCommands`, Org's `org-agenda-custom-commands`. */
export interface CustomCommand {
  key: string;
  description: string;
  type: CustomType;
  /** The match of a tags view, or the keywords of a TODO list. */
  match: string;
  span: Span | null;
}

const CUSTOM_TYPES = ["agenda", "todo", "tags", "tags-todo"];

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

/** The custom commands that are usable: each needs a key and a known type. */
export const customCommands = (config: Config): CustomCommand[] =>
  config
    .get<unknown[]>("agendaCustomCommands", [])
    .filter(
      (entry): entry is Record<string, unknown> =>
        typeof entry === "object" && entry !== null,
    )
    .filter(
      (entry) => text(entry.key) !== "" && CUSTOM_TYPES.includes(text(entry.type)),
    )
    .map((entry) => ({
      key: text(entry.key),
      description: text(entry.description) || text(entry.match) || text(entry.type),
      type: text(entry.type) as CustomType,
      match: text(entry.match),
      span: entry.span === undefined ? null : spanOf(entry.span),
    }));
