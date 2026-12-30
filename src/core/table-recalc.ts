import { Unsupported } from "./calc/errors";
import { CommandContext, CoreCommand, EditResult, minimalChange } from "./edit";
import { elementPathAt } from "./entry";
import { TABLE } from "./patterns";
import { entryProperty } from "./properties";
import { ownerAtCursor } from "./selection";
import { endsWithNewline, isBlank, lineAt } from "./source";
import {
  Column,
  TableOptions,
  alignField,
  alignLines,
  fieldWidth,
  isRule,
  tableColumns,
} from "./table";
import { DurationUnit, FormulaSettings, evaluateFormula, substituteNames } from "./table-formula";
import { remoteRange } from "./table-remote";
import {
  Block,
  Step,
  TableState,
  align,
  columnNumber,
  editOf,
  eolOf,
  fieldStart,
  optionsOf,
  stateOf,
  stop,
  tableAt,
  tableBlock,
} from "./table-state";
import {
  FieldPosition,
  Sheet,
  TableError,
  analyze,
  dataLineOf,
  fieldAt,
  isName,
  markOf,
  setField,
  targetsOf,
  withFirstAndLast,
} from "./table-sheet";

// `org-table-recalculate`: the formulas of a `#+TBLFM:` line applied to the
// table above it. Column formulas go first, line by line, and leave alone
// the fields that have a formula of their own; those are computed after.

export interface Equation {
  /** The left side: `$3`, `@2$4`, `@3`, a range or the name of a field. */
  target: string;
  formula: string;
}

/** `org-split-string`: a separator at either end of the text delimits nothing. */
const splitString = (text: string, separator: RegExp): string[] => {
  const pieces = text.split(separator);
  if (pieces.length === 1) return pieces;
  const first = pieces[0] === "" ? 1 : 0;
  const last = pieces[pieces.length - 1] === "" ? pieces.length - 1 : pieces.length;
  return pieces.slice(first, last);
};

export const FORMULA_LINE = /^[ \t]*#\+TBLFM: *(.*)/i;

const EQUATION = /^(@[-+I<>0-9.$@]+|\$([_a-zA-Z0-9]+|[<>]+)) *= *(.*[^ \t])/i;

/** `org-table-get-stored-formulas`: the formulas of one `#+TBLFM:` line. */
export const storedFormulas = (line: string | undefined): Equation[] => {
  const match = line === undefined ? null : FORMULA_LINE.exec(line);
  if (!match) return [];
  const equations = splitString(match[1], / *:: */).flatMap((text): Equation[] => {
    const parts = EQUATION.exec(text);
    if (!parts) return [];
    const [, reference, name, formula] = parts;
    // A `$name` that is no column number can only be a named field.
    const isField = name !== undefined && !/^\$([0-9]+|[<>]+)$/.test(reference);
    return [{ target: isField ? name : reference, formula }];
  });
  const repeated = equations.find(
    ({ target }, index) => equations.findIndex((other) => other.target === target) < index,
  );
  if (repeated) {
    throw new TableError(
      `Double definition ‘${repeated.target}=’ in TBLFM line, please fix by hand`,
    );
  }
  return equations;
};

/** The `#+TBLFM:` line a table's formulas are read from: the first after it, blank lines aside. */
export const formulaLineAfter = (lines: string[], end: number): number | undefined => {
  const next = lines.findIndex((line, index) => index >= end && !isBlank(line));
  return next !== -1 && FORMULA_LINE.test(lines[next]) ? next : undefined;
};

/** The left side of a formula with `$<` and `@>` as numbers, after Org's checks of it. */
const resolvedTarget = (sheet: Sheet, { target }: Equation, all: Equation[]): string => {
  if (/^@-?I+/i.test(target)) {
    throw new TableError("Can’t assign to hline relative reference");
  }
  const resolved = withFirstAndLast(sheet, target);
  if (/^\$[<>]/.test(target) && all.some((other) => other.target === resolved)) {
    throw new TableError(
      `"${target}=" formula tries to overwrite existing formula for column ${resolved}`,
    );
  }
  return resolved;
};

