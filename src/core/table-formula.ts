import { Unsupported } from "./calc/errors";
import { CalcModes, ORG_MODES, calcEval } from "./calc/evaluate";
import { iterate } from "./iterate";
import {
  FormatError,
  LispNumber,
  fixedPoint,
  formatNumber,
  numberToString,
  roundHalfEven,
  stringToNumber,
} from "./lisp-number";
import {
  FieldPosition,
  RANGE,
  Sheet,
  TableError,
  dataLineOf,
  rangeAt,
  withFirstAndLast,
} from "./table-sheet";

// One formula applied to one field: `org-table-eval-formula`. Org works on
// the formula as text. It puts the values of the fields in place of the
// references, hands the result to Calc, and formats what comes back.

/** `org-table-duration-custom-format`. */
export type DurationUnit = "days" | "hours" | "minutes" | "seconds" | "hh:mm";

export interface FormulaSettings {
  durationFormat: DurationUnit;
  /** `org-table-duration-hour-zero-padding`. */
  padHours: boolean;
  /** `#+CONSTANTS:` and `org-table-formula-constants`. */
  constants: Map<string, string>;
  /** The value `$PROP_name` stands for: a property of the entry around the table. */
  property: (name: string) => string | undefined;
  /** The field or range a `remote(table, reference)` names in another table. */
  remote: (table: string, reference: string) => string | string[];
}

interface Modes {
  expression: string;
  calc: CalcModes;
  /** `N`: read every field as a number. */
  numbers: boolean;
  /** `E`: keep empty fields. */
  keepEmpty: boolean;
  /** `T`, `U` or `t`: fields are durations, and so is the result. */
  duration?: DurationUnit | "hh:mm:ss";
  /** A `printf` format for the result. */
  format?: string;
}

const isNonBlank = (text: string): boolean => /\S/.test(text);

const removed = (text: string, match: RegExpExecArray): string =>
  text.slice(0, match.index) + text.slice(match.index + match[0].length);

const replaced = (text: string, match: RegExpExecArray, replacement: string): string =>
  text.slice(0, match.index) + replacement + text.slice(match.index + match[0].length);

const FLOAT_FORMATS: Record<string, "float" | "fix" | "sci" | "eng"> = {
  n: "float",
  f: "fix",
  s: "sci",
  e: "eng",
};

const withNumberedMode = (modes: Modes, letter: string, digits: number): Modes => {
  if (letter !== "p") {
    const floatFormat = { kind: FLOAT_FORMATS[letter], digits };
    return { ...modes, calc: { ...modes.calc, floatFormat } };
  }
  if (digits < 3 || digits > 1000) {
    throw new Unsupported(`a precision of ${digits} digits`);
  }
  return { ...modes, calc: { ...modes.calc, prec: digits } };
};

const withFlag = (modes: Modes, flag: string, settings: FormulaSettings): Modes => {
  if (flag === "t") return { ...modes, numbers: true, duration: settings.durationFormat };
  if (flag === "T") return { ...modes, numbers: true, duration: "hh:mm:ss" };
  if (flag === "U") return { ...modes, numbers: true, duration: "hh:mm" };
  if (flag === "N") return { ...modes, numbers: true };
  if (flag === "E") return { ...modes, keepEmpty: true };
  if (flag === "D") return { ...modes, calc: { ...modes.calc, angle: "deg" } };
  if (flag === "R") return { ...modes, calc: { ...modes.calc, angle: "rad" } };
  if (flag === "F") return { ...modes, calc: { ...modes.calc, preferFrac: true } };
  if (flag === "S") return { ...modes, calc: { ...modes.calc, symbolic: true } };
  if (flag === "u") throw new Unsupported("Calc units");
  return modes;
};

/**
 * Splits a formula at its last `;` and reads the mode string after it. Org
 * takes the mode letters out wherever they stand, so what is left of
 * `%.2f EUR` as a format is `%.2f ` with the `E`, `U` and `R` read as flags.
 */
