import { CalcError, Unsupported, unsupported } from "./errors";
import { FUNCTIONS } from "./functions";
import { isReal, isZero } from "./number";
import { Node, parseCalc } from "./parse";
import {
  CalcModes,
  NAN,
  Value,
  formatValue,
  isVec,
  vecOf,
} from "./value";

export { CalcModes, FloatFormat, ORG_MODES } from "./value";
export { Unsupported } from "./errors";

/** `calcFunc-if`, which evaluates only the branch its condition selects. */
const evaluateIf = (args: Node[], modes: CalcModes): Value => {
  if (args.length !== 3) return unsupported(`if with ${args.length} arguments`);
  const condition = evaluate(args[0], modes);
  if (!isReal(condition)) return unsupported("a condition that is not a number");
  return evaluate(args[isZero(condition) ? 2 : 1], modes);
};

const variable = (name: string): Value => {
  if (name === "nan") return NAN;
  if (name === "inf") return { type: "special", name };
  return name === "uinf" ? unsupported("uinf") : { type: "var", name };
};

/** `math-normalize`: the value of an expression, its arguments first. */
const evaluate = (node: Node, modes: CalcModes): Value => {
  if (node.type === "number") return node.value;
  if (node.type === "variable") return variable(node.name);
  if (node.type === "string") {
    return vecOf(Array.from(node.text, (char) => BigInt(char.charCodeAt(0))));
  }
  if (node.type === "vector") {
    return vecOf(node.items.map((item) => evaluate(item, modes)));
  }
  if (node.name === "if") return evaluateIf(node.args, modes);
  const apply = Object.prototype.hasOwnProperty.call(FUNCTIONS, node.name)
    ? FUNCTIONS[node.name]
    : unsupported(`the function ${node.name}`);
  return apply(
    node.args.map((arg) => evaluate(arg, modes)),
    modes,
  );
};

/** `math-constp`: a number, or a vector of them. */
const isConstant = (a: Value): boolean =>
  isReal(a) || (isVec(a) && a.items.every(isConstant));

export type CalcResult =
  | { type: "value"; text: string }
  /** Calc reports an error, which Org shows as `#ERROR`. */
  | { type: "error"; message: string }
  /** The formula is outside what this port evaluates. */
  | { type: "unsupported"; construct: string };

/**
 * `calc-eval` as Org calls it: the formula's value as text. With
 * `numberOnly`, Org's request for a number, anything else is an error.
 */
export const calcEval = (
  formula: string,
  modes: CalcModes,
  numberOnly = false,
): CalcResult => {
  try {
    const values = parseCalc(formula, modes.prec).map((node) => evaluate(node, modes));
    if (numberOnly && values.length !== 1) {
      return { type: "error", message: "Single value expected" };
    }
    if (numberOnly && !isConstant(values[0])) {
      return { type: "error", message: "Number expected" };
    }
    return {
      type: "value",
      text: values.map((value) => formatValue(value, modes)).join(", "),
    };
  } catch (error) {
    if (error instanceof CalcError) return { type: "error", message: error.message };
    if (error instanceof Unsupported) {
      return { type: "unsupported", construct: error.construct };
    }
    // The reader and the evaluator recurse, which a very long formula can exhaust.
    if (error instanceof RangeError) {
      return { type: "unsupported", construct: "a formula this long" };
    }
    throw error;
  }
};