/** `org-table-expand-lhs-ranges`: one formula for each field its left side covers. */
const expanded = (sheet: Sheet, { target, formula }: Equation, cursor: number): Equation[] => {
  if (/^@[-+0-9]+\$-?[0-9]+$/.test(target) || isName(target)) return [{ target, formula }];
  const targets = /^@[0-9]+$/.test(target)
    ? Array.from({ length: sheet.columns }, (_, index) => `${target}$${index + 1}`)
    : targetsOf(sheet, target, { line: cursor, column: 1 });
  return targets.map((field) => ({ target: field, formula }));
};

/** `org-table-goto-field`: where a named field or an `@R$C` reference is. */
const fieldOf = (sheet: Sheet, reference: string): FieldPosition => {
  const named = sheet.namedFields.get(reference);
  if (named) return named;
  const match = /^@([1-9][0-9]*)\$([1-9][0-9]*)$/.exec(reference);
  if (!match) throw new TableError(`Unknown field: ${reference}`);
  const line = sheet.dataLines[Number(match[1]) - 1];
  if (line === undefined) throw new TableError(`Invalid row number in ${reference}`);
  return { line, column: Number(match[2]) };
};

const key = ({ line, column }: FieldPosition): string => `${line}:${column}`;

/** The reference Org compares to find two formulas for one field. */
const canonical = (sheet: Sheet, reference: string): string => {
  const named = sheet.namedFields.get(reference);
  return named ? `@${dataLineOf(sheet, named.line)}$${named.column}` : reference;
};

const checkSingleFormulas = (sheet: Sheet, fields: Equation[]): void => {
  const references = fields.map(({ target }) => canonical(sheet, target));
  const repeated = references.find((reference, index) => references.indexOf(reference) < index);
  if (repeated) {
    throw new TableError(`Several field/range formulas try to set ${repeated}`);
  }
};

const CALCULATION_MARKS = ["!", "$", "^", "_", "#", "*"];
const SKIPPED_MARKS = ["_", "^", "!", "$", "/"];

/** The first data line under the header: after a rule that has data lines on both sides. */
const firstBodyLine = ({ rows, dataLines }: Sheet): number => {
  const rule = rows.findIndex((row, index) => row === undefined && index > dataLines[0]);
  const body = rule === -1 ? undefined : dataLines.find((line) => line > rule);
  return body ?? 0;
};

/**
 * The lines Org searches for column formulas. In a table with marks in its
 * first column those are the lines marked `#` or `*`; otherwise every data
 * line below the header.
 */
const candidateLines = (sheet: Sheet, cursor: number, all: boolean): number[] => {
  if (!all) return sheet.rows[cursor] === undefined ? [] : [cursor];
  const marked = sheet.rows.some((row) => CALCULATION_MARKS.includes(markOf(row)));
  if (marked) {
    return sheet.dataLines.filter((line) => ["#", "*"].includes(markOf(sheet.rows[line])));
  }
  const from = firstBodyLine(sheet);
  return sheet.dataLines.filter((line) => line >= from);
};

/** Whether the last field of a table line lacks its closing bar. */
const isOpen = (line: string): boolean => !isRule(line) && !/\|[ \t]*$/.test(line);

interface Progress {
  sheet: Sheet;
  /** The line Org's point is on, which decides how many columns it believes the table has. */
  point: number;
  written: Written[];
}

export type Scope = "line" | "all";

/** A field a formula set, with its value as the formula gave it, blanks at its ends included. */
export interface Written extends FieldPosition {
  value: string;
}

/**
 * A table line with the fields a formula set written the way Org writes a
 * value into a table it has yet to align, ` value |`, and the others as
 * they were.
 */
const withValues = (line: string, row: string[], written: Written[]): string => {
  const opening = /^[ \t]*\|?/.exec(line)?.[0] ?? "";
  const pieces = line.slice(opening.length).split("|");
  const last = pieces[pieces.length - 1];
  const closed = isBlank(last);
  const cells = closed ? pieces.slice(0, -1) : pieces;
  const fields = row.map((value, index) => {
    const set = written.find(({ column }) => column === index + 1);
    if (set) return ` ${set.value} `;
    return index < cells.length ? cells[index] : ` ${value} `;
  });
  // Org leaves a blank after a bar it adds, for a new column or to close a row.
  const added = row.length > cells.length || !closed;
  return `${opening}${fields.join("|")}|${closed ? last : ""}${added ? " " : ""}`;
};

export interface Recalculated {
  lines: string[];
  /**
   * Whether a field with a formula of its own was set aside for it, which
   * has Org align the table again even where every new value fits.
   */
  marked: boolean;
  written: Written[];
}

