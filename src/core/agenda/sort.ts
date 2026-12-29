import { AgendaItem } from "./types";

/** What the sort reads of a line; grid lines have a time and nothing else. */
export interface Sortable {
  timeOfDay: number | null;
  urgency: number | null;
  category: string;
}

type Comparison = -1 | 1 | null;

/** `org-agenda-sort-notime-is-late`: lines without a time go after timed ones. */
const NO_TIME = 9901;

const compareNumbers = (a: number, b: number): Comparison =>
  a < b ? -1 : a > b ? 1 : null;

const timeUp = (a: Sortable, b: Sortable): Comparison =>
  compareNumbers(a.timeOfDay ?? NO_TIME, b.timeOfDay ?? NO_TIME);

const urgencyDown = (a: Sortable, b: Sortable): Comparison =>
  compareNumbers(b.urgency ?? 0, a.urgency ?? 0);

/**
 * Org's `category-keep` never calls one of two lines with different
 * categories the lesser, so nothing after it in a strategy gets a say.
 */
const categoryKeep = (a: Sortable, b: Sortable): Comparison =>
  a.category === b.category ? null : 1;

type Criterion = (a: Sortable, b: Sortable) => Comparison;

/** `org-agenda-sorting-strategy` for day and week views, minus habits. */
export const AGENDA_STRATEGY: Criterion[] = [timeUp, urgencyDown, categoryKeep];
/** The strategy for the TODO list and for match views. */
export const LIST_STRATEGY: Criterion[] = [urgencyDown, categoryKeep];

const lessThan = (strategy: Criterion[], a: Sortable, b: Sortable): boolean =>
  strategy.reduce<Comparison>(
    (found, criterion) => found ?? criterion(a, b),
    null,
  ) === -1;

/** `org-entries-lessp` as a stable sort: lines no criterion orders keep their order. */
export const sortLines = <T extends { sortable: Sortable }>(
  lines: T[],
  strategy: Criterion[],
): T[] =>
  lines
    .map((line, index) => ({ line, index }))
    .sort(
      (a, b) =>
        (lessThan(strategy, a.line.sortable, b.line.sortable)
          ? -1
          : lessThan(strategy, b.line.sortable, a.line.sortable)
            ? 1
            : 0) || a.index - b.index,
    )
    .map(({ line }) => line);

export const sortableOf = (item: AgendaItem): Sortable => ({
  timeOfDay: item.timeOfDay,
  urgency: item.urgency,
  category: item.entry.category,
});
