import { unfold } from "../iterate";
import { CalcError, unsupported } from "./errors";
import { Real, ZERO, floatOf, makeFloat, makeFrac, normalize, toFloat } from "./number";

// Calc's algebraic reader, `math-read-exprs` in calc-aent.el, for the part of
// the syntax this port evaluates. Calc's precedences are its own: `*` binds
// tighter than `/` and groups to the right, so `a/b*c` is a/(b*c) and
// `a*b*c` is a*(b*c), which matters once floats round. Where Calc reports a
// syntax error this throws CalcError; syntax that is valid Calc but outside
// the port throws Unsupported.

export type Node =
  | { type: "number"; value: Real }
  | { type: "variable"; name: string }
  | { type: "string"; text: string }
  | { type: "vector"; items: Node[] }
  | { type: "call"; name: string; args: Node[] };

type TokenKind = "number" | "symbol" | "string" | "punc" | "dollar" | "hash" | "end";

interface Token {
  kind: TokenKind;
  data: string;
  /** Where the next token starts. */
  end: number;
}

interface State {
  text: string;
  token: Token;
  prec: number;
}

type Parsed<T> = [T, State];

const MOST_DIGITS = 19000;

const NUMBER = new RegExp(
  String.raw`_?([0-9]+.?0*@ *)?([0-9]+.?0*' *)?(0*([2-9]|1[0-4])(##?|\^\^)[0-9a-dA-D.]+[eE][-+_]?[0-9]+|0*([2-9]|[0-2][0-9]|3[0-6])(##?|\^\^)[0-9a-zA-Z:.]+|[0-9]+:[0-9:]+|[0-9.]+([eE][-+_]?[0-9]+)?"?)?`,
  "y",
);
const SYMBOL = /[a-zA-Z0-9'#]*/y;
const LONG_PUNCTUATION =
  /~=|<=|>=|<>|\/=|\+\/-|\*\*|<<|>>|==|!=|&&&|\|\|\||!!!|&&|\|\||!!|:=|::|=>/y;
const STRING = /"((?:[^"\\]|\\.)*)("|$)/y;

const matchAt = (pattern: RegExp, text: string, at: number): string | undefined => {
  const sticky = new RegExp(pattern.source, pattern.flags);
  sticky.lastIndex = at;
  return sticky.exec(text)?.[0];
};

const readToken = (text: string, at: number): Token => {
  if (at >= text.length) return { kind: "end", data: "", end: at };
  const char = text[at];
  if (char === " " || char === "\n" || char === "\t") return readToken(text, at + 1);
  if (/[a-zA-Z]/.test(char)) {
    const data = matchAt(SYMBOL, text, at) ?? "";
    return { kind: "symbol", data, end: at + data.length };
  }
  if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(text[at + 1] ?? ""))) {
    const data = matchAt(NUMBER, text, at) ?? "";
    return { kind: "number", data, end: at + data.length };
  }
  if (char === "_") return unsupported("`_' in a formula");
  if (char === "$") return { kind: "dollar", data: char, end: at + 1 };
  if (char === "#") return { kind: "hash", data: char, end: at + 1 };
  const long = matchAt(LONG_PUNCTUATION, text, at);
  if (long !== undefined) return { kind: "punc", data: long, end: at + long.length };
  if (char === '"') {
    const whole = matchAt(STRING, text, at) ?? char;
    const closed = whole.length > 1 && whole.endsWith('"');
    return {
      kind: "string",
      data: whole.slice(1, closed ? -1 : undefined),
      end: at + whole.length,
    };
  }
  if (text.startsWith("%%", at)) return unsupported("a `%%' comment");
  return { kind: "punc", data: char, end: at + 1 };
};

const advance = (state: State): State => ({
  ...state,
  token: readToken(state.text, state.token.end),
});

const isPunc = ({ token }: State, data: string): boolean =>
  token.kind === "punc" && token.data === data;

const atEnd = ({ token }: State): boolean => token.kind === "end";

