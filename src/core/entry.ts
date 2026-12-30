import { TextChange, minimalChange } from "./edit";
import {
  Headline,
  NodeProperty,
  OrgData,
  OrgElement,
  Planning,
  PropertyDrawer,
} from "./element-types";
import { HeadingLine, parseHeadingLine } from "./heading-line";
import { findIndexFrom } from "./iterate";
import { COMMENT, escapeRegExp } from "./patterns";
import { Source, indentation, lineAt, lineEnd } from "./source";
import { TodoKeywords } from "./todo-keywords";
import { elementsAt } from "./traverse";

/** The elements around `offset`, outermost first; the end of the text counts as its last character. */
export const elementPathAt = (
  src: Source,
  tree: OrgData,
  offset: number,
): OrgElement[] =>
  elementsAt(tree, Math.max(Math.min(offset, src.text.length - 1), 0));

/** The headlines whose subtrees hold `offset`, outermost first. */
export const headlinesAt = (
  src: Source,
  tree: OrgData,
  offset: number,
): Headline[] =>
  elementPathAt(src, tree, offset).filter(
    (element): element is Headline => element.type === "headline",
  );

/** The headline of the entry `offset` is in; null before the first one. */
export const headlineAt = (
  src: Source,
  tree: OrgData,
  offset: number,
): Headline | null => headlinesAt(src, tree, offset).slice(-1)[0] ?? null;

export const headingLineOf = (src: Source, headline: Headline): number =>
  lineAt(src, headline.begin);

export type HeadingFields = Pick<
  HeadingLine,
  "level" | "todoKeyword" | "priority" | "commented" | "tags"
> & { title: string };

export const headingFields = (
  line: string,
  keywords: TodoKeywords,
): HeadingFields => {
  const { level, todoKeyword, priority, commented, tags, rawValue } =
    parseHeadingLine(line, keywords);
  return { level, todoKeyword, priority, commented, tags, title: rawValue };
};

/** Org's default `org-tags-column`: tags end at column 77. */
export const DEFAULT_TAGS_COLUMN = -77;

/**
 * Writes a heading line from its parts, with tags placed as `org-align-tags`
 * places them: at `tagsColumn`, or flush right to its absolute value when it
 * is negative, and always at least one space after the title.
 */
export const formatHeadingLine = (
  fields: HeadingFields,
  tagsColumn = DEFAULT_TAGS_COLUMN,
): string => {
  const head = [
    "*".repeat(fields.level),
    ...(fields.todoKeyword ? [fields.todoKeyword] : []),
    ...(fields.priority ? [`[#${fields.priority}]`] : []),
    ...(fields.commented ? ["COMMENT"] : []),
    ...(fields.title ? [fields.title] : []),
  ].join(" ");
  if (fields.tags.length === 0) {
    // With nothing after the stars or the keyword, Org leaves a space there;
    // without it bare stars would stop being a heading.
    const bare = !fields.title && !fields.priority && !fields.commented;
    return bare ? `${head} ` : head;
  }
  const tags = `:${fields.tags.join(":")}:`;
  const column = tagsColumn >= 0 ? tagsColumn : -tagsColumn - tags.length;
  return head + " ".repeat(Math.max(column - head.length, 1)) + tags;
};

/** How much of a heading line comes before its title. */
const titleStart = (line: string, fields: HeadingFields): number =>
  new RegExp(
    String.raw`^\*+[ \t]*` +
      (fields.todoKeyword ? `${escapeRegExp(fields.todoKeyword)}[ \\t]*` : "") +
      (fields.priority ? String.raw`\[#.\][ \t]*` : "") +
      (fields.commented ? String.raw`COMMENT[ \t]*` : ""),
  ).exec(line)?.[0].length ?? 0;

const isNoChange = ({ start, end, text }: TextChange): boolean =>
  start === end && text === "";

/**
 * Rewrites a heading's line with `patch` applied to its parts. A title the
 * patch leaves alone is not part of the changes, so a cursor in it stays put.
 */