const parseModes = (formula: string, sheet: Sheet, settings: FormulaSettings): Modes => {
  const plain: Modes = {
    expression: formula,
    calc: ORG_MODES,
    numbers: false,
    keepEmpty: false,
  };
  const split = /(.*);(.*)/.exec(formula);
  if (!split) return plain;
  const start = {
    modes: { ...plain, expression: split[1] },
    text: (sheet.parameters.get("%") ?? "") + split[2],
  };
  const numbered = iterate(start, ({ modes, text }) => {
    const match = /([pnfse])(-?[0-9]+)/.exec(text);
    return match
      ? { modes: withNumberedMode(modes, match[1], Number(match[2])), text: removed(text, match) }
      : undefined;
  });
  const flagged = iterate(numbered, ({ modes, text }) => {
    const match = /[tTUNLEDRFSu]/.exec(text);
    return match
      ? { modes: withFlag(modes, match[0], settings), text: removed(text, match) }
      : undefined;
  });
  return isNonBlank(flagged.text)
    ? { ...flagged.modes, format: flagged.text }
    : flagged.modes;
};

const TIMESTAMP = /[[<][0-9]{4}-[0-9]{2}-[0-9]{2} ?[^\]\r\n>]*?[\]>]/;
const ACTIVE_TIMESTAMP = /<([0-9]{4}-[0-9]{2}-[0-9]{2} ?[^\r\n>]*?)>/g;
const DURATION = /^[0-9]+:[0-9]+(?::[0-9]+)?$/;

const secondsOf = (sign: string, parts: string[]): string => {
  const [hours, minutes, seconds] = parts.map((part) => BigInt(part));
  const total = hours * BigInt(3600) + minutes * BigInt(60) + (seconds ?? BigInt(0));
  return (sign === "-" ? -total : total).toString();
};

/** `org-table-time-string-to-seconds`: `HH:MM[:SS]` in a text as seconds, else its number. */
export const timeStringToSeconds = (text: string): string => {
  if (text === "") return text;
  const full = /(-?)([0-9]+):([0-9]+):([0-9]+)/.exec(text);
  if (full) return secondsOf(full[1], full.slice(2));
  const short = TIMESTAMP.test(text) ? null : /(-?)([0-9]+):([0-9]+)/.exec(text);
  return short ? secondsOf(short[1], short.slice(2)) : numberToString(stringToNumber(text));
};

const two = (value: number): string => value.toString().padStart(2, "0");

/** `format-seconds` with Org's `%h:%.2m:%.2s`. */
const clockText = (seconds: number, padHours: boolean): string => {
  const whole = roundHalfEven(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  return `${padHours ? two(hours) : hours}:${two(minutes)}:${two(whole % 60)}`;
};

/** `org-table-time-seconds-to-string`. */
const secondsToString = (
  seconds: LispNumber,
  unit: DurationUnit | "hh:mm:ss",
  { padHours }: FormulaSettings,
): string => {
  const size = Math.abs(Number(seconds));
  if (!Number.isSafeInteger(Math.trunc(size))) {
    throw new Unsupported("a duration too long to show");
  }
  const text = ((): string => {
    if (unit === "days") return fixedPoint(size / 86400, 3);
    if (unit === "hours") return fixedPoint(size / 3600, 2);
    if (unit === "minutes") return fixedPoint(size / 60, 1);
    if (unit === "seconds") return Math.trunc(size).toString();
    const clock = clockText(size, padHours);
    return unit === "hh:mm" ? clock.slice(0, -3) : clock;
  })();
  return Number(seconds) < 0 ? `-${text}` : text;
};

/** `org-table-make-reference`: a field or a range as Calc reads it. */
const calcReference = (value: string | string[], { keepEmpty, numbers }: Modes): string => {
  const asNumber = (text: string): string =>
    numbers ? numberToString(stringToNumber(text)) : text;
  const empty = !keepEmpty || numbers ? "0" : "nan";
  if (typeof value === "string") {
    if (isNonBlank(value)) return `(${asNumber(value)})`;
    return empty === "0" ? "(0)" : empty;
  }
  const kept = keepEmpty ? value : value.filter(isNonBlank);
  return `[${kept.map((text) => (isNonBlank(text) ? asNumber(text) : empty)).join(",")}]`;
};

/** `cl-subseq` of a list, with the errors it signals. */
const subsequence = (fields: string[], start: number, end: number): string[] => {
  const from = start < 0 ? start + fields.length : start;
  const to = end < 0 ? end + fields.length : end;
  if (from < 0 || from > fields.length) {
    throw new TableError(`Start index out of bounds: ${start}`);
  }
  if (to < from || to > fields.length) {
    throw new TableError(`End index out of bounds: ${end}`);
  }
  return fields.slice(from, to);
};

// A field that names itself would have Org substitute forever.
const MOST_SUBSTITUTIONS = 10000;

/** Replaces the first match of `pattern` again and again, as Org's `while` loops do. */
const substituteAll = (
  text: string,
  pattern: RegExp,
  replacement: (match: RegExpExecArray, text: string) => string | undefined,
): string =>
  iterate({ text, count: 0 }, (state) => {
    const match = pattern.exec(state.text);
    const next = match && replacement(match, state.text);
    if (!match || next === undefined || next === null) return undefined;
    if (state.count > MOST_SUBSTITUTIONS) {
      throw new Unsupported("a field whose text refers to itself");
    }
    return { text: replaced(state.text, match, next), count: state.count + 1 };
  }).text;

const REMOTE = /(?<![a-zA-Z0-9])remote\([ \t]*([^,)]+)[ \t]*,[ \t]*([^\n)]+)\)/;
// A remote table named by a field of this table, as in remote($1, @>$2).
const REMOTE_BY_FIELD = /((?<![a-zA-Z0-9])remote\([ \t]*)([@$][^ \t,]+)(?=[ \t]*,[ \t]*[^\n)]+\))/g;

