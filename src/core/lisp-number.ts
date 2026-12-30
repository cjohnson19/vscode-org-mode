import { Unsupported } from "./calc/errors";
import { matchAll } from "./iterate";

// Org passes table fields and results through Emacs Lisp's own number
// functions: `string-to-number`, `number-to-string` and `format`. Their
// output is what lands in the table, so they are ported digit for digit.

/** A Lisp number: an integer of any size, or a double. */
export type LispNumber = bigint | number;

/** Emacs signals this error for the format string. */
export class FormatError extends Error {}

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);

const pow10 = (n: number): bigint => BigInt(`1${"0".repeat(n)}`);
const pow2 = (n: number): bigint => ONE << BigInt(n);

const finite = (value: number): number => {
  if (Number.isFinite(value)) return value;
  throw new Unsupported("a number too large for a floating-point field");
};

/**
 * `string-to-number`: the number a text starts with, or 0. Digits after a
 * point or an exponent after digits make it a float; `1.` is an integer.
 */
export const stringToNumber = (text: string): LispNumber => {
  const [, sign, lead, point, trail, exponent] =
    /^[ \t]*([-+]?)([0-9]*)(\.?)([0-9]*)((?:[eE][-+]?[0-9]+)?)/.exec(text) ?? [];
  const afterExponent = /^[ \t]*[-+]?[0-9]*\.?[0-9]*[eE]\+(?:INF|NaN)/.test(text);
  if (afterExponent) throw new Unsupported("an infinite or undefined number in a field");
  if (trail !== "" || (lead !== "" && exponent !== "")) {
    return finite(Number(`${sign}${lead}${point}${trail}${exponent}`));
  }
  if (lead === "") return ZERO;
  return sign === "-" ? -BigInt(lead) : BigInt(lead);
};

interface Decimal {
  /** The digits, without a sign or a point. */
  digits: string;
  /** The power of ten of the first digit. */
  exponent: number;
}

/** A positive double as the exact fraction `top / bottom`. */
const exactFraction = (value: number): [bigint, bigint] => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const [high, low] = [view.getUint32(0), view.getUint32(4)];
  const biased = (high >>> 20) & 0x7ff;
  const fraction = (BigInt(high & 0xfffff) << BigInt(32)) + BigInt(low);
  const mantissa = biased === 0 ? fraction : fraction + pow2(52);
  const power = (biased === 0 ? 1 : biased) - 1075;
  return power >= 0 ? [mantissa * pow2(power), ONE] : [mantissa, pow2(-power)];
};

/** `top / bottom` rounded to an integer, a tie going to the even neighbor as in C. */
const roundedQuotient = (top: bigint, bottom: bigint): bigint => {
  const quotient = top / bottom;
  const twice = (top % bottom) * TWO;
  const up = twice > bottom || (twice === bottom && quotient % TWO === ONE);
  return up ? quotient + ONE : quotient;
};

/** A positive double times 10^`shift`, rounded to an integer. */
const scaled = (value: number, shift: number): bigint => {
  const [top, bottom] = exactFraction(value);
  return shift >= 0
    ? roundedQuotient(top * pow10(shift), bottom)
    : roundedQuotient(top, bottom * pow10(-shift));
};

/** The power of ten of the first digit of a positive double. */
const magnitude = (value: number): number => {
  const [top, bottom] = exactFraction(value);
  const guess = Math.floor(Math.log10(value));
  const below = (power: number): boolean =>
    power >= 0 ? top < bottom * pow10(power) : top * pow10(-power) < bottom;
  if (below(guess)) return guess - 1;
  return below(guess + 1) ? guess : guess + 1;
};

/** A double that is not negative, rounded to `count` significant digits. */
const significant = (value: number, count: number): Decimal => {
  if (value === 0) return { digits: "0".repeat(count), exponent: 0 };
  const exponent = magnitude(value);
  const digits = scaled(value, count - 1 - exponent).toString();
  return digits.length > count
    ? { digits: digits.slice(0, count), exponent: exponent + 1 }
    : { digits, exponent };
};

const withPoint = (digits: string, places: number): string => {
  const padded = digits.padStart(places + 1, "0");
  return places === 0
    ? padded
    : `${padded.slice(0, -places)}.${padded.slice(-places)}`;
};

/** C's `%.{places}f` for a double that is not negative. */
const fixedNotation = (value: number, places: number): string =>
  withPoint(scaled(value, places).toString(), places);

const exponentText = (exponent: number): string =>
  `e${exponent < 0 ? "-" : "+"}${Math.abs(exponent).toString().padStart(2, "0")}`;

/** C's `%.{places}e` for a double that is not negative. */
const exponentNotation = (value: number, places: number): string => {
  const { digits, exponent } = significant(value, places + 1);
  return `${withPoint(digits, places)}${exponentText(exponent)}`;
};

const withoutTrailingZeros = (text: string): string =>
  text.includes(".") ? text.replace(/\.?0+$/, "") : text;

/** C's `%.{precision}g` for a double that is not negative. */
const generalNotation = (value: number, precision: number): string => {
  const count = Math.max(precision, 1);
  const { digits, exponent } = significant(value, count);
  return exponent < -4 || exponent >= count
    ? `${withoutTrailingZeros(withPoint(digits, count - 1))}${exponentText(exponent)}`
    : withoutTrailingZeros(fixedNotation(value, count - 1 - exponent));
};

// The smallest normal double and how many digits always survive a round trip.
const SMALLEST_NORMAL = 2.2250738585072014e-308;
const SAFE_DIGITS = 15;