export const rewriteHeading = (
  src: Source,
  headline: Headline,
  keywords: TodoKeywords,
  patch: Partial<HeadingFields>,
  tagsColumn = DEFAULT_TAGS_COLUMN,
): TextChange[] => {
  const line = headingLineOf(src, headline);
  const start = src.starts[line];
  const before = src.lines[line];
  const fields = headingFields(before, keywords);
  const patched = { ...fields, ...patch };
  const after = formatHeadingLine(patched, tagsColumn);
  if (fields.title === "" || patched.title !== fields.title) {
    return [minimalChange(start, before, after)].filter(
      (change) => !isNoChange(change),
    );
  }
  const title = titleStart(before, fields);
  const newTitle = titleStart(after, patched);
  const titleEnd = title + fields.title.length;
  return [
    minimalChange(start, before.slice(0, title), after.slice(0, newTitle)),
    minimalChange(
      start + titleEnd,
      before.slice(titleEnd),
      after.slice(newTitle + fields.title.length),
    ),
  ].filter((change) => !isNoChange(change));
};

export type PlanningKind = "CLOSED" | "DEADLINE" | "SCHEDULED";

export const planningOf = (headline: Headline): Planning | null => {
  const first = headline.children[0]?.type === "section"
    ? headline.children[0].children[0]
    : undefined;
  return first?.type === "planning" ? first : null;
};

const planningEntry = (kind: PlanningKind): RegExp =>
  kind === "CLOSED" ? /\bCLOSED: *\[[^\]]+\]/ : new RegExp(`\\b${kind}: *<[^>]+>`);

const ANY_PLANNING_ENTRY = /\b(?:SCHEDULED:|DEADLINE:|CLOSED:) *[[<][^\]>]+[\]>]/;

/** A planning line's text without its `kind` entry, as `org-add-planning-info` cuts it. */
const withoutPlanningEntry = (body: string, kind: PlanningKind): string => {
  const entry = planningEntry(kind).exec(body);
  if (entry === null) return body;
  const after = body.slice(entry.index + entry[0].length);
  const next = ANY_PLANNING_ENTRY.exec(after);
  return body.slice(0, entry.index) + (next ? after.slice(next.index) : "");
};

/**
 * Sets a heading's SCHEDULED, DEADLINE or CLOSED stamp, or removes it when
 * `stamp` is null. A new entry goes first on the planning line, and a planning
 * line left with nothing on it goes away.
 */
export const setPlanning = (
  src: Source,
  headline: Headline,
  kind: PlanningKind,
  stamp: string | null,
): TextChange[] => {
  const planning = planningOf(headline);
  const entry = stamp === null ? "" : `${kind}: ${stamp}`;
  if (planning === null) {
    const at = lineEnd(src, headingLineOf(src, headline));
    return stamp === null ? [] : [{ start: at, end: at, text: `\n${entry}` }];
  }
  const line = lineAt(src, planning.begin);
  const text = src.lines[line];
  const indent = /^[ \t]*/.exec(text)?.[0] ?? "";
  const rest = withoutPlanningEntry(text.slice(indent.length), kind);
  const body = (entry && rest.trim() ? `${entry} ${rest}` : entry + rest).replace(
    /[ \t]+$/,
    "",
  );
  return body === ""
    ? [{ start: src.starts[line] - 1, end: lineEnd(src, line), text: "" }]
    : [{ start: src.starts[line], end: lineEnd(src, line), text: indent + body }];
};

/** The property drawer of an entry, or of the file when `owner` is the tree. */
export const propertyDrawerOf = (
  owner: Headline | OrgData,
): PropertyDrawer | null => {
  const section = owner.children[0]?.type === "section" ? owner.children[0] : null;
  const drawer = section?.children.find(
    (element) => element.type !== "planning" && element.type !== "comment",
  );
  return drawer?.type === "property-drawer" ? drawer : null;
};

