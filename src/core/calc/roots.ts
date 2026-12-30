import { iterate } from "../iterate";
import { unsupported } from "./errors";
import {
  Float,
  ONE,
  Precision,
  Rational,
  Real,
  TWO,
  ZERO,
  addFloat,
  divFloat,
  divide,
  floatOf,
  isFloat,
  isFrac,
  isInt,
  isMessyInteger,
  isNegative,
  isPositive,
  isRational,
  isZero,
  makeFloat,
  mulFloat,
  multiply,
  numDigits,
  scaleInt,
  toFloat,
  truncate,
  withExtraPrecision,
} from "./number";
import { CalcModes, formatReal } from "./value";

// Square roots, powers, exponentials and logarithms, as calc-math.el and
// calc-arith.el compute them. Up to 16 digits of working precision Calc
// hands these to the machine's floating point (`math-use-emacs-fn') and
// rounds what comes back, so the port does the same with JavaScript's
// doubles. Above that Calc sums its own series; only the square root is
// carried that far here.

// `math-emacs-precision` and the exponents an Emacs float can hold.
const MACHINE_DIGITS = 16;
const LARGEST_MACHINE_EXPONENT = 307;
const SMALLEST_MACHINE_EXPONENT = -322;

// Emacs refuses to compute integers of more than `integer-width` bits, 65536.
// The port stops a little short of that, where its estimate is still safe.
const INTEGER_BITS = 65000;

const HALF = floatOf(BigInt(5), -1);
const ONE_FLOAT = floatOf(ONE, 0);

/** A double as the Calc float `math-read-number` makes of its printed form. */
const fromDouble = (value: number, prec: number): Float => {
  const [digits, power] = Math.abs(value).toExponential().split("e");
  const places = digits.includes(".") ? digits.length - 2 : 0;
  const float = makeFloat(BigInt(digits.replace(".", "")), Number(power) - places, prec);
  return value < 0 ? floatOf(-float.mant, float.exp) : float;
};

/** `math-use-emacs-fn`, or undefined where Calc falls back on its own arithmetic. */
export const viaMachine = (
  fn: (x: number) => number,
  x: Float,
  prec: number,
): Float | undefined => {
  const magnitude = x.exp + numDigits(x.mant) - 1;
  if (
    prec > MACHINE_DIGITS ||
    magnitude < SMALLEST_MACHINE_EXPONENT ||
    magnitude > LARGEST_MACHINE_EXPONENT
  ) {
    return undefined;
  }
  const result = fn(Number(formatReal(x, { kind: "float", digits: prec }, prec)));
  return Number.isFinite(result) ? fromDouble(result, prec) : undefined;
};

const integerSqrt = (a: bigint): bigint => {
  if (a < TWO) return a;
  const start = BigInt(`1${"0".repeat(Math.ceil(numDigits(a) / 2))}`);
  return iterate(start, (guess) => {
    const next = (guess + a / guess) / TWO;
    return next < guess ? next : undefined;
  });
};

/** `math-nearly-equal-float`: the same but for the last digit of precision. */
const nearlyEqual = (a: Float, b: Float, prec: number): boolean => {
  const gap = a.exp - b.exp;
  const close = (difference: bigint, full: Float): boolean =>
    difference < BigInt(10) &&
    difference > BigInt(-10) &&
    numDigits(full.mant) === prec;
  if (gap === 0) return a.mant === b.mant || close(b.mant - a.mant, a);
  if (gap === 1) return close(a.mant * BigInt(10) - b.mant, b);
  return gap === -1 && close(b.mant * BigInt(10) - a.mant, a);
};

/** `math-sqrt-raw` of a positive float: the machine's root, or Newton's method from `guess`. */
const sqrtRaw = (a: Float, guess: Float | undefined, prec: number): Float => {
  const machine = viaMachine(Math.sqrt, a, prec);
  if (machine !== undefined) return machine;
  const spare = numDigits(a.mant) - 6;
  const shift = (a.exp + spare) % 2 === 0 ? spare : spare + 1;
  const start =
    guess ?? makeFloat(integerSqrt(scaleInt(a.mant, -shift)), (a.exp + shift) / 2, prec);
  const step = (current: Float): Float =>
    mulFloat(addFloat(current, divFloat(a, current, prec), prec), HALF, prec);
  const settled = iterate({ guess: start, done: false }, ({ guess: current, done }) => {
    if (done) return undefined;
    const next = step(current);
    return { guess: next, done: nearlyEqual(next, current, prec) };
  });
  return settled.guess;
};

const sqrtFloat = (a: Float, guess: Float | undefined, modes: CalcModes): Real => {
  if (modes.symbolic) return unsupported("an inexact result in symbolic mode");
  return withExtraPrecision(modes, 1, ({ prec }) => sqrtRaw(a, guess, prec));
};

