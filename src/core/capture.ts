import { Headline, OrgData, OrgElement, PlainList, Table } from "./element-types";
import { headingFields, propertyValue } from "./entry";
import { findIndexFrom } from "./iterate";
import { parseOrg } from "./parse";
import {
  CLOCK_PREFIX,
  DRAWER,
  DRAWER_END,
  HEADLINE,
  ITEM,
  PLANNING,
  PROPERTIES,
  TABLE,
  TABLE_RULE,
} from "./patterns";
import { isSubtreeText, subtreeAtLevel } from "./refile";
import { Source, createSource, indentation, isBlank, lineAt } from "./source";
import { alignLines } from "./table";
import { TodoKeywords } from "./todo-keywords";
import { flattenElements } from "./traverse";

export type CaptureType = "entry" | "item" | "checkitem" | "table-line" | "plain";

/** Where in a file a capture goes; the file itself is the caller's to find. */
export type CaptureTarget =
  | { type: "file" }
  | { type: "file+headline"; headline: string }
  | { type: "file+olp"; olp: string[] }
  | { type: "file+regexp"; regexp: string }
  | { type: "id"; id: string };

export interface CaptureOptions {
  /** File the capture first, not last. */
  prepend?: boolean;
  emptyLines?: number;
  emptyLinesBefore?: number;
  emptyLinesAfter?: number;
  tagsColumn?: number;
}

/** The default text of each type when a template gives none, as in Org. */
export const DEFAULT_TEMPLATES: Record<CaptureType, string> = {
  entry: "* %?\n  %a",
  item: "- %?",
  checkitem: "- [ ] %?",
  "table-line": "| %? |",
  plain: "",
};

export class CaptureError extends Error {}

interface Doc {
  src: Source;
  tree: OrgData;
}

const parse = (text: string, keywords: TodoKeywords): Doc => ({
  src: createSource(text),
  tree: parseOrg(text, { todoKeywords: keywords }),
});

const headlines = (tree: OrgData): Headline[] =>
  flattenElements(tree).filter(
    (element): element is Headline => element.type === "headline",
  );

const offsetOfLine = (src: Source, line: number): number =>
  line >= src.lines.length ? src.text.length : src.starts[line];

const nextHeadingLine = (src: Source, after: number): number => {
  const next = findIndexFrom(src.lines, after + 1, src.lines.length, (line) =>
    HEADLINE.test(line),
  );
  return next === -1 ? src.lines.length : next;
};

const STATISTICS_AROUND = /^(?:\[[0-9%/]+\] *)*|(?: *\[[0-9%/]+\])*$/g;

/** A heading's title as `org-complex-heading-regexp-format` matches it. */
const targetTitle = (line: string, keywords: TodoKeywords): string =>
  headingFields(line, keywords).title.replace(STATISTICS_AROUND, "");

const sameTitle = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

interface Location {
  text: string;
  /** The heading the capture goes under; null for the file itself. */
  heading: number | null;
  /** A position a regexp target points at. */
  exact: number | null;
}

const titled = (
  { src, tree }: Doc,
  title: string,
  keywords: TodoKeywords,
  within: (headline: Headline) => boolean = () => true,
): Headline[] =>
  headlines(tree).filter(
    (headline) =>
      within(headline) &&
      sameTitle(targetTitle(src.lines[lineAt(src, headline.begin)], keywords), title),
  );

/** `org-find-olp`: each step must name exactly one child of the step before. */
const findOutlinePath = (doc: Doc, path: string[], keywords: TodoKeywords): Headline => {
  const found = path.reduce<Headline | null>((parent, title) => {
    const level = (parent?.level ?? 0) + 1;
    const matches = titled(
      doc,
      title,
      keywords,
      (headline) =>
        headline.level === level &&
        (parent === null ||
          (parent.begin < headline.begin && headline.begin < parent.end)),
    );
    if (matches.length === 0) {
      throw new CaptureError(`Heading not found on level ${level}: ${title}`);
    }
    if (matches.length > 1) {
      throw new CaptureError(`Heading not unique on level ${level}: ${title}`);
    }
    return matches[0];
  }, null);
  if (found === null) throw new CaptureError("Empty outline path");
  return found;
};

