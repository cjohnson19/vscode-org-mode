/**
 * The formula uses something this evaluator does not cover. Calc would carry
 * on, often with a symbolic result; the port stops instead of guessing, and
 * `construct` says what it stopped at.
 */
export class Unsupported extends Error {
  constructor(readonly construct: string) {
    super(`Unsupported in a table formula: ${construct}`);
  }
}

/** Calc itself reports an error here, which Org writes to the field as `#ERROR`. */
export class CalcError extends Error {}

export const unsupported = (construct: string): never => {
  throw new Unsupported(construct);
};
