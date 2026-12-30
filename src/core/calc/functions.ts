import { unsupported } from "./errors";
import {
  ONE,
  Precision,
  Real,
  ZERO,
  absolute,
  add,
  ceiling,
  compare,
  divide,
  floor,
  integerDivide,
  isFloat,
  isInt,
  isReal,
  isZero,
  modulo,
  multiply,
  negate,
  normalize,
  round,
  scaleByTen,
  sign,
  subtract,
  toFloat,
  truncate,
} from "./number";
import { exp, factorial, ln, power, sqrt } from "./roots";
import { cos, sin, tan } from "./trig";
import {
  CalcModes,
  NAN,
  Special,
  Value,
  Vec,
  isNan,
  isQuotient,
  isSpecial,
  isText,
  isVariable,
  isVec,
} from "./value";

// The Calc functions a table formula can use here, each following its
// `calcFunc-` definition for real numbers. Where Calc would answer with
// something this port has no value for (a complex number, an expression left
// unevaluated), the function refuses with Unsupported.

type CalcFunction = (args: Value[], modes: CalcModes) => Value;

const TRUE = ONE;
const FALSE = ZERO;

// A float exponent past this makes an integer larger than Emacs computes.
const LARGEST_INTEGER_EXPONENT = 19000;

const describe = (a: Value): string => {
  if (isReal(a)) return "a number";
  if (isVec(a)) return "a vector";
  if (isText(a)) return "a string";
  if (isQuotient(a)) return "a division by zero";
  return isVariable(a) ? `the variable ${a.name}` : a.name;
};

const realOf = (a: Value, name: string): Real =>
  isReal(a) ? a : unsupported(`${name} of ${describe(a)}`);

/** Checks the argument count: Calc leaves a call with the wrong number unevaluated. */
const arity =
  (name: string, count: number, body: CalcFunction): CalcFunction =>
  (args, modes) =>
    args.length === count
      ? body(args, modes)
      : unsupported(`${name} with ${args.length} arguments`);

/** A function of one real number, which passes `nan` through. */
const unary = (name: string, body: (a: Real, modes: CalcModes) => Value): CalcFunction =>
  arity(name, 1, ([a], modes) => (isNan(a) ? a : body(realOf(a, name), modes)));

/** An operator on two real numbers. With `nan` on either side the result is `nan`. */
const arithmetic = (
  name: string,
  body: (a: Real, b: Real, modes: CalcModes) => Real,
): CalcFunction =>
  arity(name, 2, ([a, b], modes) => {
    if (isReal(a) && isReal(b)) return body(a, b, modes);
    const numbers = [a, b].every((side) => isNan(side) || isReal(side));
    return numbers ? NAN : unsupported(`${name} with ${describe(isReal(a) ? b : a)}`);
  });

const onReals = (
  name: string,
  body: (a: Real, b: Real, modes: CalcModes) => Value,
): CalcFunction =>
  arity(name, 2, ([a, b], modes) => body(realOf(a, name), realOf(b, name), modes));

const truth = (holds: boolean): bigint => (holds ? TRUE : FALSE);

const comparison = (name: string, holds: (order: number) => boolean): CalcFunction =>
  onReals(name, (a, b, modes) => truth(holds(compare(a, b, modes))));

/** `math-two-eq`: 1, 0, or undefined where Calc cannot tell. */
const twoEqual = (a: Value, b: Value, modes: CalcModes): bigint | undefined => {
  if (isVec(a) && isVec(b)) {
    if (a.items.length !== b.items.length) return FALSE;
    const pairs = a.items.map((item, index) => twoEqual(item, b.items[index], modes));
    if (pairs.includes(FALSE)) return FALSE;
    return pairs.includes(undefined) ? undefined : TRUE;
  }
  if (isVec(a) || isVec(b)) return isReal(a) || isReal(b) ? FALSE : undefined;
  if (isReal(a) && isReal(b)) return truth(compare(a, b, modes) === 0);
  return isVariable(a) && isVariable(b) && a.name === b.name ? TRUE : undefined;
};