/** The values of the fields in place of every reference to them. */
const withValues = (
  modes: Modes,
  sheet: Sheet,
  at: FieldPosition,
  settings: FormulaSettings,
): string => {
  const inSeconds = <T extends string | string[]>(value: T): T => {
    if (modes.duration === undefined) return value;
    return (
      typeof value === "string" ? timeStringToSeconds(value) : value.map(timeStringToSeconds)
    ) as T;
  };
  const asNumbers = (fields: string[]): string[] =>
    modes.numbers
      ? fields.map((field) =>
          isNonBlank(field) ? numberToString(stringToNumber(field)) : field,
        )
      : fields;
  const fields = asNumbers(inSeconds(sheet.rows[at.line] ?? []));
  const numbered = modes.expression.replace(/[@$]#/g, (marker) =>
    (marker === "@#" ? dataLineOf(sheet, at.line) : at.column).toString(),
  );
  if (/&[-+0-9I]/.test(numbered)) {
    throw new TableError(
      "Formula contains old &row reference, please rewrite using @-syntax",
    );
  }
  // `org-table-remote-reference-indirection`.
  const named = numbered.replace(REMOTE_BY_FIELD, (_, opening: string, field: string) => {
    const reference = withFirstAndLast(sheet, field);
    const name = rangeAt(sheet, /^\$[0-9]+$/.test(reference) ? `@0${reference}` : reference, at);
    if (typeof name !== "string") throw new Unsupported("a range that names a remote table");
    return opening + name;
  });
  const withRemote = substituteAll(named, REMOTE, (match) =>
    calcReference(inSeconds(settings.remote(match[1], match[2])), modes),
  );
  const withRanges = substituteAll(withRemote, RANGE, (match, text) => {
    if (match[0].length <= 1) return undefined;
    const reference = calcReference(inSeconds(rangeAt(sheet, match[0], at)), modes);
    if (reference.includes(text)) {
      throw new TableError(`Spreadsheet error: invalid reference "${text}"`);
    }
    return reference;
  });
  const offset = (sign: string | undefined): number => (sign ? at.column : 0);
  const withRowRanges = substituteAll(
    withRanges,
    /\$(([-+])?[0-9]+)\.\.\$(([-+])?[0-9]+)/,
    (match) =>
      calcReference(
        subsequence(
          fields,
          offset(match[2]) + Number(match[1]) - 1,
          offset(match[4]) + Number(match[3]),
        ),
        modes,
      ),
  );
  return substituteAll(withRowRanges, /\$(([-+])?[0-9]+)/, (match) => {
    const column = Number(match[1]) + offset(match[2]);
    const field = fields[(column === 0 ? at.column : Math.max(column, 1)) - 1];
    const reference = field === undefined ? "" : calcReference(field, modes);
    if (field === undefined || reference.includes(modes.expression)) {
      throw new TableError(`Invalid field specifier "${match[0]}"`);
    }
    return reference;
  });
};

