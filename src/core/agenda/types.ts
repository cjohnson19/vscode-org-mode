import { Headline, OrgData } from "../element-types";
import { FileSettings } from "../file-settings";
import { Source } from "../source";

/** An agenda file as the views read it. */
export interface AgendaFile {
  /** What names the file in items, such as its URI. */
  id: string;
  /** The file name without directory and extension: its default category. */
  name: string;
  src: Source;
  tree: OrgData;
  settings: FileSettings;
}

export interface EntryTag {
  name: string;
  /** From `#+FILETAGS:` or a parent heading. */
  inherited: boolean;
}

/** A heading with what the agenda needs to know about its entry. */
export interface Entry {
  headline: Headline;
  /** Index of the heading among the file's headings, in document order. */
  index: number;
  line: number;
  /** The heading line after its stars. */
  head: string;
  category: string;
  tags: EntryTag[];
  /** In an archived or commented subtree, which no view shows. */
  skipped: boolean;
}

export type ItemType =
  | "timestamp"
  | "block"
  | "deadline"
  | "upcoming-deadline"
  | "scheduled"
  | "past-scheduled"
  | "todo"
  | "tagsmatch";

/** One line of an agenda that stands for an entry. */
export interface AgendaItem {
  type: ItemType;
  file: string;
  entry: Entry;
  /** Offset Org visits: the timestamp behind the item, or the heading. */
  pos: number;
  /** The text after the prefix: the heading with the tags as displayed. */
  text: string;
  /** The time column, such as ` 9:30......`; empty without a time. */
  time: string;
  /** The time as HHMM, which sorts the day. */
  timeOfDay: number | null;
  /** The leader, such as `Scheduled: `; empty without one. */
  extra: string;
  /** 1000 per priority step above the lowest. */
  priority: number;
  /** What `urgency-down` sorts by; views that do not set it leave items in file order. */
  urgency: number | null;
}

export type LineKind = "header" | "date" | "item" | "grid" | "now";

export interface AgendaLine {
  text: string;
  kind: LineKind;
  /** The day the line belongs to, in days since 1970-01-01. */
  day?: number;
  item?: AgendaItem;
  /** Where the item's own text starts, after category, time and leader. */
  textStart?: number;
}

export interface AgendaView {
  lines: AgendaLine[];
}

export interface AgendaOptions {
  /** `org-agenda-tags-column`: negative values right-align tags to that column. */
  tagsColumn: number;
  /** `org-deadline-warning-days`. */
  deadlineWarningDays: number;
  /** `org-agenda-start-on-weekday`: 0 is Sunday; null starts weeks on the day asked for. */
  startOnWeekday: number | null;
  /** `org-agenda-show-all-dates`. */
  showAllDates: boolean;
  /** `org-agenda-use-time-grid`. */
  useTimeGrid: boolean;
  skipScheduledIfDone: boolean;
  skipDeadlineIfDone: boolean;
  skipTimestampIfDone: boolean;
}

export const DEFAULT_AGENDA_OPTIONS: AgendaOptions = {
  tagsColumn: -80,
  deadlineWarningDays: 14,
  startOnWeekday: 1,
  showAllDates: true,
  useTimeGrid: true,
  skipScheduledIfDone: false,
  skipDeadlineIfDone: false,
  skipTimestampIfDone: false,
};