const equality = (name: string, wanted: bigint): CalcFunction =>
  arity(name, 2, ([a, b], modes) => {
    const equal = twoEqual(a, b, modes);
    if (equal === undefined) return unsupported("a comparison Calc cannot decide");
    return truth(equal === wanted);
  });

const integerOf = (name: string, body: (a: Real, modes: CalcModes) => bigint): CalcFunction =>
  unary(name, (a, modes) =>
    isFloat(a) && a.exp > LARGEST_INTEGER_EXPONENT
      ? unsupported("an integer too large for Emacs to compute")
      : body(a, modes),
  );

const MOST_PLACES = BigInt(1000);

/**
 * `calcFunc-round` and its relatives, whose optional second argument says how
 * many decimal places to keep: `round(3.14159, 2)` is 3.14.
 */
const rounding = (name: string, body: (a: Real, modes: CalcModes) => bigint): CalcFunction => {
  const whole = integerOf(name, body);
  const toPlaces = onReals(name, (a, count, modes) => {
    const places = isFloat(count) && count.exp >= 0 ? truncate(count) : count;
    if (!isInt(places)) return unsupported(`${name} to a fraction of a place`);
    if (places > MOST_PLACES || places < -MOST_PLACES) return unsupported(`${name} to ${places} places`);
    if (places <= ZERO && isInt(a)) return a;
    const shift = Number(places);
    const scaled = scaleByTen(a, shift, { ...modes, preferFrac: true });
    return scaleByTen(whole([scaled], modes) as bigint, -shift, modes);
  });
  return (args, modes) => (args.length === 2 ? toPlaces : whole)(args, modes);
};

const extreme = (name: string, replaces: (order: number) => boolean): CalcFunction =>
  (args, modes) => {
    if (args.length === 0) return unsupported(`${name} of nothing`);
    return args
      .map((arg) => realOf(arg, name))
      .reduce((best, next) => (replaces(compare(best, next, modes)) ? next : best));
  };

/** `math-flatten-vector`. */
const flatten = (a: Value): Value[] => (isVec(a) ? a.items.flatMap(flatten) : [a]);

/** `math-flatten-many-vecs`: every element of the arguments. A bare argument must be a number. */
const flattenAll = (name: string, args: Value[]): Value[] =>
  args.flatMap((arg) => (isVec(arg) ? flatten(arg) : [realOf(arg, name)]));

const combine = (
  name: string,
  body: (a: Real, b: Real, p: Precision) => Real,
) => {
  const operator = arithmetic(name, body);
  return (a: Value, b: Value, modes: CalcModes): Value => operator([a, b], modes);
};

const plus = combine("+", add);
const times = combine("*", multiply);
const over = combine("/", divide);

const settle = (a: Value, modes: CalcModes): Value =>
  isReal(a) ? normalize(a, modes.prec) : a;

const raised = (modes: CalcModes, extra: number): CalcModes => ({
  ...modes,
  prec: modes.prec + extra,
});

const INFINITY: Special = { type: "special", name: "inf" };
const MINUS_INFINITY: Special = { type: "special", name: "-inf" };

const larger = (a: Value, b: Value, modes: CalcModes): Value => {
  if (isNan(a) || isNan(b)) return NAN;
  return compare(realOf(a, "vmax"), realOf(b, "vmax"), modes) === -1 ? b : a;
};

const smaller = (a: Value, b: Value, modes: CalcModes): Value => {
  if (isNan(a) || isNan(b)) return NAN;
  return compare(realOf(a, "vmin"), realOf(b, "vmin"), modes) === 1 ? b : a;
};

/**
 * `math-reduce-many-vecs`: folds the elements of the arguments from the left,
 * two digits above the working precision, and rounds once at the end.
 */
