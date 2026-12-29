import { planningOf, propertyValue } from "../entry";
import { matchAll } from "../iterate";
import { LocalDateTime, dayNumber } from "../timestamp";
import { fileIndex } from "./entries";
import { AgendaFile, Entry } from "./types";

type Predicate = (entry: Entry) => boolean;

export interface Matcher {
  matches: Predicate;
  /** Set by a `/!` in the match: only unfinished TODO entries. */
  todoOnly: boolean;
}

const TAG_CHARS = String.raw`[\p{L}\p{M}\p{Nd}\p{Nl}_@#%]+`;
const OPERATOR = String.raw`[<=>]=?|[!/]=|<>`;
const TERM = new RegExp(
  String.raw`^&?([-+:])?(\{[^}]+\}|(?:((?:[\p{L}\p{M}\p{Nd}_]+|\\\S)+)(${OPERATOR})(\*)?` +
    String.raw`(\{[^}]+\}|"[^"]*"|-?[.\d]+(?:[eE][-+]?\d+)?))|${TAG_CHARS})`,
  "u",
);
const PLANNING_LINE = /^[ \t]*(?:CLOSED|DEADLINE|SCHEDULED):/;
const TIME_OPERAND =
  /^"[[<](?:\d+|now|today|tomorrow|[+-]\d+[dmwy]).*[\]>]"$/;

/** Emacs regexp syntax, as far as match strings use it, in JavaScript's. */
const emacsRegExp = (source: string): RegExp => {
  const converted = source.replace(
    /\\([()|{}<>_])|\\(.)|([()|{}])/g,
    (_, group: string, escaped: string, bare: string) =>
      group !== undefined
        ? "<>".includes(group)
          ? "\\b"
          : group === "_"
            ? ""
            : group
        : escaped !== undefined
          ? `\\${escaped}`
          : `\\${bare}`,
  );
  return new RegExp(converted, "i");
};

const MINUTES_PER: Record<string, number> = {
  h: 60,
  d: 1440,
  w: 10080,
  m: 44640,
  y: 525960,
};

const minutesOf = (time: LocalDateTime): number =>
  dayNumber(time) * 1440 + time.hour * 60 + time.minute;

/** `org-2ft`: a timestamp as minutes since 1970, 0 when the text has none. */
const stampMinutes = (text: string): number => {
  const match =
    /(\d{4})-(\d{2})-(\d{2})(?:[^\d\n>\]]*?(\d{1,2}):(\d{2}))?/.exec(text);
  return match === null
    ? 0
    : minutesOf({
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: Number(match[4] ?? 0),
        minute: Number(match[5] ?? 0),
      });
};

/** `org-matcher-time`: `<now>`, `<today>`, `<+2d>` and timestamps as minutes since 1970. */
const operandMinutes = (operand: string, now: LocalDateTime): number => {
  const today = dayNumber(now) * 1440;
  const relative = /^<([-+]\d+)([hdwmy])>$/.exec(operand);
  if (operand === "<now>") return minutesOf(now);
  if (operand === "<today>") return today;
  if (operand === "<tomorrow>") return today + 1440;
  if (operand === "<yesterday>") return today - 1440;
  if (relative) {
    const base = relative[2] === "h" ? minutesOf(now) : today;
    return base + Number(relative[1]) * MINUTES_PER[relative[2]];
  }
  return stampMinutes(operand);
};

type Compare<T> = (a: T, b: T) => boolean;

const comparison = <T>(operator: string): Compare<T> =>
  operator === "<"
    ? (a, b) => a < b
    : operator === ">"
      ? (a, b) => a > b
      : operator === "<=" || operator === "=<"
        ? (a, b) => a <= b
        : operator === ">=" || operator === "=>"
          ? (a, b) => a >= b
          : operator === "=" || operator === "=="
            ? (a, b) => a === b
            : (a, b) => a !== b;

/** The first plain stamp of an entry, which Org offers as TIMESTAMP and TIMESTAMP_IA. */
const firstStamp = (
  file: AgendaFile,
  entry: Entry,
  pattern: RegExp,
): string | null => {
  const { src } = file;
  const end = fileIndex(file).entries[entry.index + 1]?.line ?? src.lines.length;
  return (
    src.lines
      .slice(entry.line, end)
      .filter((line, index) => index !== 1 || !PLANNING_LINE.test(line))
      .map((line) => pattern.exec(line)?.[0])
      .find(Boolean) ?? null
  );
};

/** `org-entry-get` for a match: special properties first, then the entry's drawer. */
const propertyOf = (
  file: AgendaFile,
  entry: Entry,
  name: string,
): string | null => {
  const { headline } = entry;
  const planning = planningOf(headline);
  const local = headline.tags;
  switch (name) {
    case "LEVEL":
      return String(headline.level);
    case "CATEGORY":
      return entry.category;
    case "TODO":
      return headline.todoKeyword;
    case "PRIORITY":
      return headline.priority ?? file.settings.priorities.default;
    case "ITEM":
      return headline.rawValue;
    case "TAGS":
      return local.length > 0 ? `:${local.join(":")}:` : null;
    case "ALLTAGS":
      return entry.tags.length > 0
        ? `:${entry.tags.map((tag) => tag.name).join(":")}:`
        : null;
    case "SCHEDULED":
      return planning?.scheduled ?? null;
    case "DEADLINE":
      return planning?.deadline ?? null;
    case "CLOSED":
      return planning?.closed ?? null;
    case "TIMESTAMP":
      return firstStamp(file, entry, /<\d{4}-\d{2}-\d{2}[^>\n]*>/);
    case "TIMESTAMP_IA":
      return firstStamp(file, entry, /\[\d{4}-\d{2}-\d{2}[^\]\n]*\]/);
    default:
      return propertyValue(headline, name);
  }
};

