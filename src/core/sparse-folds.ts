import { FoldRange } from "./folding";
import { findIndexFrom, unfold } from "./iterate";

/**
 * The folds that hide exactly the `hidden` lines: one for each run of them,
 * starting at the line shown right above it. The first line of a file
 * always shows, in Org and in the editor.
 */
export const hiddenRuns = (hidden: boolean[]): FoldRange[] =>
  unfold(1, (from) => {
    const first = findIndexFrom(hidden, from, hidden.length, Boolean);
    if (first === -1) return undefined;
    const next = findIndexFrom(hidden, first, hidden.length, (line) => !line);
    const after = next === -1 ? hidden.length : next;
    return [{ start: first - 1, end: after - 1 }, after];
  });

const compatible = (range: FoldRange, run: FoldRange): boolean =>
  range.end < run.start ||
  range.start > run.end ||
  (range.start < run.start && range.end >= run.end) ||
  (range.start > run.start && range.end <= run.end);

/**
 * The folding ranges of a sparse tree. The editor takes one range per line
 * and no two that cross or meet on a line, so where an element's range is in
 * the way of a hidden run the run has precedence.
 */
export const rangesWithRuns = (ranges: FoldRange[], runs: FoldRange[]): FoldRange[] =>
  [...ranges.filter((range) => runs.every((run) => compatible(range, run))), ...runs].sort(
    (a, b) => a.start - b.start || b.end - a.end,
  );

/** An edit that replaced text from line `first` to line `last` and left `added` more lines than before. */
export interface LineEdit {
  first: number;
  last: number;
  added: number;
}

/** The runs after an edit, those below it moved along; one whose lines were added to or taken from is dropped. */
export const runsAfterEdit = (
  runs: FoldRange[],
  { first, last, added }: LineEdit,
): FoldRange[] =>
  runs.flatMap((run) => {
    if (last <= run.start) return [{ start: run.start + added, end: run.end + added }];
    return first > run.end || (first > run.start && last <= run.end && added === 0)
      ? [run]
      : [];
  });