/** The value of a formula, with the field it is for named in what goes wrong. */
const computed = (
  formula: string,
  target: string,
  sheet: Sheet,
  at: FieldPosition,
  settings: FormulaSettings,
): string => {
  try {
    return evaluateFormula(formula, sheet, at, settings);
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    throw new Unsupported(`${error.construct}, in the formula for ${target}`);
  }
};

/**
 * Applies the formulas to the lines of a table and returns its rows, or
 * undefined when there is no formula to apply. `cursor` is the table line
 * the cursor is on. Nothing is half done: an error Org would stop at, or a
 * formula this port cannot compute, is thrown before any field changes.
 */
export const recalculate = (
  lines: string[],
  formulaLine: string | undefined,
  cursor: number,
  scope: Scope,
  settings: FormulaSettings,
): Recalculated | undefined => {
  const stored = storedFormulas(formulaLine);
  if (stored.length === 0) return undefined;
  const sheet = analyze(lines);
  const all = scope === "all";
  const equations = [...stored]
    .sort((a, b) => (a.target < b.target ? -1 : a.target > b.target ? 1 : 0))
    .map((equation) => ({
      target: resolvedTarget(sheet, equation, stored),
      formula: substituteNames(withFirstAndLast(sheet, equation.formula), sheet, settings),
    }));
  const isColumn = ({ target }: Equation): boolean => /^\$[0-9]+$/.test(target);
  const columns = equations.filter(isColumn);
  const fields = equations
    .filter((equation) => !isColumn(equation))
    .flatMap((equation) => expanded(sheet, equation, cursor));
  checkSingleFormulas(sheet, fields);
  const lineOfRow = (reference: string): number | undefined => {
    const row = /^@([0-9]+)/.exec(reference);
    if (!row) return undefined;
    if (Number(row[1]) > sheet.dataLines.length) {
      throw new TableError(`Invalid row number in ${reference}`);
    }
    return sheet.dataLines[Number(row[1]) - 1];
  };
  const own = new Set(
    fields
      .filter(({ target }) => {
        const line = sheet.namedFields.get(target)?.line ?? lineOfRow(target);
        return all || line === cursor;
      })
      .map(({ target }) => key(fieldOf(sheet, target))),
  );
  const candidates = candidateLines(sheet, cursor, all);
  const columnFields = candidates
    .filter((line) => !SKIPPED_MARKS.includes(markOf(sheet.rows[line])))
    .flatMap((line) =>
      columns.map(({ target, formula }) => ({
        formula,
        at: { line, column: Number(target.slice(1)) },
      })),
    );
  // Going to the field of a column formula closes a last field that has no
  // bar after it. One that stays open is not a column Org counts, and
  // writing to it stops Org with an error.
  const fieldsOn = (line: number): number => (sheet.rows[line] ?? []).length;
  const stillOpen = (line: number): boolean =>
    isOpen(lines[line]) &&
    !columnFields.some(({ at }) => at.line === line && at.column >= fieldsOn(line));
  const columnsIn = (current: Sheet, line: number): number => {
    if (isRule(lines[line])) return (lines[line].match(/[+|]/g) ?? []).length - 1;
    return (current.rows[line] ?? []).length - (stillOpen(line) ? 1 : 0);
  };
  const ragged = [...own].some((field) => {
    const [line, column] = field.split(":").map(Number);
    return column > fieldsOn(line);
  });
  if (ragged && columnFields.length > 0) {
    throw new Unsupported("a field formula for a column its row does not have");
  }
  // A field Org reads back has lost the blanks at the ends of what was written.
  const write = (progress: Progress, at: FieldPosition, value: string): Progress => ({
    ...progress,
    sheet: setField(progress.sheet, at, value.replace(/^ +| +$/g, "")),
    written: [...progress.written.filter((field) => key(field) !== key(at)), { ...at, value }],
  });
  const afterColumns = columnFields.reduce<Progress>(
    (progress, { formula, at }) => {
      if (at.column === 0) throw new Unsupported("a formula for column 0");
      if (isOpen(lines[at.line]) && at.column > fieldsOn(at.line)) {
        throw new Unsupported("a new column in a row that has no closing bar");
      }
      // Org adds the columns a row lacks before it looks whether to skip the field.
      const wide = setField(progress.sheet, at, fieldAt(progress.sheet, at.line, at.column));
      const padded = { ...progress, sheet: wide };
      return own.has(key(at))
        ? padded
        : write(padded, at, computed(formula, `$${at.column}`, wide, at, settings));
    },
    {
      sheet,
      written: [],
      point: candidates.length > 0 ? candidates[candidates.length - 1] : all ? 0 : cursor,
    },
  );
  const done = fields.reduce((progress, { target, formula }) => {
    const { sheet: current, point } = progress;
    const at = fieldOf(current, target);
    if (at.column > 1000) throw new TableError("Formula column target too large");
    if (at.column > columnsIn(current, point)) {
      throw new TableError("Missing columns in the table.  Aborting");
    }
    if (at.column > (current.rows[at.line] ?? []).length) {
      throw new Unsupported("a field formula for a column its row does not have");
    }
    if (stillOpen(at.line) && at.column === fieldsOn(at.line)) {
      throw new TableError("Wrong type argument: number-or-marker-p, nil");
    }
    return {
      ...write(progress, at, computed(formula, target, current, at, settings)),
      point: at.line,
    };
  }, afterColumns);
  return {
    lines: lines.map((line, index) => {
      const row = done.sheet.rows[index];
      return row === undefined || row === sheet.rows[index]
        ? line
        : withValues(
            line,
            row,
            done.written.filter((field) => field.line === index),
          );
    }),
    marked: own.size > 0,
    written: done.written,
  };
};