const propertyTerm = (
  file: AgendaFile,
  now: LocalDateTime,
  rawName: string,
  operator: string,
  starred: boolean,
  operand: string,
): Predicate => {
  const name = rawName.replace(/\\(.)/g, "$1").toUpperCase();
  const value = (entry: Entry) => propertyOf(file, entry, name);
  const test = ((): Predicate => {
    if (operand.startsWith("{")) {
      const pattern = emacsRegExp(operand.slice(1, -1));
      const negated = ["<>", "!=", "/="].includes(operator);
      return (entry) => pattern.test(value(entry) ?? "") !== negated;
    }
    if (TIME_OPERAND.test(operand)) {
      const wanted = operandMinutes(operand.slice(1, -1), now);
      const compare = comparison<number>(operator);
      return (entry) => {
        const actual = stampMinutes(value(entry) ?? "");
        return actual > 0 && wanted > 0 && compare(actual, wanted);
      };
    }
    if (operand.startsWith('"')) {
      const compare = comparison<string>(operator);
      return (entry) => compare(value(entry) ?? "", operand.slice(1, -1));
    }
    const compare = comparison<number>(operator);
    return (entry) =>
      compare(parseFloat(value(entry) ?? "") || 0, parseFloat(operand) || 0);
  })();
  return starred ? (entry) => value(entry) !== null && test(entry) : test;
};

const and = (predicates: Predicate[]): Predicate => (entry) =>
  predicates.every((predicate) => predicate(entry));

const or = (predicates: Predicate[]): Predicate => (entry) =>
  predicates.some((predicate) => predicate(entry));

/** The terms `text` starts with, each with what is left after it. */
const terms = (text: string): RegExpExecArray[] => {
  const match = TERM.exec(text);
  return match === null || match[0] === ""
    ? []
    : [match, ...terms(text.slice(match[0].length))];
};

const tagsTerm = (
  file: AgendaFile,
  now: LocalDateTime,
  match: RegExpExecArray,
): Predicate => {
  const [, sign, term, property, operator, star, operand] = match;
  const test: Predicate = term.startsWith("{")
    ? ((pattern) => (entry: Entry) =>
        entry.tags.some((tag) => pattern.test(tag.name)))(
        emacsRegExp(term.slice(1, -1)),
      )
    : property !== undefined
      ? propertyTerm(file, now, property, operator, star !== undefined, operand)
      : (entry) => entry.tags.some((tag) => tag.name === term);
  return sign === "-" ? (entry) => !test(entry) : test;
};

const todoTerm = (match: RegExpExecArray): Predicate => {
  const [, sign, term] = match;
  const test: Predicate = term.startsWith("{")
    ? ((pattern) => (entry: Entry) =>
        pattern.test(entry.headline.todoKeyword ?? ""))(
        emacsRegExp(term.slice(1, -1)),
      )
    : (entry) => entry.headline.todoKeyword === term;
  return sign === "-" ? (entry) => !test(entry) : test;
};

/** Splits on `|`, putting back together pieces a backslash before the bar joins. */
const alternatives = (text: string): string[] =>
  text
    .split("|")
    .reduce<string[]>(
      (parts, piece) =>
        parts.length > 0 && parts[parts.length - 1].endsWith("\\")
          ? [...parts.slice(0, -1), `${parts[parts.length - 1]}|${piece}`]
          : [...parts, piece],
      [],
    )
    .filter((part) => part !== "");

/**
 * `org-make-tags-matcher`: a match such as `+work-boss+PRIORITY="A"/!NEXT` as
 * a predicate over the entries of `file`. Tag groups are not expanded.
 */
export const makeMatcher = (
  match: string,
  file: AgendaFile,
  now: LocalDateTime,
): Matcher => {
  const slashes = matchAll(/\/+/g, match).slice(-1)[0];
  const split = slashes !== undefined && !match.slice(slashes.index).includes('"');
  const tagsPart = split ? match.slice(0, slashes.index) : match;
  const afterSlash = split ? match.slice(slashes.index + slashes[0].length) : "";
  const todoOnly = afterSlash.startsWith("!");
  const todoPart = todoOnly ? afterSlash.slice(1) : afterSlash;
  const tagsMatcher =
    tagsPart.trim() === ""
      ? null
      : or(
          alternatives(tagsPart).map((part) =>
            and(terms(part).map((term) => tagsTerm(file, now, term))),
          ),
        );
  const todoMatcher =
    todoPart.trim() === ""
      ? null
      : or(alternatives(todoPart).map((part) => and(terms(part).map(todoTerm))));
  const matchers = [tagsMatcher, todoMatcher].filter(
    (matcher): matcher is Predicate => matcher !== null,
  );
  return { matches: and(matchers), todoOnly };
};