const locate = (
  text: string,
  target: CaptureTarget,
  keywords: TodoKeywords,
  prepend: boolean,
): Location => {
  const doc = parse(text, keywords);
  const at = (headline: Headline): Location => ({
    text,
    heading: lineAt(doc.src, headline.begin),
    exact: null,
  });
  switch (target.type) {
    case "file":
      return { text, heading: null, exact: null };
    case "file+headline": {
      const [existing] = titled(doc, target.headline, keywords);
      if (existing) return at(existing);
      const lineBreak = text === "" || text.endsWith("\n") ? "" : "\n";
      return {
        text: `${text}${lineBreak}* ${target.headline}\n`,
        heading: createSource(text + lineBreak).lines.length,
        exact: null,
      };
    }
    case "file+olp":
      return at(findOutlinePath(doc, target.olp, keywords));
    case "file+regexp": {
      const match = new RegExp(target.regexp, "im").exec(text);
      if (match === null) throw new CaptureError("No match for target regexp in file");
      const exact = match.index + (prepend ? 0 : match[0].length);
      const line = lineAt(doc.src, Math.min(exact, Math.max(text.length - 1, 0)));
      return {
        text,
        heading: HEADLINE.test(doc.src.lines[line] ?? "") ? line : null,
        exact,
      };
    }
    case "id": {
      const entry = headlines(doc.tree).find(
        (headline) => propertyValue(headline, "ID") === target.id,
      );
      if (entry === undefined) {
        throw new CaptureError(`Cannot find target ID "${target.id}"`);
      }
      return at(entry);
    }
  }
};

const count = (options: CaptureOptions, side: "Before" | "After"): number =>
  (side === "Before" ? options.emptyLinesBefore : options.emptyLinesAfter) ??
  options.emptyLines ??
  0;

/**
 * Inserts `block` at `at` as Org's capture does: on a line of its own, with
 * the blank lines around the spot replaced by exactly `before` and `after`
 * of them. Null for a side leaves the blank lines there alone.
 */
const insertBlock = (
  text: string,
  at: number,
  block: string,
  before: number | null,
  after: number | null,
): string => {
  const head = text.slice(0, at);
  const midLine = at > 0 && text[at - 1] !== "\n";
  const lastText = head.replace(/[ \t\n\r]+$/, "").length;
  const lineBreak = head.indexOf("\n", lastText);
  const keep =
    before === null || midLine
      ? at
      : Math.min(lineBreak === -1 ? at : lineBreak + 1, at);
  const body = block.endsWith("\n") ? block : `${block}\n`;
  const tail = text.slice(at);
  return (
    text.slice(0, keep) +
    (midLine ? "\n" : "") +
    "\n".repeat(before ?? 0) +
    (after === null ? body : body.replace(/\n(?:[ \t]*\n)+$/, "\n")) +
    "\n".repeat(after ?? 0) +
    (after === null ? tail : tail.replace(/^(?:[ \t]*\n)+/, ""))
  );
};

const headlineOnLine = ({ src, tree }: Doc, line: number): Headline | undefined =>
  headlines(tree).find((headline) => lineAt(src, headline.begin) === line);

const placeEntry = (
  location: Location,
  content: string,
  keywords: TodoKeywords,
  options: CaptureOptions,
): string => {
  if (!isSubtreeText(content)) {
    throw new CaptureError("Template is not a valid Org entry or tree");
  }
  const doc = parse(location.text, keywords);
  const { src } = doc;
  const parent =
    location.heading === null ? undefined : headlineOnLine(doc, location.heading);
  const at = options.prepend
    ? offsetOfLine(src, nextHeadingLine(src, location.heading ?? -1))
    : parent
      ? parent.end
      : src.text.length;
  return insertBlock(
    src.text,
    at,
    subtreeAtLevel(content, (parent?.level ?? 0) + 1, options.tagsColumn),
    count(options, "Before"),
    count(options, "After"),
  );
};