const reduction = (
  name: string,
  step: (a: Value, b: Value, modes: CalcModes) => Value,
  identity: Value,
): CalcFunction =>
  (args, modes) => {
    const high = raised(modes, 2);
    const folded = args.reduce<Value | undefined>((sofar, arg) => {
      if (!isVec(arg)) {
        const number = realOf(arg, name);
        return sofar === undefined ? number : step(sofar, number, high);
      }
      const items = [...(sofar === undefined ? [] : [sofar]), ...flatten(arg)];
      return items.length === 0
        ? identity
        : items.reduce((left, right) => step(left, right, high));
    }, undefined);
    return settle(folded ?? identity, modes);
  };

const sum = (items: Value[], modes: CalcModes): Value =>
  items.reduce((left, right) => plus(left, right, modes));

/** `calcFunc-vmean`. */
const mean: CalcFunction = (args, modes) => {
  const items = flattenAll("vmean", args);
  if (items.length === 0) return unsupported("vmean of nothing");
  const high = raised(modes, 2);
  return settle(over(sum(items, high), BigInt(items.length), high), modes);
};

/** `calcFunc-vmedian`. */
const median: CalcFunction = (args, modes) => {
  const items = flattenAll("vmedian", args).map((item) => realOf(item, "vmedian"));
  if (items.length === 0) return unsupported("vmedian of nothing");
  const sorted = [...items].sort((a, b) =>
    compare(a, b, modes) === -1 ? -1 : compare(b, a, modes) === -1 ? 1 : 0,
  );
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? divide(add(sorted[half - 1], sorted[half], modes), BigInt(2), modes)
    : sorted[half];
};

/** `math-covariance` of one sample with itself: the variance. */
const variance = (name: string, population: boolean): CalcFunction =>
  (args, modes) => {
    const items = flattenAll(name, args).map((item) => realOf(item, name));
    const count = items.length;
    if (count < (population ? 1 : 2)) return unsupported(`${name} of too few values`);
    const high = raised(modes, 2);
    const shift = divide(sum(items, high) as Real, BigInt(-count), high);
    const squares = items.map((item) => {
      const difference = add(item, shift, high);
      return multiply(difference, difference, high);
    });
    const divisor = BigInt(population ? count : count - 1);
    return settle(divide(sum(squares, high) as Real, divisor, high), modes);
  };

const deviation = (name: string, population: boolean): CalcFunction => {
  const spread = variance(name, population);
  return (args, modes) => sqrt(realOf(spread(args, modes), name), modes);
};

/** `calcFunc-vhmean`. */
const harmonicMean: CalcFunction = (args, modes) => {
  const items = flattenAll("vhmean", args).map((item) => realOf(item, "vhmean"));
  if (items.length === 0) return unsupported("vhmean of nothing");
  const high = raised(modes, 2);
  const inverses = items.map((item) => divide(ONE, item, high));
  return settle(divide(BigInt(items.length), sum(inverses, high) as Real, high), modes);
};

/** `calcFunc-vgmean`. */
const geometricMean: CalcFunction = (args, modes) => {
  const items = flattenAll("vgmean", args).map((item) => realOf(item, "vgmean"));
  if (items.length < 2) return unsupported("vgmean of fewer than two values");
  const high = raised(modes, 2);
  const product = items.reduce((left, right) => multiply(left, right, high));
  const root =
    items.length === 2
      ? sqrt(product, high)
      : power(product, { type: "frac", num: ONE, den: BigInt(items.length) }, high);
  return settle(root, modes);
};

/** `calcFunc-vcount`. */
const count: CalcFunction = (args) =>
  BigInt(
    args.reduce(
      (total, arg) =>
        total + (isVec(arg) ? flatten(arg).length : (realOf(arg, "vcount"), 1)),
      0,
    ),
  );

const isCharacterCode = (a: Value): a is bigint =>
  isInt(a) && a >= BigInt(32) && a <= BigInt(126);

/** `string(...)` around a vector of character codes, which Calc shows as the text. */
const string: CalcFunction = arity("string", 1, ([a]) => {
  if (!isVec(a) || !a.items.every(isCharacterCode)) {
    return unsupported("string() of anything but printable text");
  }
  return {
    type: "text",
    text: a.items.map((code) => String.fromCharCode(Number(code))).join(""),
  };
});