export const propertiesOf = (owner: Headline | OrgData): NodeProperty[] =>
  (propertyDrawerOf(owner)?.children ?? []).filter(
    (element): element is NodeProperty => element.type === "node-property",
  );

const sameKey = (a: string, b: string): boolean =>
  a.toUpperCase() === b.toUpperCase();

/** An entry's own value for `key`, with no inheritance; keys ignore case. */
export const propertyValue = (
  owner: Headline | OrgData,
  key: string,
): string | null =>
  propertiesOf(owner).find((property) => sameKey(property.key, key))?.value ??
  null;

/** `org-property-format`, trimmed as Org trims a property with no value. */
export const formatProperty = (key: string, value: string): string => {
  const name = `:${key}:`;
  return `${name}${" ".repeat(Math.max(10 - name.length, 0))} ${value}`.trim();
};

/** Where a new property drawer goes: after the heading and its planning line. */
const drawerInsertion = (src: Source, owner: Headline | OrgData): number => {
  if (owner.type === "org-data") {
    const afterComments = findIndexFrom(
      src.lines,
      0,
      src.lines.length,
      (line) => !COMMENT.test(line),
    );
    return afterComments === -1 ? src.lines.length : afterComments;
  }
  const planning = planningOf(owner);
  return (planning ? lineAt(src, planning.begin) : headingLineOf(src, owner)) + 1;
};

const indentOf = (line: string): string => /^[ \t]*/.exec(line)?.[0] ?? "";

/** Sets `key` in the property drawer of `owner`, creating the drawer when needed. */
export const setProperty = (
  src: Source,
  owner: Headline | OrgData,
  key: string,
  value: string,
): TextChange[] => {
  const drawer = propertyDrawerOf(owner);
  const text = formatProperty(key, value);
  if (drawer === null) {
    const line = drawerInsertion(src, owner);
    const planning = owner.type === "headline" ? planningOf(owner) : null;
    const indent = planning
      ? " ".repeat(indentation(src.lines[lineAt(src, planning.begin)]))
      : "";
    const block = [":PROPERTIES:", text, ":END:"].map((part) => indent + part).join("\n");
    if (line === 0) return [{ start: 0, end: 0, text: `${block}\n` }];
    // Org adds the drawer to the end of the line before, so a cursor at the
    // start of the next line stays with that line.
    const at = lineEnd(src, line - 1);
    const closing = at === src.text.length ? "\n" : "";
    return [{ start: at, end: at, text: `\n${block}${closing}` }];
  }
  const existing = propertiesOf(owner).find((property) =>
    sameKey(property.key, key),
  );
  if (existing) {
    const line = lineAt(src, existing.begin);
    return [
      {
        start: src.starts[line],
        end: lineEnd(src, line),
        text: indentOf(src.lines[line]) + text,
      },
    ];
  }
  const endLine = findIndexFrom(
    src.lines,
    lineAt(src, drawer.begin) + 1,
    src.lines.length,
    (line) => /^[ \t]*:END:[ \t]*$/i.test(line),
  );
  const at = src.starts[endLine];
  return [{ start: at, end: at, text: `${indentOf(src.lines[endLine])}${text}\n` }];
};

/** Removes `key` from an entry; a drawer left empty goes with it. */
export const deleteProperty = (
  src: Source,
  owner: Headline | OrgData,
  key: string,
): TextChange[] => {
  const drawer = propertyDrawerOf(owner);
  const properties = propertiesOf(owner);
  const matching = properties.filter((property) => sameKey(property.key, key));
  if (drawer === null || matching.length === 0) return [];
  if (matching.length === properties.length) {
    const first = lineAt(src, drawer.begin);
    const endLine = findIndexFrom(src.lines, first + 1, src.lines.length, (line) =>
      /^[ \t]*:END:[ \t]*$/i.test(line),
    );
    return [{ start: src.starts[first], end: src.starts[endLine + 1], text: "" }];
  }
  return matching.map((property) => {
    const line = lineAt(src, property.begin);
    return { start: src.starts[line], end: src.starts[line + 1], text: "" };
  });
};