/** `#+CONSTANTS: c=299792458. pi=3.14` lines, the later ones first in line to be found. */
const fileConstants = (ctx: CommandContext): [string, string][] =>
  (ctx.settings.keywords.CONSTANTS ?? [])
    .flatMap((value) => value.split(/\s+/))
    .map((word) => /^([^=]+)=(.*)$/.exec(word))
    .flatMap((match) => (match ? [[match[1], match[2]] as [string, string]] : []));

/**
 * What formulas take from outside the table, with the cursor of `ctx` in the
 * table and `lines` the text other tables are read from.
 */
const settingsOf = (ctx: CommandContext, lines = ctx.src.lines): FormulaSettings => ({
  durationFormat: ctx.config.get<DurationUnit>("tableDurationCustomFormat", "hours"),
  padHours: ctx.config.get("tableDurationHourZeroPadding", true),
  constants: new Map([
    ...Object.entries(ctx.config.get<Record<string, string>>("tableFormulaConstants", {})),
    ...fileConstants(ctx),
  ]),
  property: (name) =>
    entryProperty(ctx, ownerAtCursor(ctx), name, { inherit: true }) ?? undefined,
  remote: remoteRange(ctx, lines, lineAt(ctx.src, ctx.cursor), () => settingsOf(ctx, lines)),
});

const REFUSED = "Table left as it is: no support for";

/** Runs `step`, turning an error Org would signal into its message and no change. */
const attempt =
  (step: Step): Step =>
  (state) => {
    try {
      return step(state);
    } catch (error) {
      if (error instanceof TableError) return stop(state, error.message);
      if (error instanceof Unsupported) return stop(state, `${REFUSED} ${error.construct}`);
      throw error;
    }
  };

/**
 * The aligned lines of a table with new values justified where they stand,
 * when each fits its column. In a table it has just aligned, Org does not
 * align again, so a column can stay wider than its fields need.
 */
const inPlace = (
  aligned: string[],
  written: Written[],
  columns: Column[],
  options: TableOptions,
): string[] | undefined => {
  const fits = written.every(
    ({ column, value }) =>
      column <= columns.length && fieldWidth(value, options) <= columns[column - 1].width,
  );
  if (!fits) return undefined;
  return aligned.map((line, index) => {
    const here = written.filter((field) => field.line === index);
    if (here.length === 0) return line;
    const opening = /^[ \t]*\|/.exec(line)?.[0] ?? "";
    const cells = line.slice(opening.length).split("|");
    const justified = cells.map((cell, at) => {
      const set = here.find(({ column }) => column === at + 1);
      return set ? alignField(set.value, columns[at], options) : cell;
    });
    return opening + justified.join("|");
  });
};

interface Pass {
  state: TableState;
  /** The columns of the table's last alignment, once Org has aligned it. */
  layout?: Column[];
}

