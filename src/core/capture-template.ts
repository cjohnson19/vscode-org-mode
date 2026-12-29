import { applyChanges } from "./edit";
import { headlineAt, setProperty } from "./entry";
import { parseOrg } from "./parse";
import { HEADLINE } from "./patterns";
import { realignTags } from "./refile";
import { createSource } from "./source";
import {
  DAY_NAMES,
  LocalDate,
  LocalDateTime,
  TimeOfDay,
  dayNumber,
  formatTimestamp,
  timestampOf,
  weekday,
} from "./timestamp";

/** What the non-interactive `%` escapes of a capture template expand to. */
export interface TemplateValues {
  now: LocalDateTime;
  /** `%i`: the text that was selected when capture started. */
  initial?: string;
  /** `%a`: a link to where capture started, as `[[target][description]]`. */
  annotation?: string;
  /** `%x`, and `%c` unless `killRing` is given. */
  clipboard?: string;
  /** `%c`. */
  killRing?: string;
  /** `%F`: the full path of the file capture started in; `%f` is its last part. */
  file?: string;
  /** `%n`. */
  userName?: string;
  /** `%k` and `%K`: the title of, and a link to, the clocked task. */
  clockHeading?: string;
  clockLink?: string;
  /** `%:keyword` values, such as `link` and `description`. */
  linkProperties?: Record<string, string>;
}

const FULL_DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const padded = (value: number, width: number, fill: string): string => {
  const digits = String(value);
  return fill.repeat(Math.max(width - digits.length, 0)) + digits;
};

const dayOfYear = (date: LocalDate): number =>
  dayNumber(date) - dayNumber({ year: date.year, month: 1, day: 1 }) + 1;

/** The `format-time-string` conversions people use in `%<...>` escapes. */
export const formatTime = (format: string, time: LocalDateTime): string =>
  format.replace(/%([-_0^#]*)([A-Za-z%])/g, (whole, flags: string, code: string) => {
    const number = (value: number, width: number, fill = "0"): string =>
      flags.includes("-")
        ? String(value)
        : padded(value, width, flags.includes("_") ? " " : fill);
    const text = (value: string): string =>
      flags.includes("^") ? value.toUpperCase() : value;
    const hour12 = time.hour % 12 === 0 ? 12 : time.hour % 12;
    switch (code) {
      case "Y":
        return String(time.year);
      case "y":
        return number(time.year % 100, 2);
      case "m":
        return number(time.month, 2);
      case "d":
        return number(time.day, 2);
      case "e":
        return number(time.day, 2, " ");
      case "H":
        return number(time.hour, 2);
      case "I":
        return number(hour12, 2);
      case "M":
        return number(time.minute, 2);
      case "S":
        return number(0, 2);
      case "p":
        return text(time.hour < 12 ? "AM" : "PM");
      case "a":
        return text(DAY_NAMES[weekday(time)]);
      case "A":
        return text(FULL_DAY_NAMES[weekday(time)]);
      case "b":
      case "h":
        return text(MONTH_NAMES[time.month - 1].slice(0, 3));
      case "B":
        return text(MONTH_NAMES[time.month - 1]);
      case "j":
        return number(dayOfYear(time), 3);
      case "u":
        return String(weekday(time) === 0 ? 7 : weekday(time));
      case "w":
        return String(weekday(time));
      case "F":
        return formatTime("%Y-%m-%d", time);
      case "R":
        return formatTime("%H:%M", time);
      case "T":
        return formatTime("%H:%M:%S", time);
      case "D":
        return formatTime("%m/%d/%y", time);
      case "%":
        return "%";
      default:
        return whole;
    }
  });

const LINK = /\[\[(.*?)\](\[.*?\])?\]/;

interface Escape {
  /** How many of the backslashes before the `%` Org removes. */
  dropped: number;
  escaped: boolean;
}

/** `org-capture-escaped-%`: an odd run of backslashes escapes the placeholder. */
const escapeBefore = (text: string): Escape => {
  const run = /\\*$/.exec(text)?.[0].length ?? 0;
  return { dropped: Math.floor((run + 1) / 2), escaped: run % 2 === 1 };
};

/** A replacement that also rewrites the text built before it. */
interface Rebuilt {
  built: string;
}

/**
 * Replaces each match of `pattern`, left to right, with what `replace` makes
 * of it and of the text built so far. Replacements are not scanned again,
 * and an escaped placeholder stays, less the backslashes that escaped it.
 */
const expandEach = (
  text: string,
  pattern: RegExp,
  replace: (match: RegExpExecArray, before: string) => string | Rebuilt,
): string => {
  const scanner = new RegExp(pattern.source, "g");
  const step = (built: string, at: number): string => {
    scanner.lastIndex = at;
    const match = scanner.exec(text);
    if (match === null) return built + text.slice(at);
    const before = built + text.slice(at, match.index);
    const { dropped, escaped } = escapeBefore(before);
    const kept = before.slice(0, before.length - dropped);
    const end = match.index + match[0].length;
    if (escaped) return step(kept + match[0], end);
    const replacement = replace(match, kept);
    return step(
      typeof replacement === "string" ? kept + replacement : replacement.built,
      end,
    );
  };
  return step("", 0);
};

const lastLine = (text: string): string => text.slice(text.lastIndexOf("\n") + 1);

const SIMPLE_ESCAPE = /%(:[-A-Za-z]+|<([^>\n]+)>|[aAcfFikKlLntTuUx])/;

/**
 * Expands the escapes that need no answer from the user. `%^{...}` prompts
 * and the `%?` cursor mark are left for `fillPrompts` and `takeCursor`;
 * `%(sexp)` and `%[file]` are not supported and stay as written.
 */
export const expandTemplate = (template: string, values: TemplateValues): string => {
  const annotation =
    values.annotation === undefined || values.annotation === "[[]]"
      ? ""
      : values.annotation;
  const link = LINK.exec(annotation);
  const linkForm = (form: (target: string) => string): string =>
    link
      ? annotation.slice(0, link.index) +
        form(link[1]) +
        annotation.slice(link.index + link[0].length)
      : annotation;
  const stamp = (active: boolean, withTime: boolean): string =>
    formatTimestamp(
      timestampOf(values.now, { active, time: withTime ? values.now : null }),
    );
  const file = values.file ?? "";
  const simple: Record<string, () => string> = {
    a: () => annotation,
    A: () => linkForm((target) => `[[${target}][%^{Link description}]]`),
    l: () => linkForm((target) => `[[${target}]]`),
    L: () => linkForm((target) => target),
    c: () => values.killRing ?? values.clipboard ?? "",
    x: () => values.clipboard ?? "",
    f: () => file.slice(file.lastIndexOf("/") + 1),
    F: () => file,
    k: () => values.clockHeading ?? "",
    K: () => values.clockLink ?? "",
    n: () => values.userName ?? "",
    t: () => stamp(true, false),
    T: () => stamp(true, true),
    u: () => stamp(false, false),
    U: () => stamp(false, true),
  };
  return expandEach(template, SIMPLE_ESCAPE, (match, before) => {
    const [, name, timeFormat] = match;
    if (timeFormat !== undefined) return formatTime(timeFormat, values.now);
    if (name.startsWith(":")) return values.linkProperties?.[name.slice(1)] ?? "";
    if (name === "i") {
      const initial = values.linkProperties?.initial ?? values.initial ?? "";
      return initial.replace(/\n/g, `\n${lastLine(before)}`);
    }
    return simple[name]();
  });
};

export type PromptKind = "string" | "tags" | "date" | "clipboard" | "property";

/** A `%^...` placeholder, which the user has to answer. */
export interface TemplatePrompt {
  kind: PromptKind;
  /** The letter after the braces, such as `g` or `T`; empty for a plain prompt. */
  key: string;
  /** The text in the braces before the first `|`; for a property, its name. */
  prompt: string | null;
  defaultValue: string | null;
  completions: string[];
}

const PROMPT = /%\^(?:\{([^}]*)\})?([CgGLptTuU])?/;

