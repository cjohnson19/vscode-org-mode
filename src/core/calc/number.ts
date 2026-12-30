import { unsupported } from "./errors";

// Calc's real numbers and the arithmetic on them, function by function as
// calc.el, calc-arith.el and calc-frac.el have it. Calc computes in decimal:
// a float is an integer mantissa times a power of ten, rounded to the
// working precision after every operation, and which way a result rounds
// depends on the exact sequence of those steps. Agreeing with Emacs digit for
// digit therefore means following that sequence, not the mathematics.

export interface Float {
  readonly type: "float";
  readonly mant: bigint;
  readonly exp: number;
}

export interface Frac {
  readonly type: "frac";
  readonly num: bigint;
  readonly den: bigint;
}

export type Rational = bigint | Frac;
export type Real = bigint | Float | Frac;

/** The Calc modes arithmetic depends on: `calc-internal-prec` and `calc-prefer-frac`. */
export interface Precision {
  readonly prec: number;
  readonly preferFrac: boolean;
}

export const ZERO = BigInt(0);
export const ONE = BigInt(1);
export const TWO = BigInt(2);
const FIVE = BigInt(5);
const TEN = BigInt(10);

// Emacs signals an overflow for an integer of more than 65536 bits, which is
// 19728 digits, and Calc builds powers of ten that size whenever it scales a
// float that far. The port stops well short of that, where it is still sure
// Emacs computes a number.
const LARGEST_EXPONENT = 10000;
const MOST_DIGITS = 19000;

export const isInt = (a: unknown): a is bigint => typeof a === "bigint";

const hasType = (a: unknown, type: string): boolean =>
  typeof a === "object" && a !== null && (a as { type?: string }).type === type;

export const isFloat = (a: unknown): a is Float => hasType(a, "float");
export const isFrac = (a: unknown): a is Frac => hasType(a, "frac");
export const isRational = (a: unknown): a is Rational => isInt(a) || isFrac(a);
export const isReal = (a: unknown): a is Real => isRational(a) || isFloat(a);

export const floatOf = (mant: bigint, exp: number): Float => ({ type: "float", mant, exp });
const fracOf = (num: bigint, den: bigint): Frac => ({ type: "frac", num, den });

export const pow10 = (n: number): bigint => BigInt(`1${"0".repeat(n)}`);

const absInt = (a: bigint): bigint => (a < ZERO ? -a : a);

/** `math-numdigs`: the decimal digits of an integer, none for zero. */
export const numDigits = (a: bigint): number =>
  a === ZERO ? 0 : absInt(a).toString().length;

/** `math-scale-int`: times 10^n, cutting digits off toward zero when n is negative. */
export const scaleInt = (a: bigint, n: number): bigint =>
  n >= 0 ? a * pow10(n) : a / pow10(-n);

/** `math-scale-rounding`: times 10^n, a dropped half rounding away from zero. */
export const scaleRounding = (a: bigint, n: number): bigint => {
  if (n >= 0) return a * pow10(n);
  if (a < ZERO) return -scaleRounding(-a, n);
  return (scaleInt(a, n + 1) + FIVE) / TEN;
};

const trailingZeros = (a: bigint): number =>
  /0*$/.exec(a.toString())?.[0].length ?? 0;

/** `math-make-float`: rounds the mantissa to the precision and strips its trailing zeros. */
export const makeFloat = (mant: bigint, exp: number, prec: number): Float => {
  if (mant === ZERO) return floatOf(ZERO, 0);
  const extra = numDigits(mant) - prec;
  const rounded = extra > 0 ? scaleRounding(mant, -extra) : mant;
  const zeros = trailingZeros(rounded);
  const stripped = zeros > 0 ? rounded / pow10(zeros) : rounded;
  const exponent = exp + Math.max(extra, 0) + zeros;
  const top = exponent + numDigits(stripped) - 1;
  return Math.abs(exponent) > LARGEST_EXPONENT || Math.abs(top) > LARGEST_EXPONENT
    ? unsupported("a number too large or too small for Emacs to compute with")
    : floatOf(stripped, exponent);
};

export const isZero = (a: Real): boolean =>
  isInt(a) ? a === ZERO : isFloat(a) && a.mant === ZERO;

const leading = (a: Real): bigint => (isInt(a) ? a : isFloat(a) ? a.mant : a.num);

export const isNegative = (a: Real): boolean => leading(a) < ZERO;
export const isPositive = (a: Real): boolean => leading(a) > ZERO;

/** `Math-messy-integerp`: a float with no fractional digits. */
export const isMessyInteger = (a: Real): a is Float => isFloat(a) && a.exp >= 0;

/** `Math-num-integerp`. */
export const isNumInteger = (a: Real): boolean => isInt(a) || isMessyInteger(a);