/** `org-table-recalculate` for the table of a state, which ends by aligning it if it has to. */
const recalculationPass =
  (formulaLine: string | undefined, scope: Scope, settings: FormulaSettings) =>
  ({ state, layout }: Pass): Pass => {
    const { line, column } = state.point;
    const result = recalculate(state.lines, formulaLine, line, scope, settings);
    if (result === undefined) return { state, layout };
    const { lines, marked, written } = result;
    const field = columnNumber(state.lines[line], column);
    const kept =
      layout && !marked ? inPlace(state.lines, written, layout, state.options) : undefined;
    const point = (text: string[]) => ({ line, column: fieldStart(text[line], field) });
    if (kept !== undefined) return { state: { ...state, lines: kept, point: point(kept) }, layout };
    const aligned = align({ ...state, lines, point: point(lines) });
    return { state: aligned, layout: tableColumns(aligned.lines, state.options) };
  };

const recalculation =
  (formulaLine: string | undefined, scope: Scope, settings: FormulaSettings): Step =>
  (state) =>
    recalculationPass(formulaLine, scope, settings)({ state }).state;

const sameLines = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((line, index) => line === b[index]);

const MOST_ITERATIONS = 10;

/** `org-table-iterate`: recalculates the whole table until it stops changing. */
const iteration =
  (formulaLine: string | undefined, settings: FormulaSettings): Step =>
  (state) => {
    const once = recalculationPass(formulaLine, "all", settings);
    const rounds = Array.from({ length: MOST_ITERATIONS }, (_, index) => index + 1);
    const { pass, settledAfter } = rounds.reduce(
      (sofar, round) => {
        if (sofar.settledAfter !== undefined) return sofar;
        const next = once(sofar.pass);
        const settled = sameLines(next.state.lines, sofar.pass.state.lines);
        return { pass: next, settledAfter: settled ? round : undefined };
      },
      { pass: { state } as Pass, settledAfter: undefined as number | undefined },
    );
    const current = pass.state;
    if (settledAfter === undefined) {
      return { ...current, message: `No convergence after ${MOST_ITERATIONS} iterations` };
    }
    const message =
      settledAfter > 1
        ? `Convergence after ${settledAfter} iterations`
        : "Table was already stable";
    return { ...current, message };
  };

/** The formulas in force for a table: its first `#+TBLFM:` line. */
const formulaLineOf = ({ src }: CommandContext, block: Block): string | undefined => {
  const index = formulaLineAfter(src.lines, block.first + block.count);
  return index === undefined ? undefined : src.lines[index];
};

const inTable =
  (step: (ctx: CommandContext, block: Block) => Step): CoreCommand =>
  (ctx) => {
    const table = tableAt(ctx);
    return table && editOf(ctx.src, table.block, attempt(step(ctx, table.block))(table.state));
  };

/** `org-table-recalculate` for the line of the cursor. */
const lineRecalculation =
  (ctx: CommandContext, block: Block): Step =>
  (state) => ({
    ...recalculation(formulaLineOf(ctx, block), "line", settingsOf(ctx))(state),
    ...(formulaLineOf(ctx, block) === undefined
      ? {}
      : { message: "Re-applying formulas... done" }),
  });

/** C-c * in a table: applies the formulas to the current line. */
export const recalculateTableLine: CoreCommand = inTable(lineRecalculation);

// `org-table-auto-recalculate-regexp`.
const RECALCULATED_BY_ITSELF = /^[ \t]*\| *# *(\||$)/;

/**
 * `org-table-maybe-recalculate-line`: the formulas for the line of the
 * cursor, when a # in its first column asks for them each time the cursor
 * leaves a field. An error stops the steps that follow, as it does in Org.
 * A formula the port does not compute is reported, and the steps go on.
 */
export const marked =
  (ctx: CommandContext, block: Block): Step =>
  (state) => {
    if (!RECALCULATED_BY_ITSELF.test(state.lines[state.point.line])) return state;
    const { stopped, ...after } = attempt(lineRecalculation(ctx, block))(state);
    return stopped && !after.message?.startsWith(REFUSED) ? { ...after, stopped } : after;
  };

/** C-u C-c *: applies the formulas to the whole table. */
export const recalculateTable: CoreCommand = inTable((ctx, block) =>
  recalculation(formulaLineOf(ctx, block), "all", settingsOf(ctx)),
);

