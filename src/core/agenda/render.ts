import { LocalDateTime, dayNumber } from "../timestamp";
import {
  Span,
  formatDayLine,
  isoWeek,
  spanDays,
  spanName,
  weekStart,
} from "./calendar";
import { alignTags, formatItem, itemPrefix } from "./format";
import { dayItems, matchItems, todoItems } from "./items";
import { makeMatcher } from "./match";
import {
  AGENDA_STRATEGY,
  LIST_STRATEGY,
  Sortable,
  sortLines,
  sortableOf,
} from "./sort";
import {
  AgendaFile,
  AgendaItem,
  AgendaLine,
  AgendaOptions,
  AgendaView,
  DEFAULT_AGENDA_OPTIONS,
} from "./types";

/** `org-agenda-time-grid`: the hours drawn on today when it has timed items. */
const GRID_TIMES = [800, 1000, 1200, 1400, 1600, 1800, 2000];
const GRID_LINE = "----------------";
const NOW_LINE = "now - - - - - - - - - - - - - - - - - - - - - - - - -";

interface Sorted {
  line: AgendaLine;
  sortable: Sortable;
}

const twoDigits = (value: number): string => (value < 10 ? `0${value}` : `${value}`);

const gridLine = (
  kind: "grid" | "now",
  text: string,
  time: string,
  day: number,
): Sorted => {
  const formatted = formatItem({
    extra: "",
    text,
    category: "",
    tags: [],
    time,
    timeColumn: true,
  });
  return {
    line: { kind, text: formatted.line, day },
    sortable: { timeOfDay: formatted.timeOfDay, urgency: null, category: "" },
  };
};

const itemLine = (item: AgendaItem, day?: number): Sorted => {
  const prefix = itemPrefix(item.entry.category, item.time, item.extra);
  return {
    line: {
      kind: "item",
      text: prefix + item.text,
      textStart: prefix.length,
      item,
      ...(day === undefined ? {} : { day }),
    },
    sortable: sortableOf(item),
  };
};

/**
 * `org-agenda-add-time-grid-maybe` with Org's default grid: when some item
 * has a time, the grid hours join the lines, and on today the current time.
 */
const timeGrid = (
  lines: Sorted[],
  day: number,
  now: LocalDateTime | null,
): Sorted[] =>
  lines.some((line) => line.sortable.timeOfDay !== null)
    ? [
        ...(now === null
          ? []
          : [
              gridLine(
                "now",
                NOW_LINE,
                `${twoDigits(now.hour)}:${twoDigits(now.minute)} `,
                day,
              ),
            ]),
        ...[...GRID_TIMES]
          .reverse()
          .map((time) =>
            gridLine(
              "grid",
              GRID_LINE,
              `${twoDigits(Math.floor(time / 100))}:${twoDigits(time % 100)}`,
              day,
            ),
          ),
      ]
    : [];

const finish = (
  lines: AgendaLine[],
  options: AgendaOptions,
): AgendaView => ({
  lines: lines.map((line) => ({
    ...line,
    text: alignTags(line.text, options.tagsColumn),
  })),
});

export interface AgendaRequest {
  /** The day the view is asked for, in days since 1970-01-01; today when left out. */
  start?: number;
  span: Span;
  now: LocalDateTime;
}

/** The first day `org-agenda-list` shows for a request. */
export const agendaStart = (
  request: AgendaRequest,
  options: AgendaOptions = DEFAULT_AGENDA_OPTIONS,
): number => {
  const asked = request.start ?? dayNumber(request.now);
  const days = spanDays(request.span, asked);
  return options.startOnWeekday !== null && (days === 7 || days === 14)
    ? weekStart(asked, options.startOnWeekday)
    : asked;
};

/** `org-agenda-list`: the day-by-day view of timestamps, scheduled items and deadlines. */
export const agendaList = (
  files: AgendaFile[],
  request: AgendaRequest,
  options: AgendaOptions = DEFAULT_AGENDA_OPTIONS,
): AgendaView => {
  const today = dayNumber(request.now);
  const start = agendaStart(request, options);
  const count = spanDays(request.span, request.start ?? today);
  const days = Array.from({ length: count }, (_, index) => start + index);
  const last = days[days.length - 1];
  const weeks =
    last - start >= 350
      ? ""
      : isoWeek(start) === isoWeek(last)
        ? ` (W${twoDigits(isoWeek(start))})`
        : ` (W${twoDigits(isoWeek(start))}-W${twoDigits(isoWeek(last))})`;
  const header: AgendaLine = {
    kind: "header",
    text: `${spanName(request.span)}-agenda${weeks}:`,
  };
  const dayLines = days.flatMap((current): AgendaLine[] => {
    const items = files
      .flatMap((file) => dayItems(file, { current, today }, options))
      .map((item) => itemLine(item, current));
    if (items.length === 0 && !options.showAllDates) return [];
    const grid =
      options.useTimeGrid && (current === today || count === 1)
        ? timeGrid(items, current, current === today ? request.now : null)
        : [];
    return [
      { kind: "date", text: formatDayLine(current), day: current },
      ...sortLines([...grid, ...items], AGENDA_STRATEGY).map(({ line }) => line),
    ];
  });
  return finish([header, ...dayLines], options);
};

const listView = (
  header: string,
  items: AgendaItem[],
  options: AgendaOptions,
): AgendaView =>
  finish(
    [
      { kind: "header", text: header },
      ...sortLines(
        items.map((item) => itemLine(item)),
        LIST_STRATEGY,
      ).map(({ line }) => line),
    ],
    options,
  );

/**
 * `org-todo-list`: every unfinished TODO entry, or with `keywords` (as in
 * `NEXT|WAITING`) the entries in those states.
 */
export const todoList = (
  files: AgendaFile[],
  keywords: string | null = null,
  options: AgendaOptions = DEFAULT_AGENDA_OPTIONS,
): AgendaView => {
  const selected = keywords === null || keywords.trim() === "" ? null : keywords;
  return listView(
    `Global list of TODO items of type: ${selected ?? "ALL"}`,
    files.flatMap((file) =>
      todoItems(file, selected === null ? null : selected.split("|")),
    ),
    options,
  );
};

export interface MatchRequest {
  match: string;
  /** Only unfinished TODO entries, as `org-tags-view` does with a prefix argument. */
  todoOnly: boolean;
  now: LocalDateTime;
}

/** `org-tags-view`: the headings a tag, property and TODO match selects. */
export const tagsView = (
  files: AgendaFile[],
  request: MatchRequest,
  options: AgendaOptions = DEFAULT_AGENDA_OPTIONS,
): AgendaView =>
  listView(
    `Headlines with TAGS match: ${request.match}`,
    files.flatMap((file) => {
      const matcher = makeMatcher(request.match, file, request.now);
      const todoOnly = request.todoOnly || matcher.todoOnly;
      return matchItems(
        file,
        (entry) =>
          (!todoOnly || entry.headline.todoType === "todo") &&
          matcher.matches(entry),
      );
    }),
    options,
  );

/** The text of a view as the agenda document holds it. */
export const viewText = (view: AgendaView): string =>
  view.lines.map((line) => `${line.text}\n`).join("");
