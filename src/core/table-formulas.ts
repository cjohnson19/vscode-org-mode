import { matchAll } from "./iterate";
import { escapeRegExp } from "./patterns";
import { Step, stop } from "./table-state";

export interface FormulaFix {
  key: "$" | "@";
  /** Reference numbers to rewrite. */
  replace?: Record<string, string>;
  /** Numbers above `limit` move by `delta`. */
  limit?: number;
  delta?: number;
  /** A row or column whose own formulas go. */
  remove?: number;
}

const insideRemote = (line: string, offset: number): boolean =>
  matchAll(/remote\([^)]+?\)/g, line).some(
    (match) => match.index <= offset && offset <= match.index + match[0].length,
  );

const removedTerm = ({ key, remove }: FormulaFix): RegExp =>
  key === "$"
    ? new RegExp(String.raw`(?:@[0-9]+)?\$${remove}=.*?(?:::|$)`, "g")
    : new RegExp(String.raw`@${remove}\$[0-9]+=.*?(?:::|$)`, "g");

/** A term that ends a range cannot be removed: Org gives up on the formulas there. */
const withoutRemovedTerms = (
  line: string,
  fix: FormulaFix,
): { line: string; invalid?: string } => {
  if (fix.remove === undefined) return { line };
  const terms = matchAll(removedTerm(fix), line).filter(
    (match) => !insideRemote(line, match.index + match[0].length),
  );
  const invalidAt = terms.findIndex((match) => line[match.index - 1] === ".");
  const removed = invalidAt === -1 ? terms : terms.slice(0, invalidAt);
  const kept = removed.reduce(
    ({ text, at }, match) => ({
      text: text + line.slice(at, match.index),
      at: match.index + match[0].length,
    }),
    { text: "", at: 0 },
  );
  return {
    line: kept.text + line.slice(kept.at),
    invalid: terms[invalidAt]?.[0],
  };
};

const renumbered = (line: string, fix: FormulaFix): string =>
  line.replace(
    new RegExp(`${escapeRegExp(fix.key)}([0-9]+)`, "g"),
    (reference: string, digits: string, offset: number) => {
      if (insideRemote(line, offset + reference.length)) return reference;
      if (fix.replace && digits in fix.replace) {
        return fix.key + fix.replace[digits];
      }
      return fix.limit !== undefined && Number(digits) > fix.limit
        ? fix.key + (Number(digits) + (fix.delta ?? 0))
        : reference;
    },
  );

/** `org-table-fix-formulas`: keeps `#+TBLFM:` references on the rows and columns they meant. */
export const fixFormulas =
  (fix: FormulaFix): Step =>
  (state) => {
    const fixed = state.formulas.reduce<{ lines: string[]; invalid?: string }>(
      (acc, formula) => {
        if (acc.invalid) return { ...acc, lines: [...acc.lines, formula] };
        const { line, invalid } = withoutRemovedTerms(formula, fix);
        return {
          lines: [...acc.lines, invalid ? line : renumbered(line, fix)],
          invalid,
        };
      },
      { lines: [] },
    );
    const changed = fixed.lines.some(
      (line, index) => line !== state.formulas[index],
    );
    const updated = { ...state, formulas: fixed.lines };
    if (fixed.invalid) {
      return stop(
        updated,
        `Change makes TBLFM term ${fixed.invalid} invalid, use undo to recover`,
      );
    }
    return changed
      ? { ...updated, message: "The formulas in #+TBLFM have been updated" }
      : updated;
  };