const call = (name: string, ...args: Node[]): Node => ({ type: "call", name, args });

/** `math-read-number`: a float is rounded to the working precision as it is read. */
const readNumber = (text: string, prec: number): Real | undefined => {
  if (text.length > MOST_DIGITS) return unsupported("a number too long for Emacs to read");
  if (/^[0-9]+$/.test(text)) return BigInt(text);
  const mixed = /^([0-9]+):([0-9]+):([0-9]+)$/.exec(text);
  if (mixed) {
    const [whole, num, den] = mixed.slice(1).map(BigInt);
    return den === ZERO ? undefined : makeFrac(num + whole * den, den);
  }
  const fraction = /^([0-9]+):([0-9]+)$/.exec(text);
  if (fraction) {
    const [num, den] = fraction.slice(1).map(BigInt);
    return den === ZERO ? undefined : makeFrac(num, den);
  }
  if (/[^-+0-9eE.]/.test(text)) return unsupported(`the number form ${text}`);
  const decimal = /^([0-9]*)\.([0-9]*)$/.exec(text);
  if (decimal) {
    const [whole, places] = decimal.slice(1);
    return whole + places === ""
      ? undefined
      : makeFloat(BigInt(whole + places), -places.length, prec);
  }
  const exponential = /^(.*)[eE]([-+]?[0-9]+)$/.exec(text);
  if (!exponential) return undefined;
  const [digits, power] = exponential.slice(1);
  const mantissa = digits === "" ? BigInt(1) : readNumber(digits, prec);
  if (mantissa === undefined || power.replace(/^[-+]/, "").length > 7) return undefined;
  const { mant, exp } = toFloat(mantissa, prec);
  return normalize(floatOf(mant, exp + Number(power)), prec);
};

interface Operator {
  name: string;
  /** How tightly it binds what is on its left; the reader stops below its level. */
  left: number;
  /** The level its right operand is read at, or -1 for a postfix operator. */
  right: number;
}

const INEQUALITIES = ["lt", "gt", "leq", "geq", "eq", "neq"];

const BINARY: Record<string, Operator> = {
  "*": { name: "*", left: 196, right: 195 },
  "^": { name: "^", left: 201, right: 200 },
  "**": { name: "^", left: 201, right: 200 },
  "/": { name: "/", left: 190, right: 191 },
  "%": { name: "%", left: 190, right: 191 },
  "\\": { name: "idiv", left: 190, right: 191 },
  "+": { name: "+", left: 180, right: 181 },
  "-": { name: "-", left: 180, right: 181 },
  "<": { name: "lt", left: 160, right: 161 },
  ">": { name: "gt", left: 160, right: 161 },
  "<=": { name: "leq", left: 160, right: 161 },
  ">=": { name: "geq", left: 160, right: 161 },
  "=": { name: "eq", left: 160, right: 161 },
  "==": { name: "eq", left: 160, right: 161 },
  "!=": { name: "neq", left: 160, right: 161 },
  "&&": { name: "land", left: 110, right: 111 },
  "||": { name: "lor", left: 100, right: 101 },
  "?": { name: "if", left: 91, right: 90 },
};

const POSTFIX: Record<string, Operator> = {
  "%": { name: "percent", left: 1100, right: -1 },
  "!": { name: "fact", left: 210, right: -1 },
};

const IMPLICIT: Operator = { name: "*", left: 196, right: 195 };

// Operators Calc reads that lead outside the port.
const OTHER_OPERATORS = [
  "_", "mod", "+/-", "!!", "|", "&&&", "|||", "!!!", ":=", "::", "=>",
  "~=", "<>", "/=", "<<", ">>",
];

/** `math-factor-after`: whether the token after this one can start an operand. */
const factorAfter = (state: State): boolean => {
  const { kind, data } = advance(state).token;
  return (
    ["number", "symbol", "dollar", "hash", "string"].includes(kind) ||
    (kind === "punc" && ["-", "+", "!", "(", "[", "{", "!!!"].includes(data))
  );
};