const isMatrix = (a: Vec): boolean => a.items.length > 0 && a.items.every(isVec);

/** `calcFunc-typeof`. */
const typeOf: CalcFunction = arity("typeof", 1, ([a]) => {
  if (isInt(a)) return BigInt(1);
  if (isReal(a)) return BigInt(isFloat(a) ? 3 : 2);
  if (isSpecial(a)) return BigInt(12);
  if (isVariable(a)) return BigInt(100);
  if (isVec(a) && !isMatrix(a)) return BigInt(101);
  return unsupported(`typeof ${describe(a)}`);
});

export const FUNCTIONS: Record<string, CalcFunction> = {
  "+": arithmetic("+", add),
  "-": arithmetic("-", subtract),
  "*": arithmetic("*", multiply),
  "/": arity("/", 2, ([a, b], modes) =>
    isReal(a) && isReal(b) && isZero(b)
      ? { type: "quotient", num: a, den: b }
      : over(a, b, modes),
  ),
  "^": arity("^", 2, ([a, b], modes) => {
    if (isNan(b)) return NAN;
    if (isNan(a)) return isReal(b) ? NAN : unsupported(`^ with ${describe(b)}`);
    return power(realOf(a, "^"), realOf(b, "^"), modes);
  }),
  "%": onReals("%", modulo),
  idiv: onReals("\\", integerDivide),
  mod: onReals("mod", modulo),
  neg: arity("neg", 1, ([a]) => {
    if (isNan(a)) return a;
    if (isSpecial(a) && a.name === "inf") return MINUS_INFINITY;
    return negate(realOf(a, "negation"));
  }),
  percent: arity("%", 1, ([a], modes) =>
    divide(realOf(a, "%"), BigInt(100), { ...modes, preferFrac: false }),
  ),
  fact: arity("!", 1, ([a]) => factorial(realOf(a, "!"))),
  lt: comparison("<", (order) => order === -1),
  gt: comparison(">", (order) => order === 1),
  leq: comparison("<=", (order) => order !== 1),
  geq: comparison(">=", (order) => order !== -1),
  eq: equality("=", TRUE),
  neq: equality("!=", FALSE),
  land: onReals("&&", (a, b) => (isZero(a) ? a : b)),
  lor: onReals("||", (a, b) => (isZero(a) ? b : a)),
  lnot: arity("!", 1, ([a]) => truth(isZero(realOf(a, "!")))),
  abs: unary("abs", absolute),
  sign: arity("sign", 1, ([a]) => BigInt(sign(realOf(a, "sign")))),
  sqrt: unary("sqrt", sqrt),
  floor: rounding("floor", floor),
  ceil: rounding("ceil", ceiling),
  round: rounding("round", round),
  trunc: rounding("trunc", truncate),
  float: arity("float", 1, ([a], modes) => toFloat(realOf(a, "float"), modes.prec)),
  exp: unary("exp", exp),
  ln: unary("ln", ln),
  sin: unary("sin", sin),
  cos: unary("cos", cos),
  tan: unary("tan", tan),
  min: extreme("min", (order) => order === 1),
  max: extreme("max", (order) => order === -1),
  vsum: reduction("vsum", plus, ZERO),
  vprod: reduction("vprod", times, ONE),
  vmax: reduction("vmax", larger, MINUS_INFINITY),
  vmin: reduction("vmin", smaller, INFINITY),
  vmean: mean,
  vmedian: median,
  vcount: count,
  vlen: arity("vlen", 1, ([a]) =>
    isVec(a) ? BigInt(a.items.length) : unsupported(`vlen of ${describe(a)}`),
  ),
  vvar: variance("vvar", false),
  vpvar: variance("vpvar", true),
  vsdev: deviation("vsdev", false),
  vpsdev: deviation("vpsdev", true),
  vhmean: harmonicMean,
  vgmean: geometricMean,
  string,
  typeof: typeOf,
};