const promptKind = (key: string): PromptKind =>
  key === ""
    ? "string"
    : "gG".includes(key)
      ? "tags"
      : "CL".includes(key)
        ? "clipboard"
        : key === "p"
          ? "property"
          : "date";

const promptOf = (match: RegExpExecArray): TemplatePrompt => {
  const items = match[1] === undefined ? [] : match[1].split("|");
  const key = match[2] ?? "";
  return {
    kind: promptKind(key),
    key,
    prompt: items[0] ?? null,
    defaultValue: items[1] ?? null,
    completions: items.slice(2),
  };
};

/** The prompts of an expanded template in the order Org asks them. */
export const templatePrompts = (text: string): TemplatePrompt[] => {
  const prompts: TemplatePrompt[] = [];
  expandEach(text, PROMPT, (match) => {
    prompts.push(promptOf(match));
    return "";
  });
  return prompts;
};

export interface DateAnswer {
  date: LocalDate;
  /** The time to write: what the user gave, or the current time. */
  time: TimeOfDay | null;
  /** True when the user gave the time, which makes even `%^t` write it. */
  timeGiven?: boolean;
}

/** Reads what was typed at a date prompt; null when it is not a date. */
export type DateParser = (text: string, now: LocalDateTime) => DateAnswer | null;

const ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?$/;

/**
 * The date parser capture uses until a fuller one is plugged in:
 * `YYYY-MM-DD`, optionally followed by `HH:MM`. Nothing typed means now.
 */