/** The operator the current token is, or the implied multiplication before an operand. */
const operatorAt = (state: State): { operator: Operator; implicit: boolean } | undefined => {
  const { kind, data } = state.token;
  if (kind === "string" || kind === "end") return undefined;
  if ((kind === "punc" || kind === "symbol") && OTHER_OPERATORS.includes(data)) {
    return unsupported(`the operator ${data}`);
  }
  if (kind === "punc") {
    const postfix = POSTFIX[data];
    const binary = BINARY[data];
    if (postfix && !(binary && factorAfter(state))) {
      return { operator: postfix, implicit: false };
    }
    if (binary) return { operator: binary, implicit: false };
  }
  const startsOperand =
    ["symbol", "number", "dollar", "hash"].includes(kind) ||
    (kind === "punc" && (data === "(" || data === "["));
  return startsOperand ? { operator: IMPLICIT, implicit: true } : undefined;
};

const isInequality = (node: Node): boolean =>
  node.type === "call" && INEQUALITIES.includes(node.name) && node.args.length === 2;

/** `math-read-expr-level`: operators that bind at `level` or tighter, applied left to right. */
const readLevel = (state: State, level: number): Parsed<Node> => {
  const [first, after] = readFactor(state);
  return continueLevel(first, after, level, true);
};

const continueLevel = (
  left: Node,
  state: State,
  level: number,
  first: boolean,
): Parsed<Node> => {
  const found = operatorAt(state);
  if (found === undefined || found.operator.left < level) return [left, state];
  const { operator, implicit } = found;
  const after = implicit ? state : advance(state);
  if (operator.name === "if") {
    const [then, afterThen] = readLevel(after, 0);
    if (!isPunc(afterThen, ":")) throw new CalcError("Expected `:'");
    const [otherwise, rest] = readLevel(advance(afterThen), operator.right);
    return continueLevel(call("if", left, then, otherwise), rest, level, false);
  }
  if (operator.right === -1) {
    return continueLevel(call(operator.name, left), after, level, false);
  }
  if (!first && INEQUALITIES.includes(operator.name) && isInequality(left)) {
    return unsupported("a chain of comparisons");
  }
  const [right, rest] = readLevel(after, operator.right);
  return continueLevel(call(operator.name, left, right), rest, level, false);
};

/**
 * Expressions in a row. `next` says where the one after a state starts, or
 * undefined where the row ends. A range can put thousands of them here.
 */
const readSequence = (
  start: State,
  next: (after: State) => State | undefined,
): Parsed<Node[]> => {
  const read = unfold<State | undefined, Parsed<Node>>(start, (state) => {
    if (state === undefined) return undefined;
    const parsed = readLevel(state, 0);
    return [parsed, next(parsed[1])];
  });
  return [read.map(([node]) => node), read[read.length - 1][1]];
};

/** `math-read-expr-list`: expressions separated by commas. */
const readList = (state: State): Parsed<Node[]> =>
  readSequence(state, (after) => (isPunc(after, ",") ? advance(after) : undefined));

const readCall = (name: string, state: State): Parsed<Node> => {
  if (!/^[a-zA-Z0-9]+$/.test(name)) return unsupported(`the function ${name}`);
  const [args, after]: Parsed<Node[]> =
    isPunc(state, ")") || atEnd(state) ? [[], state] : readList(state);
  if (!isPunc(after, ")") && !atEnd(after)) throw new CalcError("Expected `)'");
  return [call(name, ...args), advance(after)];
};

/** `math-check-for-commas`: whether the bracket opened before `from` separates with commas. */
const bracketContent = (text: string, from: number): { commas: boolean; inside: string } => {
  const scan = (at: number, depth: number): { commas: boolean; end: number } => {
    if (at >= text.length) return { commas: false, end: at };
    const char = text[at];
    if (char === "," && depth === 0) return { commas: true, end: at };
    if ("[{(".includes(char)) return scan(at + 1, depth + 1);
    if ("]})".includes(char)) {
      return depth === 0 ? { commas: false, end: at } : scan(at + 1, depth - 1);
    }
    return scan(at + 1, depth);
  };
  const { commas, end } = scan(from, 0);
  return { commas, inside: text.slice(from, end) };
};