/** `math-sqrt` of a real number. Calc gives a complex number for a negative one. */
export const sqrt = (a: Real, modes: CalcModes): Real => {
  if (isZero(a)) return a;
  if (isNegative(a)) return unsupported("the square root of a negative number");
  const { prec } = modes;
  if (isInt(a)) {
    const root = integerSqrt(a);
    return root * root === a
      ? root
      : sqrtFloat(toFloat(a, prec), toFloat(root, prec), modes);
  }
  if (isFrac(a)) {
    const [num, den] = [integerSqrt(a.num), integerSqrt(a.den)];
    if (num * num === a.num && den * den === a.den) {
      return { type: "frac", num, den };
    }
    const guess = divide(toFloat(num, prec), den, modes);
    return sqrtFloat(toFloat(a, prec), toFloat(guess, prec), modes);
  }
  return sqrtFloat(a, undefined, modes);
};

export const needMachine = (result: Float | undefined, what: string): Float =>
  result ?? unsupported(`${what} beyond the reach of machine floating point`);

/** `math-exp-raw` of a float. */
const expRaw = (x: Float, modes: CalcModes, prec: number): Float => {
  if (isZero(x)) return ONE_FLOAT;
  if (modes.symbolic) return unsupported("an inexact result in symbolic mode");
  return needMachine(viaMachine(Math.exp, x, prec), "an exponential");
};

/** `math-ln-raw` of a float. Calc gives a complex number for a negative one. */
const lnRaw = (x: Float, modes: CalcModes, prec: number): Float => {
  if (x.mant === ONE && x.exp === 0) return floatOf(ZERO, 0);
  if (modes.symbolic) return unsupported("an inexact result in symbolic mode");
  if (!isPositive(x)) return unsupported("the logarithm of a number that is not positive");
  return needMachine(viaMachine(Math.log, x, prec), "a logarithm");
};

/** `calcFunc-exp`. */
export const exp = (x: Real, modes: CalcModes): Real =>
  x === ZERO
    ? ONE
    : withExtraPrecision(modes, 2, ({ prec }) => expRaw(toFloat(x, prec), modes, prec));

/** `calcFunc-ln`. */
export const ln = (x: Real, modes: CalcModes): Real => {
  if (isZero(x)) return unsupported("the logarithm of zero");
  return x === ONE
    ? ZERO
    : withExtraPrecision(modes, 2, ({ prec }) => lnRaw(toFloat(x, prec), modes, prec));
};

/** About how many bits an integer takes. */
const bitLength = (a: bigint): number => {
  const digits = (a < ZERO ? -a : a).toString();
  const head = digits.slice(0, 15);
  return Math.log2(Number(head)) + (digits.length - head.length) * Math.log2(10);
};

const tooLargeFor = (base: Rational, exponent: bigint): boolean => {
  const bits = isInt(base)
    ? bitLength(base)
    : Math.max(bitLength(base.num), bitLength(base.den));
  return bits * Number(exponent) > INTEGER_BITS;
};

/** `math-iipow`: repeated squaring, each product rounded as it is made. */
const squarePower = (a: Real, n: bigint, p: Precision): Real => {
  if (n === ZERO) return ONE;
  if (n === ONE) return a;
  const rest = squarePower(multiply(a, a, p), n / TWO, p);
  return n % TWO === ZERO ? rest : multiply(a, rest, p);
};

/** `math-ipow`: a power with an integer exponent. */
const integerPower = (a: Real, n: bigint, p: Precision): Real => {
  if (n < ZERO) return integerPower(divide(ONE, a, p), -n, p);
  if (isRational(a) && tooLargeFor(a, n)) {
    return unsupported("an integer too large for Emacs to compute");
  }
  return squarePower(a, n, p);
};

/** `math-quarter-integer`: which quarter past an integer `x` is, if it is on one. */
const quarter = (x: Real): number | undefined => {
  if (isInt(x)) return 0;
  if (isNegative(x)) {
    const positive = quarter(isFloat(x) ? floatOf(-x.mant, x.exp) : { ...x, num: -x.num });
    return positive === undefined ? undefined : 4 - positive;
  }
  if (isFrac(x)) {
    if (x.den === TWO) return 2;
    return x.den === BigInt(4) ? Number(x.num % BigInt(4)) : undefined;
  }
  if (x.exp >= 0) return 0;
  if (x.exp === -1) return x.mant % BigInt(10) === BigInt(5) ? 2 : undefined;
  if (x.exp !== -2) return undefined;
  const last = Number(x.mant % BigInt(100));
  return last === 25 ? 1 : last === 75 ? 3 : undefined;
};

/** `math-nth-root-integer`: the floored root, and whether it is exact. */
const integerRoot = (a: bigint, n: number): { root: bigint; exact: boolean } => {
  const power = (x: bigint): bigint => squarePower(x, BigInt(n - 1), EXACT) as bigint;
  const refine = (guess: bigint): { root: bigint; exact: boolean } => {
    const divisor = power(guess);
    const sum = a / divisor + BigInt(n - 1) * guess;
    const next = sum / BigInt(n);
    return next < guess
      ? refine(next)
      : {
          root: guess,
          exact: next === guess && a % divisor === ZERO && sum % BigInt(n) === ZERO,
        };
  };
  return refine(scaleInt(ONE, Math.trunc((numDigits(a) + n - 1) / n)));
};