/** `float-to-string`: the fewest digits that read back as the same double. */
const floatToString = (value: number): string => {
  const size = Math.abs(finite(value));
  const first = size < SMALLEST_NORMAL ? 1 : SAFE_DIGITS;
  const candidates = Array.from({ length: 18 - first }, (_, index) =>
    generalNotation(size, first + index),
  );
  const shortest = candidates.find((text) => Number(text) === size) ?? candidates[candidates.length - 1];
  const sign = value < 0 || Object.is(value, -0) ? "-" : "";
  return `${sign}${shortest}${/^[0-9]+$/.test(shortest) ? ".0" : ""}`;
};

/** `number-to-string`. */
export const numberToString = (value: LispNumber): string =>
  typeof value === "bigint" ? value.toString() : floatToString(value);

interface Spec {
  flags: string;
  width: number;
  precision: number | undefined;
  conversion: string;
}

const SPEC = /%([-+ #0]*)([0-9]*)(?:(\$)([-+ #0]*)([0-9]*))?(?:\.([0-9]*))?([\s\S]?)/g;

const signOf = (negative: boolean, flags: string): string => {
  if (negative) return "-";
  if (flags.includes("+")) return "+";
  return flags.includes(" ") ? " " : "";
};

/** Pads to the width: with zeros after the sign, or with spaces on either side. */
const padded = (sign: string, body: string, { flags, width }: Spec, zeros: boolean): string => {
  const length = sign.length + body.length;
  if (length >= width) return sign + body;
  if (flags.includes("-")) return (sign + body).padEnd(width);
  return zeros && flags.includes("0")
    ? sign + body.padStart(width - sign.length, "0")
    : (sign + body).padStart(width);
};

const truncated = (value: LispNumber): bigint =>
  typeof value === "bigint" ? value : BigInt(Math.trunc(finite(value)));

const RADIX: Record<string, number> = { d: 10, i: 10, o: 8, x: 16, X: 16 };

const formatInteger = (value: LispNumber, spec: Spec): string => {
  const whole = truncated(value);
  const size = whole < ZERO ? -whole : whole;
  // C prints no digits for a zero with a precision of zero. Emacs goes
  // another way for a float shown with %d, which always has a digit.
  const viaFloat = typeof value === "number" && RADIX[spec.conversion] === 10;
  const empty = size === ZERO && spec.precision === 0 && !viaFloat;
  const text = empty ? "" : size.toString(RADIX[spec.conversion]);
  const digits = (spec.conversion === "X" ? text.toUpperCase() : text).padStart(
    spec.precision ?? 0,
    "0",
  );
  return padded(signOf(whole < ZERO, spec.flags), digits, spec, spec.precision === undefined);
};

const formatFloat = (value: LispNumber, spec: Spec): string => {
  const double = finite(Number(value));
  const size = Math.abs(double);
  const precision = spec.precision ?? 6;
  const body =
    spec.conversion === "f"
      ? fixedNotation(size, precision)
      : spec.conversion === "e"
        ? exponentNotation(size, precision)
        : generalNotation(size, precision);
  const negative = double < 0 || Object.is(double, -0);
  return padded(signOf(negative, spec.flags), body, spec, true);
};

const formatText = (value: LispNumber, spec: Spec): string => {
  if (spec.flags.includes("0")) throw new Unsupported("the 0 flag with %s in a format");
  const text = numberToString(value);
  return padded("", spec.precision === undefined ? text : text.slice(0, spec.precision), spec, false);
};

const formatSpec = (value: LispNumber, spec: Spec): string => {
  const { conversion, flags } = spec;
  if (flags.includes("#")) throw new Unsupported("the # flag in a format");
  if (conversion in RADIX) return formatInteger(value, spec);
  if ("feg".includes(conversion)) return formatFloat(value, spec);
  if (conversion === "s" || conversion === "S") return formatText(value, spec);
  if (conversion === "c") throw new Unsupported("%c in a format");
  throw new FormatError(`Invalid format operation %${conversion}`);
};

const specOf = (match: RegExpExecArray): Spec => {
  const [, flags, width, numbered, laterFlags, laterWidth, precision, conversion] = match;
  if (conversion === "") {
    throw new FormatError("Format string ends in middle of format specifier");
  }
  if (numbered !== undefined && conversion !== "%") {
    if (Number(width) > 1) throw new FormatError("Not enough arguments for format string");
    if (Number(width) === 0) throw new Unsupported("a field number of 0 in a format");
  }
  return {
    flags: numbered === undefined ? flags : laterFlags,
    width: Number(numbered === undefined ? width : laterWidth),
    precision: precision === undefined ? undefined : Number(precision),
    conversion,
  };
};

/** `format` with one number to show, which is how Org applies a formula's format. */
export const formatNumber = (format: string, value: LispNumber): string => {
  const specs = matchAll(SPEC, format).map((match) => ({ match, spec: specOf(match) }));
  if (specs.filter(({ spec }) => spec.conversion !== "%").length > 1) {
    throw new FormatError("Not enough arguments for format string");
  }
  const { text, at } = specs.reduce(
    (sofar, { match, spec }) => ({
      text:
        sofar.text +
        format.slice(sofar.at, match.index) +
        (spec.conversion === "%" ? "%" : formatSpec(value, spec)),
      at: match.index + match[0].length,
    }),
    { text: "", at: 0 },
  );
  return text + format.slice(at);
};

/** `round`, which takes a tie to the even neighbor. */
export const roundHalfEven = (value: number): number => {
  const floor = Math.floor(value);
  const rest = value - floor;
  if (rest !== 0.5) return rest < 0.5 ? floor : floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
};

/** `%.2f` and its like for a double, for Org's own duration formats. */
export const fixedPoint = (value: number, places: number): string =>
  `${value < 0 ? "-" : ""}${fixedNotation(Math.abs(finite(value)), places)}`;
