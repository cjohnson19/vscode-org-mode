import { unsupported } from "./errors";
import {
  Float,
  ONE,
  Real,
  ZERO,
  addFloat,
  divFloat,
  floatOf,
  isInt,
  isNegative,
  makeFloat,
  modulo,
  mulFloat,
  numDigits,
  toFloat,
  withExtraPrecision,
} from "./number";
import { needMachine, viaMachine } from "./roots";
import { CalcModes } from "./value";

// Sine, cosine and tangent as calc-math.el computes them: the angle in
// radians is brought near zero in Calc's own arithmetic, and the machine's
// floating point does the rest.

// `math-approx-pi`.
const PI = floatOf(BigInt("3141592653589793238463"), -21);

/** `math-defcache`: pi times or over a constant, computed four digits above `prec`. */
const piBased = (body: (pi: Float, prec: number) => Float, prec: number): Float => {
  const value = body(makeFloat(PI.mant, PI.exp, prec + 4), prec + 4);
  return makeFloat(value.mant, value.exp, prec);
};

const piTimes = (mant: number, exp: number, prec: number): Float =>
  piBased((pi, high) => mulFloat(pi, floatOf(BigInt(mant), exp), high), prec);

const negated = (a: Float): Float => floatOf(-a.mant, a.exp);

const less = (a: Float, b: Float, prec: number): boolean =>
  isNegative(addFloat(a, negated(b), prec));

/** `math-nearly-zerop-float`: whether `a` is lost in the last digits of `b`. */
const nearlyZero = (a: Float, b: Float, prec: number): boolean =>
  a.mant === ZERO || numDigits(a.mant) + a.exp <= 1 + numDigits(b.mant) + b.exp - prec;

const viaFloat = (fn: (x: number) => number, x: Float, modes: CalcModes, prec: number): Float =>
  modes.symbolic
    ? unsupported("an inexact result in symbolic mode")
    : needMachine(viaMachine(fn, x, prec), "a trigonometric function");

/** `math-cos-raw-2`. */
const cosineNearZero = (x: Float, angle: Float, modes: CalcModes, prec: number): Float =>
  nearlyZero(x, angle, prec - 1) ? floatOf(ONE, 0) : viaFloat(Math.cos, x, modes, prec);

/** `math-sin-raw-2`. */
const reducedSine = (x: Float, angle: Float, modes: CalcModes, prec: number): Float => {
  const [half, quarter] = [piTimes(5, -1, prec), piTimes(25, -2, prec)];
  const fromHalf = addFloat(half, negated(x), prec);
  if (isNegative(fromHalf)) {
    const turned = addFloat(x, negated(piTimes(1, 0, prec)), prec);
    return negated(reducedSine(turned, angle, modes, prec));
  }
  if (less(quarter, x, prec)) return cosineNearZero(fromHalf, angle, modes, prec);
  if (less(x, negated(quarter), prec)) {
    return negated(cosineNearZero(addFloat(half, x, prec), angle, modes, prec));
  }
  return nearlyZero(x, angle, prec - 1) ? floatOf(ZERO, 0) : viaFloat(Math.sin, x, modes, prec);
};

/** `math-sin-raw`. `angle` is what the caller started from, to judge what is nearly zero. */
const sine = (x: Float, angle: Float, modes: CalcModes, prec: number): Float => {
  if (isNegative(x)) return negated(sine(negated(x), angle, modes, prec));
  if (less(floatOf(BigInt(7), 0), x, prec)) {
    const rest = toFloat(modulo(x, piTimes(2, 0, prec), { ...modes, prec }), prec);
    return sine(rest, angle, modes, prec);
  }
  return reducedSine(x, angle, modes, prec);
};

const cosine = (x: Float, modes: CalcModes, prec: number): Float =>
  sine(addFloat(piTimes(5, -1, prec), negated(x), prec), x, modes, prec);

const tangent = (x: Float, modes: CalcModes, prec: number): Float => {
  const below = cosine(x, modes, prec);
  return below.mant === ZERO
    ? unsupported("a division by zero")
    : divFloat(sine(x, x, modes, prec), below, prec);
};

const inRadians = (x: Real, { angle }: CalcModes, prec: number): Float =>
  angle === "rad"
    ? toFloat(x, prec)
    : mulFloat(
        toFloat(x, prec),
        piBased((pi, high) => divFloat(pi, floatOf(BigInt(18), 1), high), prec),
        prec,
      );

/** The exact values Calc has for whole angles: one for each multiple of `step` degrees. */
const exactValue = (
  x: Real,
  { angle }: CalcModes,
  step: number,
  values: number[],
): Real | undefined => {
  if (!isInt(x)) return undefined;
  if (angle === "rad") return x === ZERO ? BigInt(values[0]) : undefined;
  if (x % BigInt(step) !== ZERO) return undefined;
  const count = BigInt(values.length);
  const turn = (((x / BigInt(step)) % count) + count) % count;
  return BigInt(values[Number(turn)]);
};

const trigonometric =
  (
    step: number,
    values: number[],
    raw: (x: Float, modes: CalcModes, prec: number) => Float,
  ) =>
  (x: Real, modes: CalcModes): Real =>
    exactValue(x, modes, step, values) ??
    withExtraPrecision(modes, 2, ({ prec }) => raw(inRadians(x, modes, prec), modes, prec));

/** `calcFunc-sin`. */
export const sin = trigonometric(90, [0, 1, 0, -1], (x, modes, prec) => sine(x, x, modes, prec));
/** `calcFunc-cos`. */
export const cos = trigonometric(90, [1, 0, -1, 0], cosine);
/** `calcFunc-tan`. */
export const tan = trigonometric(180, [0], tangent);