/** C-u C-u C-c *: recalculates the table until it no longer changes. */
export const iterateTable: CoreCommand = inTable((ctx, block) =>
  iteration(formulaLineOf(ctx, block), settingsOf(ctx)),
);

const AT_FORMULA_LINE = /^[ \t]*#\+TBLFM: /i;
const ANY_FORMULA_LINE = /^[ \t]*#\+TBLFM:/i;

const orgTableAt = (ctx: CommandContext, line: number): Block | undefined => {
  const { src, tree } = ctx;
  if (line < 0 || !TABLE.test(src.lines[line] ?? "")) return undefined;
  const inOrgTable = elementPathAt(src, tree, src.starts[line]).some(
    (element) => element.type === "table" && element.tableType === "org",
  );
  return inOrgTable ? tableBlock(src, line) : undefined;
};

/**
 * C-c C-c on a `#+TBLFM:` line, `org-table-calc-current-TBLFM`: applies the
 * formulas of that line to the whole table, whichever line of formulas it is.
 */
export const applyFormulaLine: CoreCommand = (ctx) => {
  const { src, cursor } = ctx;
  const line = lineAt(src, cursor);
  if (!AT_FORMULA_LINE.test(src.lines[line] ?? "")) return undefined;
  const above = src.lines
    .slice(0, line)
    .reduce((last, text, index) => (ANY_FORMULA_LINE.test(text) ? last : index), -1);
  const block = orgTableAt(ctx, above);
  if (block === undefined) return undefined;
  const lines = src.lines.slice(block.first, block.first + block.count);
  // Org computes with point at the end of the table's last line.
  const end = { line: lines.length - 1, column: lines[lines.length - 1].trimEnd().length };
  const inside = { ...ctx, cursor: src.starts[block.first] };
  const step = attempt(recalculation(src.lines[line], "all", settingsOf(inside)));
  const { changes, message } = editOf(src, block, step(stateOf(ctx, block, lines, end)));
  return { changes, ...(message === undefined ? {} : { message }) };
};

const PLOT_LINE = /^[ \t]*#\+plot:/i;

/**
 * C-c C-c at the very start of a table, or on a `#+NAME:` line or its like
 * above one. There the table itself is at the cursor, not one of its lines,
 * and Org recalculates all of it. Undefined when it has no formulas.
 */
export const recalculateTableFromStart: CoreCommand = (ctx) => {
  const { src, tree, cursor } = ctx;
  const line = lineAt(src, cursor);
  const table = elementPathAt(src, tree, cursor).find(
    (element) => element.type === "table" && element.tableType === "org",
  );
  if (table === undefined || PLOT_LINE.test(src.lines[line])) return undefined;
  const first = lineAt(src, table.postAffiliated);
  const atStart = line < first || cursor === src.starts[first];
  const block = atStart ? orgTableAt(ctx, first) : undefined;
  if (block === undefined || formulaLineOf(ctx, block) === undefined) return undefined;
  const result = recalculateTable({ ...ctx, cursor: src.starts[first] });
  return result && { ...result, cursor: undefined };
};

/** The Org tables of the text, by their first lines. */
const tablesOf = (ctx: CommandContext): Block[] =>
  ctx.src.lines
    .map((text, line) =>
      TABLE.test(text) && !TABLE.test(ctx.src.lines[line - 1] ?? "")
        ? orgTableAt(ctx, line)
        : undefined,
    )
    .filter((block): block is Block => block !== undefined);

/** The lines of a text with the lines of one of its tables replaced. */
const withTable = (lines: string[], block: Block, table: string[]): string[] => [
  ...lines.slice(0, block.first),
  ...table,
  ...lines.slice(block.first + block.count),
];

const tableLines = (lines: string[], block: Block): string[] =>
  lines.slice(block.first, block.first + block.count);

/**
 * `org-table-recalculate` without aligning on every table of the text, top
 * to bottom, each with point at its start.
 */
const recalculateEvery = (ctx: CommandContext, blocks: Block[], lines: string[]): string[] =>
  blocks.reduce((current, block) => {
    const formula = formulaLineAfter(current, block.first + block.count);
    const inside = { ...ctx, cursor: ctx.src.starts[block.first] };
    const result = recalculate(
      tableLines(current, block),
      formula === undefined ? undefined : current[formula],
      0,
      "all",
      settingsOf(inside, current),
    );
    return result === undefined ? current : withTable(current, block, result.lines);
  }, lines);