/** The line after a heading's planning line and property drawer. */
const endOfMetaData = (src: Source, heading: number, full: boolean): number => {
  const afterPlanning = PLANNING.test(src.lines[heading + 1] ?? "")
    ? heading + 2
    : heading + 1;
  const drawerEnd = (from: number): number =>
    findIndexFrom(src.lines, from + 1, nextHeadingLine(src, heading), (line) =>
      DRAWER_END.test(line),
    );
  const propertiesEnd = PROPERTIES.test(src.lines[afterPlanning] ?? "")
    ? drawerEnd(afterPlanning)
    : -1;
  const afterDrawer = propertiesEnd === -1 ? afterPlanning : propertiesEnd + 1;
  if (!full) return afterDrawer;
  const skip = (line: number): number => {
    const text = src.lines[line];
    if (text === undefined || HEADLINE.test(text)) return line;
    if (isBlank(text) || CLOCK_PREFIX.test(text)) return skip(line + 1);
    if (!DRAWER.test(text)) return line;
    const end = drawerEnd(line);
    return end === -1 ? line : skip(end + 1);
  };
  return skip(afterDrawer);
};

/** The lines a capture into `location` searches for a list or table. */
const searchArea = (src: Source, location: Location): { start: number; end: number } => {
  if (location.exact !== null) {
    const line = lineAt(src, Math.min(location.exact, Math.max(src.text.length - 1, 0)));
    return {
      start: src.starts[line] ?? 0,
      end: offsetOfLine(src, nextHeadingLine(src, line)),
    };
  }
  return location.heading === null
    ? { start: 0, end: src.text.length }
    : {
        start: offsetOfLine(src, location.heading + 1),
        end: offsetOfLine(src, nextHeadingLine(src, location.heading)),
      };
};

const firstIn = <T extends OrgElement>(
  tree: OrgData,
  area: { start: number; end: number },
  isWanted: (element: OrgElement) => element is T,
): T | undefined =>
  flattenElements(tree)
    .filter(isWanted)
    .find(
      (element) =>
        area.start <= element.postAffiliated && element.postAffiliated < area.end,
    );

const removeIndentation = (text: string): string => {
  const lines = text.split("\n");
  const common = Math.min(
    ...lines.filter((line) => !isBlank(line)).map(indentation),
  );
  return lines
    .map((line) => (isBlank(line) ? line : line.slice(Number.isFinite(common) ? common : 0)))
    .join("\n");
};

/** An item template made insertable: unindented, with a bullet if it lacks one. */
const itemText = (content: string): string => {
  const plain = removeIndentation(content);
  return (
    ITEM.test(plain) ? plain : `- ${plain.split("\n").join("\n  ")}`
  ).trim();
};

const ORDERED_BULLET = /^(\d+)([.)])/;

/** Lines of `text` moved right by `delta` columns, or left as far as they are indented. */
const shiftLines = (text: string, delta: number): string =>
  text
    .split("\n")
    .map((line) =>
      isBlank(line)
        ? line
        : delta >= 0
          ? " ".repeat(delta) + line
          : line.slice(Math.min(-delta, line.length - line.replace(/^ +/, "").length)),
    )
    .join("\n");

/**
 * What `org-list-repair` does for a list that just got an item: every item
 * takes the bullet of the list it joined, numbered lists count again from 1,
 * and an item's body follows when its bullet changes width.
 */
const repairList = (
  text: string,
  at: number,
  model: string,
  keywords: TodoKeywords,
): string => {
  const { tree } = parse(text, keywords);
  const list = flattenElements(tree).find(
    (element): element is PlainList =>
      element.type === "plain-list" && element.begin <= at && at < element.end,
  );
  if (list === undefined) return text;
  const ordered = ORDERED_BULLET.exec(model);
  const items = list.children.filter((child) => child.type === "item");
  return items.reduceRight((built, item, index) => {
    if (item.type !== "item") return built;
    const bullet = ordered ? `${index + 1}${ordered[2]} ` : `${model.trim()} `;
    const whole = built.slice(item.begin, item.end);
    const lineEnd = (whole + "\n").indexOf("\n");
    const first = whole.slice(0, lineEnd);
    const indent = first.length - first.replace(/^[ \t]*/, "").length;
    const repaired =
      first.slice(0, indent) +
      bullet +
      first.slice(indent + item.bullet.length) +
      shiftLines(whole.slice(lineEnd), bullet.length - item.bullet.length);
    return built.slice(0, item.begin) + repaired + built.slice(item.end);
  }, text);
};

