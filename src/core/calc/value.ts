import { unsupported } from "./errors";
import {
  Precision,
  Real,
  ZERO,
  isFloat,
  isInt,
  isReal,
  numDigits,
  scaleRounding,
} from "./number";

/** `calc-float-format`: how many digits a float shows and in which notation. */
export interface FloatFormat {
  kind: "float" | "fix" | "sci" | "eng";
  digits: number;
}

export interface CalcModes extends Precision {
  floatFormat: FloatFormat;
  angle: "deg" | "rad";
  /** `calc-symbolic-mode`: Calc keeps inexact results symbolic, which is outside this port. */
  symbolic: boolean;
}

/** The modes Org gives Calc for a formula with no mode string: `org-calc-default-modes`. */
export const ORG_MODES: CalcModes = {
  prec: 12,
  preferFrac: false,
  floatFormat: { kind: "float", digits: 8 },
  angle: "deg",
  symbolic: false,
};

export interface Vec {
  readonly type: "vec";
  readonly items: Value[];
}

/** Calc's `nan`, and `inf` with its sign. */
export interface Special {
  readonly type: "special";
  readonly name: "nan" | "inf" | "-inf";
}

/** A variable, which Calc leaves as it is. Only its name can be shown. */
export interface Variable {
  readonly type: "var";
  readonly name: string;
}

/** `string(...)` around a vector of character codes: shown as the text itself. */
export interface Text {
  readonly type: "text";
  readonly text: string;
}

/**
 * A division by zero, which Calc leaves standing. It can only be the whole
 * result of a formula: nothing in this port computes with one.
 */
export interface Quotient {
  readonly type: "quotient";
  readonly num: Real;
  readonly den: Real;
}

export type Value = Real | Vec | Special | Variable | Text | Quotient;

const typed = (a: Value, type: string): boolean => !isReal(a) && a.type === type;

export const isVec = (a: Value): a is Vec => typed(a, "vec");
export const isSpecial = (a: Value): a is Special => typed(a, "special");
export const isVariable = (a: Value): a is Variable => typed(a, "var");
export const isText = (a: Value): a is Text => typed(a, "text");
export const isQuotient = (a: Value): a is Quotient => typed(a, "quotient");

export const NAN: Special = { type: "special", name: "nan" };
export const isNan = (a: Value): boolean => isSpecial(a) && a.name === "nan";

export const vecOf = (items: Value[]): Vec => ({ type: "vec", items });

// `calc-display-sci-high` and `calc-display-sci-low`, at their defaults.
const SCI_HIGH = 0;
const SCI_LOW = -3;

const plain = (digits: string, exp: number): string => {
  const point = exp + digits.length;
  if (point === 0) return `0.${digits}`;
  if (point < 0) return `0.${"0".repeat(-point)}${digits}`;
  return exp > 0
    ? `${digits}${"0".repeat(exp)}.`
    : `${digits.slice(0, point)}.${digits.slice(point)}`;
};

const scientific = (digits: string, exp: number, engineering: boolean): string => {
  const magnitude = exp + digits.length;
  const lead = engineering ? 1 + ((magnitude + 300002) % 3) : 1;
  const padded = digits.padEnd(lead, "0");
  const mantissa =
    lead < padded.length ? `${padded.slice(0, lead)}.${padded.slice(lead)}` : padded;
  return `${mantissa}e${magnitude - lead}`;
};

const fixed = (mant: bigint, exp: number, places: number): string => {
  const digits = scaleRounding(mant, exp + places).toString();
  const padded = digits.length <= places ? digits.padStart(places + 1, "0") : digits;
  return places > 0
    ? `${padded.slice(0, -places)}.${padded.slice(-places)}`
    : `${padded}.`;
};

/** The float part of `math-format-number`, for a mantissa that is not negative. */
const formatMagnitude = (
  mant: bigint,
  exp: number,
  { kind, digits }: FloatFormat,
  prec: number,
): string => {
  if (kind === "fix" && (digits < 0 || exp + numDigits(mant) > -digits)) {
    return fixed(mant, exp, Math.abs(digits));
  }
  const figures = digits < 0 ? prec + digits : digits;
  const extra = figures > 0 ? numDigits(mant) - figures : 0;
  const shown = extra > 0 ? scaleRounding(mant, -extra) : mant;
  const shownExp = extra > 0 ? exp + extra : exp;
  const text = shown.toString();
  const point = shownExp + text.length;
  return kind === "float" && point <= prec + SCI_HIGH && point >= SCI_LOW + 2
    ? plain(text, shownExp)
    : scientific(text, shownExp, kind === "eng");
};

/** `math-format-number` for the numbers this port has. */
export const formatReal = (a: Real, format: FloatFormat, prec: number): string => {
  if (isInt(a)) return a.toString();
  if (!isFloat(a)) return `${a.num}:${a.den}`;
  return a.mant < ZERO
    ? `-${formatMagnitude(-a.mant, a.exp, format, prec)}`
    : formatMagnitude(a.mant, a.exp, format, prec);
};

/** `math-format-value`: what `calc-eval` returns for a result. */
export const formatValue = (a: Value, modes: CalcModes): string => {
  if (isReal(a)) return formatReal(a, modes.floatFormat, modes.prec);
  if (isVec(a)) {
    return `[${a.items.map((item) => formatInVector(item, modes)).join(", ")}]`;
  }
  if (isQuotient(a)) {
    // Calc writes the slash tight only between two whole numbers.
    const whole = isInt(a.num) || (isFloat(a.num) && a.num.exp >= 0);
    const slash = whole && isInt(a.den) ? "/" : " / ";
    return `${formatValue(a.num, modes)}${slash}${formatValue(a.den, modes)}`;
  }
  return isText(a) ? a.text : a.name;
};

const formatInVector = (a: Value, modes: CalcModes): string =>
  isText(a) || isQuotient(a)
    ? unsupported(`${isText(a) ? "a string" : "a division by zero"} inside a vector`)
    : formatValue(a, modes);
