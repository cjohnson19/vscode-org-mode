import { CoreCommand } from "./edit";
import { findIndexFrom } from "./iterate";
import { isBlank } from "./source";
import {
  TableOptions,
  displayWidth,
  fieldWidth,
  isRule,
  offsetAtColumn,
} from "./table";
import { fixFormulas } from "./table-formulas";
import { marked } from "./table-recalc";
import {
  DATA_LINE,
  Point,
  Step,
  TableState,
  align,
  barOffsets,
  closeAtEnd,
  columnNumber,
  dataLineNumber,
  editOf,
  fieldStart,
  insertLine,
  lineAtPoint,
  openingBar,
  pastSpace,
  removeLine,
  run,
  stop,
  swapLines,
  tableAt,
  tableCommand,
  withClosingBar,
} from "./table-state";

/** `org-table-clean-line`: the line with every field blanked, bars where they were. */
const cleanLine = (line: string, options: TableOptions): string =>
  isRule(line)
    ? line.replace(/[^|+]/g, " ").replace(/\+/g, "|")
    : line.replace(/\|([^|]*)(?=\|)/g, (field: string, content: string) =>
        isBlank(content)
          ? field
          : `|${" ".repeat(fieldWidth(content, options))}`,
      );

/** An empty row shaped like `line`; a `#`, `*` or `$` mark in the first field carries over. */
const emptyRowLike = (line: string, options: TableOptions): string => {
  const clean = cleanLine(line, options);
  const mark = /^[ \t]*\| *[#*$] *\|/.exec(line)?.[0];
  return mark ? mark + clean.slice(mark.length) : clean;
};

const ruleLike = (line: string, options: TableOptions): string =>
  cleanLine(line, options)
    .replace(/\|( +)(?=\|)/g, (_field: string, spaces: string) =>
      `+${"-".repeat(spaces.length)}`,
    )
    .replace("+", "|");

/** `org-table-insert-row`: an empty row above the current line, or below it. */
const insertRow =
  (below: boolean): Step =>
  (state) => {
    const prepared = withClosingBar(closeAtEnd(state));
    const index = prepared.point.line + (below ? 1 : 0);
    const row = emptyRowLike(lineAtPoint(prepared), prepared.options);
    const firstField = /\| ?/.exec(row);
    const inserted = {
      ...insertLine(prepared, index, row),
      point: {
        line: index,
        column: firstField ? firstField.index + firstField[0].length : 0,
      },
    };
    const aligned = inserted.stale ? align(inserted) : inserted;
    return fixFormulas({
      key: "@",
      limit: dataLineNumber(aligned) - 1,
      delta: 1,
    })(aligned);
  };

/** Where `search-forward "|"` leaves point: after the next bar, on this line or a later one. */
const afterNextBar = (lines: string[], { line, column }: Point): Point | undefined => {
  const here = lines[line].indexOf("|", column);
  if (here !== -1) return { line, column: here + 1 };
  return line + 1 < lines.length
    ? { line: line + 1, column: lines[line + 1].indexOf("|") + 1 }
    : undefined;
};

const endOfLine = (state: TableState): Point => ({
  line: state.point.line,
  column: lineAtPoint(state).length,
});

/**
 * Before it moves forward, Org looks at the field under the cursor for a
 * formula to store (`org-table-maybe-eval-formula`), which leaves point one
 * character into that field. On a rule that is the first column whichever
 * column the cursor was in, and in a field with no width it is the next field.
 */
const intoField: Step = (state) => {
  const text = lineAtPoint(state);
  const { line, column } = state.point;
  const bar = column === 0 ? -1 : text.lastIndexOf("|", column - 1);
  const inside =
    bar === -1 || isBlank(text.slice(bar + 1))
      ? bar + 1
      : Math.min(bar + 2, text.length);
  return { ...state, point: { line, column: inside } };
};

/** `org-table-next-field`: re-align, then on to the next field, making a row past the last one. */
const nextField: Step = (state) => {
  const aligned = align(intoField(state));
  const { lines } = aligned;
  const from = isRule(lineAtPoint(aligned)) ? endOfLine(aligned) : aligned.point;
  const first = afterNextBar(lines, from);
  if (first === undefined) return insertRow(true)({ ...aligned, point: from });
  const second = isBlank(lines[first.line].slice(first.column))
    ? afterNextBar(lines, first)
    : first;
  if (second === undefined) return insertRow(true)({ ...aligned, point: first });
  const atRule = (point: Point): boolean =>
    lines[point.line][point.column] === "-";
  const dataLine =
    atRule(second) && aligned.options.tabJumpsOverRules
      ? findIndexFrom(lines, second.line + 1, lines.length, (text) =>
          DATA_LINE.test(text),
        )
      : -1;
  const target =
    dataLine === -1
      ? second
      : { line: dataLine, column: lines[dataLine].indexOf("|") + 1 };
  return atRule(target)
    ? insertRow(true)({
        ...aligned,
        point: { line: target.line - 1, column: 0 },
      })
    : {
        ...aligned,
        point: {
          line: target.line,
          column: pastSpace(lines[target.line], target.column),
        },
      };
};

/** `org-table-previous-field`. */
const previousField: Step = (state) => {
  const aligned = align(state);
  const { lines } = aligned;
  const origin = isRule(lineAtPoint(aligned)) ? endOfLine(aligned) : aligned.point;
  const barsBefore = lines
    .flatMap((text, line) =>
      barOffsets(text).map((column): Point => ({ line, column })),
    )
    .filter(
      (bar) =>
        bar.line < origin.line ||
        (bar.line === origin.line && bar.column < origin.column),
    );
  // Org steps back two bars, then on past bars that open a rule or end a row.
  const target = barsBefore
    .slice(0, -1)
    .reverse()
    .find(
      ({ line, column }) =>
        !/^\|(?:-|[ \t]*$)/.test(lines[line].slice(column)),
    );
  return target === undefined
    ? stop({ ...aligned, point: origin }, "Cannot move to previous table field")
    : {
        ...aligned,
        point: {
          line: target.line,
          column: pastSpace(lines[target.line], target.column + 1),
        },
      };
};

/** `org-table-next-row`: same column of the row below, a new row before a rule or the end. */
const nextRow: Step = (state) => {
  const aligned = align(intoField(state));
  const { line, column } = aligned.point;
  const number = columnNumber(lineAtPoint(aligned), column);
  const next = aligned.lines[line + 1];
  const moved =
    next === undefined || isRule(next)
      ? insertRow(true)({ ...aligned, point: { line, column: 0 } })
      : { ...aligned, point: { line: line + 1, column: 0 } };
  const text = lineAtPoint(moved);
  const inField = fieldStart(text, number);
  const afterOpeningBar =
    inField === 0 ? 0 : text.lastIndexOf("|", inField - 1) + 1;
  return {
    ...moved,
    point: { line: moved.point.line, column: pastSpace(text, afterOpeningBar) },
  };
};

/** `org-table-find-dataline`: column commands on a rule work from the next data row. */
const findDataLine: Step = (state) => {
  const { line, column } = state.point;
  if (!isRule(state.lines[line])) return state;
  const width = displayWidth(state.lines[line].slice(0, column));
  const next = findIndexFrom(
    state.lines,
    line + 1,
    state.lines.length,
    (text) => !isRule(text),
  );
  return next === -1
    ? stop(state, "Cannot find data row for column operation")
    : {
        ...state,
        point: { line: next, column: offsetAtColumn(state.lines[next], width) },
      };
};

/** `org-table-check-inside-data-field`. */
const checkInDataField: Step = (state) => {
  const text = lineAtPoint(state);
  const { column } = state.point;
  return isBlank(text.slice(0, column)) ||
    isRule(text) ||
    isBlank(text.slice(column))
    ? stop(state, "Not in table data field")
    : state;
};

/** `org-table-insert-column`: an empty column before the current one. */
const insertColumn: Step = run(closeAtEnd, withClosingBar, findDataLine, (state) => {
  const { line, column } = state.point;
  const number = Math.max(1, columnNumber(state.lines[line], column));
  const lines = state.lines.map((text) => {
    if (isRule(text)) return text;
    const at = openingBar(text, number);
    return `${text.slice(0, at)}|${text.slice(at)}`;
  });
  const aligned = align({
    ...state,
    lines,
    point: { line, column: fieldStart(lines[line], number) },
  });
  return fixFormulas({ key: "$", limit: number - 1, delta: 1 })(aligned);
});

/** After the last bar, the commands that delete act on the last column. */
const snapToLastColumn: Step = (state) => {
  const text = lineAtPoint(state);
  const { line, column } = state.point;
  return column > 0 && isBlank(text.slice(column))
    ? { ...state, point: { line, column: text.lastIndexOf("|", column - 1) } }
    : state;
};

const withoutField = (line: string, column: number): string => {
  const at = openingBar(line, column);
  const field = /^\|[^|]+\|/.exec(line.slice(at));
  return field
    ? `${line.slice(0, at)}|${line.slice(at + field[0].length)}`
    : line;
};

/** `org-table-delete-column`. */
const deleteColumn: Step = run(
  findDataLine,
  snapToLastColumn,
  checkInDataField,
  (state) => {
    const { line, column } = state.point;
    const number = columnNumber(state.lines[line], column);
    const lines = state.lines.map((text) =>
      isRule(text) ? text : withoutField(text, number),
    );
    const aligned = align({
      ...state,
      lines,
      point: { line, column: fieldStart(lines[line], number) },
    });
    return fixFormulas({
      key: "$",
      replace: { [number]: "INVALID" },
      limit: number,
      delta: -1,
      remove: number,
    })(aligned);
  },
);

/** Swaps field `column` with the one after it; fields with nothing in them stay. */
const withFieldsSwapped = (line: string, column: number): string => {
  const at = openingBar(line, column);
  const fields = /^\|([^|]+)\|([^|]+)\|/.exec(line.slice(at));
  return fields
    ? `${line.slice(0, at)}|${fields[2]}|${fields[1]}|` +
        line.slice(at + fields[0].length)
    : line;
};

/** `org-table-move-column`. */
const moveColumn = (left: boolean): Step =>
  run(findDataLine, checkInDataField, (state) => {
    const { line, column } = state.point;
    const text = state.lines[line];
    const number = columnNumber(text, column);
    const destination = left ? number - 1 : number + 1;
    if (left && number === 1) {
      return stop(state, "Cannot move column further left");
    }
    if (!left && /^[^|]*\|[^|]*$/.test(text.slice(column))) {
      return stop(state, "Cannot move column further right");
    }
    const lines = state.lines.map((row) =>
      isRule(row) ? row : withFieldsSwapped(row, Math.min(number, destination)),
    );
    const aligned = align({
      ...state,
      lines,
      point: { line, column: fieldStart(lines[line], destination) },
    });
    return fixFormulas({
      key: "$",
      replace: {
        [number]: String(destination),
        [destination]: String(number),
      },
    })(aligned);
  });

/** `org-table-move-row`: swaps two lines as they are, without re-aligning. */
const moveRow =
  (up: boolean): Step =>
  (state) => {
    const { line, column } = state.point;
    const other = line + (up ? -1 : 1);
    if (other < 0 || other >= state.lines.length) {
      return stop(state, "Cannot move row further");
    }
    const moved = {
      ...swapLines(state, line, other),
      point: { line: other, column },
    };
    if (isRule(state.lines[line]) || isRule(state.lines[other])) return moved;
    const from = dataLineNumber(state, line);
    const to = from + (up ? -1 : 1);
    return fixFormulas({
      key: "@",
      replace: { [from]: String(to), [to]: String(from) },
    })(moved);
  };

/**
 * `org-table-kill-row`. The cursor keeps its screen column on the row that
 * takes this one's place, or on the line above when this was the last row.
 * Formulas under a table whose only row went are left as they are; Org
 * rewrites them or not depending on where point happens to land.
 */
const killRow: Step = (state) => {
  const { line, column } = state.point;
  const width = displayWidth(state.lines[line].slice(0, column));
  const removed = removeLine(state, line);
  const target =
    removed.lines.length > 0
      ? Math.min(line, removed.lines.length - 1)
      : removed.above === undefined
        ? 0
        : -1;
  const text =
    removed.lines[target] ?? (target < 0 ? removed.above : removed.below) ?? "";
  const moved = {
    ...removed,
    point: { line: target, column: offsetAtColumn(text, width) },
  };
  if (isRule(state.lines[line]) || removed.lines.length === 0) return moved;
  const number = dataLineNumber(state, line);
  return fixFormulas({
    key: "@",
    replace: { [number]: "INVALID" },
    limit: number,
    delta: -1,
    remove: number,
  })(moved);
};

/** `org-table-insert-hline`: a rule shaped like the current line, below or above it. */
const insertRule =
  (above: boolean): Step =>
  (state) => {
    const prepared = withClosingBar(closeAtEnd(state));
    const { line, column } = prepared.point;
    return {
      ...insertLine(
        prepared,
        line + (above ? 0 : 1),
        ruleLike(lineAtPoint(prepared), prepared.options),
      ),
      stale: true,
      point: { line: line + (above ? 1 : 0), column },
    };
  };

/** `org-table-hline-and-move`: a rule below, then on to the row under it. */
const ruleAndMove =
  (sameColumn: boolean): Step =>
  (state) => {
    const number = columnNumber(lineAtPoint(state), state.point.column);
    const ruled = insertRule(false)(state);
    const rule = ruled.point.line + 1;
    const next = ruled.lines[rule + 1];
    const moved =
      next !== undefined && isRule(next)
        ? align({
            ...insertLine(ruled, rule + 1, "|"),
            point: { line: rule + 1, column: 1 },
          })
        : nextField({
            ...ruled,
            point: { line: rule, column: ruled.lines[rule].length },
          });
    return sameColumn
      ? {
          ...moved,
          point: {
            line: moved.point.line,
            column: fieldStart(lineAtPoint(moved), number),
          },
        }
      : moved;
  };

// `org-recalc-marks`, in the order C-# goes through them.
const MARKS: [string, string][] = [
  [" ", "Unmarked: no special line, no automatic recalculation"],
  ["#", "Automatically recalculate this line upon TAB, RET, and C-c C-c in the line"],
  ["*", "Recalculate only when entire table is recalculated with `C-u C-c *'"],
  ["!", "Column name definition line.  Reference in formula as $name."],
  ["$", "Parameter definition line name=value.  Reference in formula as $name."],
  ["_", "Names for values in row below this one."],
  ["^", "Names for values in row above this one."],
];

// A first field that holds more than a mark: the table has no column of marks yet.
const UNMARKED_TABLE = /^[ \t]*\|[^-|][^|]*[^#!$*_^| \t][^|]*\|/m;
const MARK_FIELD = /^([ \t]*\|) *([#!$*^_ ]) *(?=\|)/;

/**
 * `org-table-rotate-recalc-marks`: the next mark in the first field of the
 * line, in a new first column when the table has none for marks.
 */
const rotateMarks: Step = (state) => {
  if (!DATA_LINE.test(lineAtPoint(state))) return stop(state, "Not at a table data line");
  const { line } = state.point;
  const number = columnNumber(lineAtPoint(state), state.point.column);
  const unmarked = UNMARKED_TABLE.test(`${state.lines.join("\n")}\n`);
  const prepared = unmarked
    ? insertColumn({ ...state, point: { line, column: fieldStart(lineAtPoint(state), 1) } })
    : state;
  const text = prepared.lines[line];
  const current = MARK_FIELD.exec(text)?.[2];
  const at = MARKS.findIndex(([mark]) => mark === current);
  const [mark, note] = current === undefined ? MARKS[1] : MARKS[(at + 1) % MARKS.length];
  const marked = text.replace(/^([ \t]*\|)[^|\r\n]*/, `$1 ${mark.replace("$", "$$$$")} `);
  const lines = prepared.lines.map((old, index) => (index === line ? marked : old));
  const rotated = { ...prepared, lines, message: note };
  // Org aligns only when the line has changed its length.
  const settled = marked.length === text.length ? rotated : align(rotated);
  const field = unmarked ? number + 1 : number;
  return {
    ...settled,
    point: { line, column: field === 0 ? 0 : fieldStart(settled.lines[line], field) },
  };
};

/** A command that first applies the formulas to a line marked for it. */
const afterFormulas =
  (step: Step): CoreCommand =>
  (ctx) => {
    const table = tableAt(ctx);
    return (
      table && editOf(ctx.src, table.block, run(marked(ctx, table.block), step)(table.state))
    );
  };

export const alignTable = tableCommand(align);
/** C-c C-c in a table: aligns it, after the formulas of a line marked for them. */
export const alignTableAfterFormulas = afterFormulas((state) => {
  const aligned = align(state);
  const { line, column } = aligned.point;
  const text = lineAtPoint(aligned);
  // Inside a rule Org comes back no further than its first bar.
  const pastLastBar = lineAtPoint(state).slice(state.point.column).trim() === "";
  if (DATA_LINE.test(text) || pastLastBar) return aligned;
  return { ...aligned, point: { line, column: Math.min(column, text.indexOf("|") + 1) } };
});
export const nextTableField = afterFormulas(nextField);
export const previousTableField = afterFormulas(previousField);
export const nextTableRow = afterFormulas(nextRow);
export const insertTableColumn = tableCommand(insertColumn);
export const deleteTableColumn = tableCommand(deleteColumn);
export const moveTableColumnLeft = tableCommand(moveColumn(true));
export const moveTableColumnRight = tableCommand(moveColumn(false));
export const insertTableRow = tableCommand(insertRow(false));
export const insertTableRowBelow = tableCommand(insertRow(true));
export const killTableRow = tableCommand(killRow);
export const moveTableRowUp = tableCommand(moveRow(true));
export const moveTableRowDown = tableCommand(moveRow(false));
export const insertTableRule = tableCommand(insertRule(false));
export const insertTableRuleAbove = tableCommand(insertRule(true));
export const tableRuleAndMove = tableCommand(ruleAndMove(false));
export const tableRuleAndMoveSameColumn = tableCommand(ruleAndMove(true));
export const rotateTableMarks = tableCommand(rotateMarks);

/**
 * RET in a table as `org-return` has it: the next row, except before the
 * first bar and after the last one, where it is an ordinary newline and
 * this does not apply.
 */
export const returnInTable: CoreCommand = (ctx) => {
  const table = tableAt(ctx);
  if (table === undefined) return undefined;
  const text = lineAtPoint(table.state);
  const { column } = table.state.point;
  return isBlank(text.slice(0, column)) || isBlank(text.slice(column))
    ? undefined
    : nextTableRow(ctx);
};