const placeItem = (
  location: Location,
  content: string,
  keywords: TodoKeywords,
  options: CaptureOptions,
): string => {
  const { src, tree } = parse(location.text, keywords);
  const area = searchArea(src, location);
  const item = itemText(content);
  const list = firstIn(
    tree,
    area,
    (element): element is PlainList => element.type === "plain-list",
  );
  if (list === undefined) {
    const startsWithHeading = location.heading === null && HEADLINE.test(src.lines[0] ?? "");
    const heading = startsWithHeading ? 0 : location.heading;
    const at = !options.prepend
      ? area.end
      : heading === null
        ? area.start
        : Math.max(offsetOfLine(src, endOfMetaData(src, heading, false)), area.start);
    return insertBlock(
      src.text,
      at,
      item,
      count(options, "Before"),
      count(options, "After"),
    );
  }
  const first = lineAt(src, list.postAffiliated);
  const at = options.prepend ? list.postAffiliated : (list.contentsEnd ?? list.end);
  const model = list.children[0]?.type === "item" ? list.children[0].bullet : "- ";
  const placed = insertBlock(
    src.text,
    at,
    shiftLines(item, indentation(src.lines[first])),
    options.prepend ? null : Math.min(1, count(options, "Before")),
    options.prepend ? Math.min(1, count(options, "After")) : null,
  );
  return repairList(placed, list.postAffiliated, model, keywords);
};

const NOT_A_TABLE_LINE = /^[ \t]*[^| \t]/;

const placeTableLine = (
  location: Location,
  content: string,
  keywords: TodoKeywords,
  options: CaptureOptions,
): string => {
  const row = NOT_A_TABLE_LINE.test(content.trim()) ? "| Bad template |" : content.trim();
  const { src, tree } = parse(location.text, keywords);
  const area = searchArea(src, location);
  const table = firstIn(
    tree,
    area,
    (element): element is Table => element.type === "table" && element.tableType === "org",
  );
  const lineBreak = area.end > 0 && src.text[area.end - 1] !== "\n" ? "\n" : "";
  const text = table
    ? src.text
    : `${src.text.slice(0, area.end)}${lineBreak}|   |\n|---|\n${src.text.slice(area.end)}`;
  const lines = createSource(text).lines;
  const first = table
    ? lineAt(src, table.postAffiliated)
    : createSource(text.slice(0, area.end) + lineBreak).lines.length;
  const afterLast = findIndexFrom(lines, first, lines.length, (line) => !TABLE.test(line));
  const end = afterLast === -1 ? lines.length : afterLast;
  const rule = findIndexFrom(lines, first, end, (line) => TABLE_RULE.test(line));
  const dataAfterRule =
    rule === -1 ? -1 : findIndexFrom(lines, rule + 1, end, (line) => !TABLE_RULE.test(line));
  const at = !options.prepend
    ? end
    : rule === -1
      ? first
      : dataAfterRule === -1
        ? end
        : dataAfterRule;
  const tableLines = [...lines.slice(first, at), row, ...lines.slice(at, end)];
  const rest = lines.slice(end);
  return [...lines.slice(0, first), ...alignLines(tableLines), ...rest]
    .join("\n")
    .concat(rest.length === 0 || text.endsWith("\n") ? "\n" : "");
};

const placePlain = (
  location: Location,
  content: string,
  keywords: TodoKeywords,
  options: CaptureOptions,
): string => {
  const { src } = parse(location.text, keywords);
  const at =
    location.exact !== null
      ? location.exact
      : location.heading === null
        ? options.prepend
          ? 0
          : src.text.length
        : offsetOfLine(
            src,
            options.prepend
              ? endOfMetaData(src, location.heading, true)
              : nextHeadingLine(src, location.heading),
          );
  return insertBlock(
    src.text,
    at,
    content,
    count(options, "Before"),
    count(options, "After"),
  );
};

/**
 * The target file's text with `content` captured into it. `content` is the
 * filled template, or what the user made of it, without a `%?` mark. Throws
 * a CaptureError when the target cannot be found or the content does not fit
 * the type.
 */
export const placeCapture = (
  existing: string,
  target: CaptureTarget,
  type: CaptureType,
  content: string,
  keywords: TodoKeywords,
  options: CaptureOptions = {},
): string => {
  const location = locate(existing, target, keywords, options.prepend ?? false);
  switch (type) {
    case "entry":
      return placeEntry(location, content, keywords, options);
    case "item":
    case "checkitem":
      return placeItem(location, content, keywords, options);
    case "table-line":
      return placeTableLine(location, content, keywords, options);
    case "plain":
      return placePlain(location, content, keywords, options);
  }
};