const readItems = (state: State): Parsed<Node[]> =>
  readSequence(state, (after) => {
    if (atEnd(after) || isPunc(after, ";") || isPunc(after, "]")) return undefined;
    return isPunc(after, ",") ? advance(after) : after;
  });

/** `math-read-brackets`. Calc also takes spaces as separators, which the port leaves alone. */
const readVector = (state: State): Parsed<Node> => {
  const { commas, inside } = bracketContent(state.text, state.token.end);
  const opened = advance(state);
  if (isPunc(opened, "]") || atEnd(opened)) {
    return [{ type: "vector", items: [] }, advance(opened)];
  }
  if (!commas && /[ \t\n]/.test(inside.trim())) {
    return unsupported("a vector written with spaces between its elements");
  }
  const [items, after] = readItems(opened);
  if (isPunc(after, ";")) return unsupported("a matrix");
  if (!isPunc(after, "]") && !atEnd(after)) throw new CalcError("Expected `]'");
  return [{ type: "vector", items }, advance(after)];
};

const readParenthesized = (state: State): Parsed<Node> => {
  const [inner, after] = readLevel(advance(state), 0);
  if (isPunc(after, ",") || isPunc(after, ";")) return unsupported("a complex number");
  if (!isPunc(after, ")") && !atEnd(after)) throw new CalcError("Expected `)'");
  return [inner, advance(after)];
};

const readPrefixed = (state: State): Parsed<Node> => {
  const sign = state.token.data;
  const [operand, after] = readLevel(advance(state), sign === "!" ? 1000 : 197);
  if (sign === "+") return [operand, after];
  return [call(sign === "-" ? "neg" : "lnot", operand), after];
};

/** `math-read-factor`: one operand. */
const readFactor = (state: State): Parsed<Node> => {
  const { kind, data } = state.token;
  if (kind === "number") {
    const value = readNumber(data, state.prec);
    if (value === undefined) throw new CalcError("Bad format");
    return [{ type: "number", value }, advance(state)];
  }
  if (kind === "symbol") {
    const after = advance(state);
    if (isPunc(after, "(")) return readCall(data, advance(after));
    return /^[a-zA-Z0-9]+$/.test(data)
      ? [{ type: "variable", name: data }, after]
      : unsupported(`the name ${data}`);
  }
  if (kind === "string") {
    if (data.includes("\\")) return unsupported("a backslash in a string");
    if (data in BINARY || [...OTHER_OPERATORS, "(", "[", "{", "<"].includes(data)) {
      return unsupported(`the string "${data}"`);
    }
    return [{ type: "string", text: data }, advance(state)];
  }
  if (kind === "dollar" || kind === "hash") {
    throw new CalcError(`${data}'s not allowed in this context`);
  }
  if (kind === "punc") {
    if (data === "-" || data === "+" || data === "!") return readPrefixed(state);
    if (data === "(") return readParenthesized(state);
    if (data === "[") return readVector(state);
    if (data === "{" || data === "<" || data === "!!!") {
      return unsupported(`\`${data}' at the start of a value`);
    }
  }
  throw new CalcError("Expected a number");
};

/**
 * Reads a formula as Calc would: one expression, or several separated by
 * commas. Floats are rounded to `prec` digits as they are read.
 */
export const parseCalc = (text: string, prec: number): Node[] => {
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(text)) return unsupported("a character outside ASCII");
  if (text.includes("..")) return unsupported("an interval");
  const start: State = { text, prec, token: readToken(text, 0) };
  const [nodes, after] = readList(start);
  if (!atEnd(after)) throw new CalcError("Syntax error");
  return nodes;
};