export const negate = (a: Real): Real => {
  if (isInt(a)) return -a;
  return isFloat(a) ? floatOf(-a.mant, a.exp) : fracOf(-a.num, a.den);
};

const gcd = (a: bigint, b: bigint): bigint => (b === ZERO ? absInt(a) : gcd(b, a % b));

/** `math-make-frac`: the fraction in lowest terms, an integer when it is one. */
export const makeFrac = (num: bigint, den: bigint): Rational => {
  if (den < ZERO) return makeFrac(-num, -den);
  const common = gcd(num, den);
  return common === den ? num / den : fracOf(num / common, den / common);
};

const numerator = (a: Rational): bigint => (isInt(a) ? a : a.num);
const denominator = (a: Rational): bigint => (isInt(a) ? ONE : a.den);

/** `math-div-float`: the quotient is cut off, not rounded, one digit past the precision. */
export const divFloat = (a: Float, b: Float, prec: number): Float => {
  const shift = Math.max(prec + 1 - (numDigits(a.mant) - numDigits(b.mant)), 0);
  return makeFloat(scaleInt(a.mant, shift) / b.mant, a.exp - b.exp - shift, prec);
};

/** `math-float`. */
export const toFloat = (a: Real, prec: number): Float => {
  if (isFloat(a)) return a;
  return isInt(a)
    ? makeFloat(a, 0, prec)
    : divFloat(makeFloat(a.num, 0, prec), makeFloat(a.den, 0, prec), prec);
};

/** `math-normalize` of a number: a float is rounded to the precision in force. */
export const normalize = (a: Real, prec: number): Real =>
  isFloat(a) ? makeFloat(a.mant, a.exp, prec) : a;

/** `math-add-float`. A term more than twice the precision smaller is dropped outright. */
export const addFloat = (a: Float, b: Float, prec: number): Float => {
  const gap = a.exp - b.exp;
  if (Math.abs(gap) >= 2 * prec) return gap >= 0 ? a : b;
  return gap >= 0
    ? makeFloat(b.mant + scaleInt(a.mant, gap), b.exp, prec)
    : makeFloat(a.mant + scaleInt(b.mant, -gap), a.exp, prec);
};

export const mulFloat = (a: Float, b: Float, prec: number): Float =>
  makeFloat(a.mant * b.mant, a.exp + b.exp, prec);

/** The other operand when one is zero: a float zero makes an exact number a float. */
const besideZero = (zero: Real, other: Real, prec: number): Real =>
  isFloat(zero) && isRational(other) ? toFloat(other, prec) : other;

/** `math-add`. */
export const add = (a: Real, b: Real, { prec }: Precision): Real => {
  if (isInt(a) && isInt(b)) return a + b;
  if (isZero(a)) return besideZero(a, b, prec);
  if (isZero(b)) return besideZero(b, a, prec);
  if (isRational(a) && isRational(b)) {
    return makeFrac(
      numerator(a) * denominator(b) + denominator(a) * numerator(b),
      denominator(a) * denominator(b),
    );
  }
  return addFloat(toFloat(a, prec), toFloat(b, prec), prec);
};

/** `math-sub`. */
export const subtract = (a: Real, b: Real, p: Precision): Real =>
  isInt(a) && isInt(b) ? a - b : add(a, negate(b), p);

/** `math-mul`. Zero times a float is a float zero. */
export const multiply = (a: Real, b: Real, { prec }: Precision): Real => {
  if (isZero(a)) return isFloat(b) && isRational(a) ? toFloat(a, prec) : a;
  if (isZero(b)) return isFloat(a) && isRational(b) ? toFloat(b, prec) : b;
  if (isRational(a) && isRational(b)) {
    const [top, bottom] = [numerator(a) * numerator(b), denominator(a) * denominator(b)];
    return Math.max(numDigits(top), numDigits(bottom)) > MOST_DIGITS
      ? unsupported("an integer too large for Emacs to compute")
      : makeFrac(top, bottom);
  }
  return mulFloat(toFloat(a, prec), toFloat(b, prec), prec);
};

/**
 * `math-div`. Integers that do not divide evenly give a float, or a fraction
 * under `calc-prefer-frac`. Calc leaves a division by zero unevaluated.
 */
export const divide = (a: Real, b: Real, { prec, preferFrac }: Precision): Real => {
  if (isZero(b)) return unsupported("a division by zero");
  if (isZero(a)) return isFloat(b) && isRational(a) ? toFloat(a, prec) : a;
  if (isInt(a) && isInt(b)) {
    if (a % b === ZERO) return a / b;
    return preferFrac
      ? makeFrac(a, b)
      : divFloat(makeFloat(a, 0, prec), makeFloat(b, 0, prec), prec);
  }
  if (isRational(a) && isRational(b)) {
    return makeFrac(numerator(a) * denominator(b), denominator(a) * numerator(b));
  }
  return divFloat(toFloat(a, prec), toFloat(b, prec), prec);
};