/**
 * Where a cursor at `column` of a table line is once formulas have written
 * new values into the line: at the start of its field when that field was
 * written again, and where it was in the field otherwise.
 */
const columnAfter = (before: string, after: string, column: number): number => {
  const bars = (line: string): number[] =>
    Array.from(line).flatMap((character, index) => (character === "|" ? [index] : []));
  const field = bars(before).filter((bar) => bar < column).length - 1;
  if (field < 0) return column;
  const span = (line: string): [number, number] => {
    const at = bars(line);
    return [at[field] + 1, at[field + 1] ?? line.length];
  };
  const [oldStart, oldEnd] = span(before);
  const [newStart, newEnd] = span(after);
  return before.slice(oldStart, oldEnd) === after.slice(newStart, newEnd)
    ? newStart + column - oldStart
    : newStart;
};

/**
 * The edit that leaves every table aligned with the lines given for it.
 * Org replaces each line that aligning changes, which takes a cursor inside
 * one to the start of the line below.
 */
const alignedEdit = (
  ctx: CommandContext,
  blocks: Block[],
  lines: string[],
  message?: string,
): EditResult => {
  const { src, cursor } = ctx;
  const options = optionsOf(ctx);
  const eol = eolOf(src);
  const aligned = blocks.reduce(
    (current, block) =>
      withTable(current, block, alignLines(tableLines(current, block), options)),
    lines,
  );
  const lastLine = aligned.length - 1;
  const open = !endsWithNewline(src, lastLine);
  // A last line without a newline gains one when Org writes it again.
  const ending = (line: number): string =>
    line === lastLine && open && aligned[line] === lines[line] ? "" : eol;
  const text = (from: number, to: number): string =>
    aligned
      .slice(from, to)
      .map((line, index) => line + ending(from + index))
      .join("");
  const at = lineAt(src, cursor);
  const column = cursor - src.starts[at];
  const replaced = column > 0 && aligned[at] !== lines[at];
  return {
    changes: blocks
      .map((block) => {
        const end = block.first + block.count;
        const before = src.text.slice(src.starts[block.first], src.starts[end]);
        return minimalChange(src.starts[block.first], before, text(block.first, end));
      })
      .filter((change) => change.start !== change.end || change.text !== ""),
    cursor: replaced
      ? text(0, at + 1).length
      : text(0, at).length + columnAfter(src.lines[at] ?? "", lines[at] ?? "", column),
    ...(message === undefined ? {} : { message }),
  };
};

/** Runs a command on all the tables, leaving the text alone where Org would stop with an error. */
const onEveryTable =
  (edit: (ctx: CommandContext, blocks: Block[]) => EditResult): CoreCommand =>
  (ctx) => {
    try {
      return edit(ctx, tablesOf(ctx));
    } catch (error) {
      if (error instanceof TableError) return { changes: [], message: error.message };
      if (error instanceof Unsupported) {
        return { changes: [], message: `${REFUSED} ${error.construct}` };
      }
      throw error;
    }
  };

/** `org-table-recalculate-buffer-tables`: recalculates and aligns every table. */
export const recalculateBufferTables: CoreCommand = onEveryTable((ctx, blocks) =>
  alignedEdit(ctx, blocks, recalculateEvery(ctx, blocks, ctx.src.lines)),
);

/**
 * `org-table-iterate-buffer-tables`: recalculates every table until none of
 * them changes any more, so that tables which refer to each other settle.
 */
export const iterateBufferTables: CoreCommand = onEveryTable((ctx, blocks) => {
  const rounds = Array.from({ length: MOST_ITERATIONS }, (_, index) => index + 1);
  const { lines, settledAfter } = rounds.reduce(
    (sofar, round) => {
      if (sofar.settledAfter !== undefined) return sofar;
      const next = recalculateEvery(ctx, blocks, sofar.lines);
      return { lines: next, settledAfter: sameLines(next, sofar.lines) ? round : undefined };
    },
    { lines: ctx.src.lines, settledAfter: undefined as number | undefined },
  );
  const message =
    settledAfter === undefined
      ? `No convergence after ${MOST_ITERATIONS} iterations`
      : `Convergence after ${settledAfter} iterations`;
  return alignedEdit(ctx, blocks, lines, message);
});