/** What Calc makes of the formula once the values are in. */
const calculated = (form: string, modes: Modes, settings: FormulaSettings): string => {
  if (TIMESTAMP.test(form)) throw new Unsupported("a timestamp in a formula");
  if (modes.duration !== undefined && DURATION.test(form)) {
    return secondsToString(stringToNumber(timeStringToSeconds(form)), modes.duration, settings);
  }
  const result = calcEval(form, modes.calc, !modes.keepEmpty && modes.numbers);
  if (result.type === "unsupported") throw new Unsupported(result.construct);
  if (modes.duration === undefined) return result.type === "error" ? "#ERROR" : result.text;
  if (result.type === "error") {
    throw new TableError(`Calc could not compute a duration: ${result.message}`);
  }
  if (result.text === "") return "";
  const seconds = DURATION.test(result.text)
    ? timeStringToSeconds(result.text)
    : result.text;
  return secondsToString(stringToNumber(seconds), modes.duration, settings);
};

const formatted = (value: string, format: string): string => {
  try {
    return formatNumber(format, stringToNumber(value));
  } catch (error) {
    if (error instanceof FormatError) throw new TableError(error.message);
    throw error;
  }
};

/**
 * The text a formula gives the field at `at`. The formula comes with its
 * mode string, and with names and `@<`-style references already replaced.
 */
export const evaluateFormula = (
  formula: string,
  sheet: Sheet,
  at: FieldPosition,
  settings: FormulaSettings,
): string => {
  const modes = parseModes(formula, sheet, settings);
  if (modes.expression.length > 2 && modes.expression.startsWith("'(")) {
    throw new Unsupported("an Emacs Lisp formula");
  }
  const value = calculated(withValues(modes, sheet, at, settings), modes, settings);
  const shown =
    modes.format !== undefined && value !== "#ERROR"
      ? formatted(value, modes.format)
      : value.replace(ACTIVE_TIMESTAMP, "[$1]");
  if (/[|\n]/.test(shown)) throw new Unsupported("a result with a bar or a line break in it");
  return shown;
};

const lookup = (name: string, sheet: Sheet, settings: FormulaSettings): string =>
  sheet.parameters.get(name) ??
  settings.constants.get(name) ??
  (name.startsWith("PROP_") ? settings.property(name.slice(5)) : undefined) ??
  "#UNDEFINED_NAME";

/**
 * `org-table-formula-substitute-names`: a `$name` becomes the number of the
 * column so named, or the value of the parameter or constant.
 */
export const substituteNames = (
  formula: string,
  sheet: Sheet,
  settings: FormulaSettings,
): string => {
  const columnNames = [...sheet.columnNames.keys()].sort((a, b) => b.length - a.length);
  const columns =
    columnNames.length === 0
      ? formula
      : formula.replace(
          new RegExp(`\\$(${columnNames.join("|")})(?<=[a-zA-Z0-9])(?![a-zA-Z0-9])`, "gi"),
          (_, name: string) => `$${sheet.columnNames.get(name) ?? ""}`,
        );
  const isLisp = formula.startsWith("'");
  const isDuration = /;.*t.*$/i.test(formula);
  const constant = /\$([a-zA-Z][_a-zA-Z0-9]*)|((?<![a-zA-Z0-9])remote\([^)]*\))/g;
  return iterate({ text: columns, from: 0 }, ({ text, from }) => {
    constant.lastIndex = from;
    const match = constant.exec(text);
    if (match === null) return undefined;
    if (match[2] !== undefined) return { text, from: match.index + match[0].length };
    const found = lookup(match[1], sheet, settings);
    const value = isDuration && isNonBlank(found) ? timeStringToSeconds(found) : found;
    return {
      text: replaced(text, match, isLisp ? value : `(${value})`),
      from: match.index + 1,
    };
  }).text;
};