/** `calcFunc-scf`: times 10^n, exactly where the number is exact. */
export const scaleByTen = (a: Real, n: number, p: Precision): Real => {
  if (n === 0) return a;
  if (isFloat(a)) return makeFloat(a.mant, a.exp + n, p.prec);
  if (isInt(a)) return n > 0 ? a * pow10(n) : divide(a, pow10(-n), p);
  return n > 0 ? makeFrac(a.num * pow10(n), a.den) : makeFrac(a.num, a.den * pow10(-n));
};

/** `math-lessp-float`. */
const lessFloat = (a: Float, b: Float, prec: number): boolean => {
  const gap = a.exp - b.exp;
  if (gap >= 2 * prec) return a.mant === ZERO ? b.mant > ZERO : a.mant < ZERO;
  if (-gap >= 2 * prec) return b.mant === ZERO ? a.mant < ZERO : b.mant > ZERO;
  return gap >= 0
    ? scaleInt(a.mant, gap) < b.mant
    : a.mant < scaleInt(b.mant, -gap);
};

export const sign = (a: Real): number => (isZero(a) ? 0 : isNegative(a) ? -1 : 1);

const sameNumber = (a: Real, b: Real): boolean => {
  if (isInt(a) || isInt(b)) return a === b;
  if (isFloat(a)) return isFloat(b) && a.mant === b.mant && a.exp === b.exp;
  return isFrac(b) && a.num === b.num && a.den === b.den;
};

/**
 * `math-compare` of two reals: -1, 0 or 1. An integer against a float is
 * compared by the sign of their difference at the working precision, so
 * numbers that differ past the last digit are equal.
 */
export const compare = (a: Real, b: Real, p: Precision): number => {
  if (sameNumber(a, b)) return 0;
  if (isInt(a) && isInt(b)) return a < b ? -1 : 1;
  if (isFrac(a)) {
    return isFrac(b)
      ? compare(a.num * b.den, b.num * a.den, p)
      : compare(a.num, multiply(b, a.den, p), p);
  }
  if (isFrac(b)) return compare(multiply(a, b.den, p), b.num, p);
  if (isFloat(a) && isFloat(b)) return lessFloat(a, b, p.prec) ? -1 : 1;
  return sign(add(a, negate(b), p));
};

/** `math-trunc`: toward zero. */
export const truncate = (a: Real): bigint => {
  if (isInt(a)) return a;
  return isFloat(a) ? scaleInt(a.mant, a.exp) : a.num / a.den;
};

/** `math-floor`. */
export const floor = (a: Real): bigint => {
  if (isInt(a) || isMessyInteger(a)) return truncate(a);
  return isNegative(a) ? truncate(a) - ONE : truncate(a);
};

/** `math-ceiling`. */
export const ceiling = (a: Real): bigint => {
  if (isInt(a) || isMessyInteger(a)) return truncate(a);
  return isPositive(a) ? truncate(a) + ONE : truncate(a);
};

/** `math-round`: a half rounds away from zero. */
export const round = (a: Real, p: Precision): bigint => {
  if (isNumInteger(a)) return truncate(a);
  if (isNegative(a)) return -round(negate(a), p);
  const half: Real = isRational(a) ? fracOf(ONE, TWO) : floatOf(FIVE, -1);
  return floor(add(a, half, p));
};

/** `math-mod`: the remainder that takes the sign of the divisor. */
export const modulo = (a: Real, b: Real, p: Precision): Real => {
  if (isZero(a)) return a;
  if (isZero(b)) return unsupported("a division by zero");
  if (isInt(a) && isInt(b) && a >= ZERO && b >= ZERO) return a % b;
  return subtract(a, multiply(floor(divide(a, b, p)), b, p), p);
};

/** `calcFunc-idiv`, the `\` operator. */
export const integerDivide = (a: Real, b: Real, p: Precision): bigint =>
  isInt(a) && isInt(b) && a >= ZERO && b > ZERO
    ? a / b
    : floor(divide(a, b, { ...p, preferFrac: true }));

export const absolute = (a: Real): Real => (isNegative(a) ? negate(a) : a);

/** Runs `body` at a higher precision and rounds what it returns back, as `math-with-extra-prec`. */
export const withExtraPrecision = (
  p: Precision,
  extra: number,
  body: (raised: Precision) => Real,
): Real => normalize(body({ ...p, prec: p.prec + extra }), p.prec);