export const parseIsoDate: DateParser = (text, now) => {
  const typed = text.trim();
  const clock = { hour: now.hour, minute: now.minute };
  if (typed === "") return { date: now, time: clock };
  const match = ISO_DATE.exec(typed);
  if (match === null) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const isDate = month >= 1 && month <= 12 && day >= 1 && day <= 31;
  const hasTime = match[4] !== undefined;
  if (!isDate || (hasTime && (hour > 23 || minute > 59))) return null;
  return {
    date: { year, month, day },
    time: hasTime ? { hour, minute } : clock,
    timeGiven: hasTime,
  };
};

/** A string for most prompts, tag names for `%^g`, a date for `%^t` and friends. */
export type PromptAnswer = string | string[] | DateAnswer;

const isDateAnswer = (answer: PromptAnswer | undefined): answer is DateAnswer =>
  typeof answer === "object" && !Array.isArray(answer);

const dateText = (key: string, { date, time, timeGiven }: DateAnswer): string =>
  formatTimestamp(
    timestampOf(date, {
      active: key.toLowerCase() === "t",
      time: timeGiven || key === key.toUpperCase() ? time : null,
    }),
  );

const stringOf = (answer: PromptAnswer | undefined): string =>
  typeof answer === "string" ? answer : "";

/** A property set in the entry that holds the end of `text`, as `%^{name}p` does. */
const withProperty = (
  text: string,
  { key, value }: { key: string; value: string },
): string => {
  const src = createSource(text);
  const headline = headlineAt(src, parseOrg(text), text.length);
  return headline ? applyChanges(text, setProperty(src, headline, key, value)) : text;
};

/** `before` with tags added where it ends, colons shared with what is around. */
const withTags = (
  before: string,
  tags: string,
  rest: string,
  tagsColumn?: number,
): string => {
  const added =
    (before.endsWith(":") ? "" : ":") + tags + (rest.startsWith(":") ? "" : ":");
  const line = lastLine(before) + added;
  const restOfLine = rest.slice(0, (rest + "\n").indexOf("\n"));
  const aligned =
    HEADLINE.test(line) && restOfLine.trim() === ""
      ? realignTags(line, tagsColumn)
      : line;
  return before.slice(0, before.length - lastLine(before).length) + aligned;
};

/**
 * Puts the answers, given in the order of `templatePrompts`, in place of the
 * prompts, then `%\N` references to the Nth plain answer, and trims the
 * result the way Org does: no blank lines before the text, one newline after.
 */
export const fillPrompts = (
  text: string,
  answers: PromptAnswer[],
  tagsColumn?: number,
): string => {
  const remaining = [...answers];
  const strings: string[] = [];
  const properties: { key: string; value: string }[] = [];
  const filled = expandEach(text, PROMPT, (match, before) => {
    const prompt = promptOf(match);
    const answer = remaining.shift();
    if (prompt.kind === "tags") {
      const tags = Array.isArray(answer) ? answer.join(":") : stringOf(answer);
      if (tags.trim() === "") return "";
      const rest = text.slice(match.index + match[0].length);
      return { built: withTags(before, tags, rest, tagsColumn) };
    }
    if (prompt.kind === "date") {
      return isDateAnswer(answer) ? dateText(prompt.key, answer) : stringOf(answer);
    }
    if (prompt.kind === "clipboard") {
      return prompt.key === "L" ? `[[${stringOf(answer)}]]` : stringOf(answer);
    }
    if (prompt.kind === "property") {
      properties.push({ key: prompt.prompt ?? "", value: stringOf(answer) });
      return "";
    }
    const value = stringOf(answer) || prompt.defaultValue || "";
    strings.push(value);
    return value;
  });
  const referenced = expandEach(
    filled,
    /%\\([1-9][0-9]*)/,
    (match) => strings[Number(match[1]) - 1] ?? "",
  );
  return cleanTemplate(properties.reduce(withProperty, referenced));
};

const untabify = (line: string): string =>
  line.split("\t").reduce((built, part, index) =>
    index === 0 ? part : built + " ".repeat(8 - (built.length % 8)) + part,
  );

/**
 * The last step of `org-capture-fill-template`: blank lines before the text
 * go, everything after its last line becomes one newline, tabs become spaces.
 */
export const cleanTemplate = (text: string): string => {
  const firstText = text.search(/[^ \t\n]/);
  if (firstText === -1) return "";
  const start = text.lastIndexOf("\n", firstText) + 1;
  const lastText = text.length - (/[ \t\n]*$/.exec(text)?.[0].length ?? 0);
  const lineEnd = text.indexOf("\n", lastText);
  const body = text.slice(start, lineEnd === -1 ? text.length : lineEnd);
  return `${body.split("\n").map(untabify).join("\n")}\n`;
};

export interface CursorMark {
  text: string;
  /** Where `%?` was; null when the template has none. */
  cursor: number | null;
}

/** Removes the first `%?`, where Org leaves the cursor for the user to type. */
export const takeCursor = (text: string): CursorMark => {
  const at = text.indexOf("%?");
  return at === -1
    ? { text, cursor: null }
    : { text: text.slice(0, at) + text.slice(at + 2), cursor: at };
};