const EXACT: Precision = { prec: 12, preferFrac: false };

/** `math-nth-root-float`: Newton's method one digit past the precision. */
const floatRoot = (a: Float, n: number, guess: Float | undefined, modes: CalcModes): Real => {
  if (modes.symbolic) return unsupported("an inexact result in symbolic mode");
  return withExtraPrecision(modes, 1, (p) => {
    const { prec } = p;
    const [count, countLess] = [toFloat(BigInt(n), prec), toFloat(BigInt(n - 1), prec)];
    const start =
      guess ?? makeFloat(ONE, Math.trunc((numDigits(a.mant) + a.exp + Math.trunc(n / 2)) / n), prec);
    const step = (current: Float): Float => {
      const lower = toFloat(integerPower(current, BigInt(n - 1), p), prec);
      const scaled = toFloat(multiply(countLess, current, p), prec);
      return divFloat(addFloat(scaled, divFloat(a, lower, prec), prec), count, prec);
    };
    const settled = iterate({ guess: start, done: false }, ({ guess: current, done }) => {
      if (done) return undefined;
      const next = step(current);
      return { guess: next, done: nearlyEqual(next, current, prec) };
    });
    return settled.guess;
  });
};

/** `math-nth-root`, or undefined where Calc has no real root to offer. */
const nthRoot = (a: Real, n: number, modes: CalcModes): Real | undefined => {
  const { prec } = modes;
  if (n === 2) return sqrt(a, modes);
  if (isZero(a)) return a;
  if (isNegative(a)) return undefined;
  if (isInt(a)) {
    const { root, exact } = integerRoot(a, n);
    return exact ? root : floatRoot(toFloat(a, prec), n, toFloat(root, prec), modes);
  }
  if (isFrac(a)) {
    const [num, den] = [integerRoot(a.num, n), integerRoot(a.den, n)];
    if (num.exact && den.exact) return { type: "frac", num: num.root, den: den.root };
    const guess = divFloat(toFloat(num.root, prec), toFloat(den.root, prec), prec);
    return floatRoot(toFloat(a, prec), n, guess, modes);
  }
  return floatRoot(a, n, undefined, modes);
};

const isOne = (a: Real): boolean => a === ONE;
const isFloatOne = (a: Real): boolean => isFloat(a) && a.mant === ONE && a.exp === 0;
const isTen = (a: Real): boolean =>
  a === BigInt(10) || (isFloat(a) && a.mant === ONE && a.exp === 1);

/** `math-pow-fancy` for two numbers when the exponent is not an integer. */
const fractionalPower = (a: Real, b: Real, modes: CalcModes): Real => {
  const { prec } = modes;
  const quarters = quarter(b);
  if (quarters === 1 || quarters === 2 || quarters === 3) {
    const root = sqrt(isFloat(b) ? toFloat(a, prec) : a, modes);
    return power(root, multiply(TWO, b, modes), modes);
  }
  if (isFrac(b) && b.den <= BigInt(10)) {
    const root = nthRoot(a, Number(b.den), modes);
    if (root !== undefined) return integerPower(root, b.num, modes);
  }
  if (isTen(a) && isMessyInteger(b)) {
    return b.exp < 10
      ? makeFloat(ONE, Number(truncate(b)), prec)
      : unsupported("a floating-point overflow");
  }
  if (modes.symbolic) return unsupported("an inexact result in symbolic mode");
  return withExtraPrecision(modes, 2, (p) => {
    const log = lnRaw(toFloat(a, p.prec), modes, p.prec);
    return expRaw(toFloat(multiply(b, log, p), p.prec), modes, p.prec);
  });
};

/** `math-pow` of two real numbers. */
export const power = (a: Real, b: Real, modes: CalcModes): Real => {
  const { prec } = modes;
  if (isZero(a)) {
    const base = isFloat(b) ? toFloat(a, prec) : a;
    if (isPositive(b)) return base;
    if (b === ZERO) return ONE;
    return unsupported(isZero(b) ? "zero to the power 0.0" : "a division by zero");
  }
  if (isOne(a) || isOne(b) || isFloatOne(a) || isFloatOne(b)) return a;
  if (isZero(b)) return isFloat(a) || isFloat(b) ? ONE_FLOAT : ONE;
  if (!isInt(b)) return fractionalPower(a, b, modes);
  if (isFloat(a) && a.mant === ONE && a.exp === 1) return makeFloat(ONE, Number(b), prec);
  return withExtraPrecision(modes, 2, (p) => integerPower(a, b, p));
};

/** `calcFunc-fact` of a non-negative integer. */
export const factorial = (n: Real): bigint => {
  if (!isInt(n) || n < ZERO) return unsupported("the factorial of anything but a natural number");
  if (n > BigInt(3000)) return unsupported("an integer too large for Emacs to compute");
  return Array.from({ length: Number(n) }, (_, index) => BigInt(index + 1)).reduce(
    (product, factor) => product * factor,
    ONE,
  );
};
