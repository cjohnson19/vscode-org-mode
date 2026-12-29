import { TextChange, applyChanges, minimalChange } from "./edit";
import { Headline, OrgData } from "./element-types";
import {
  DEFAULT_TAGS_COLUMN,
  headlinesAt,
  propertyValue,
  rewriteHeading,
  setProperty,
} from "./entry";
import { FileSettings } from "./file-settings";
import { parseOrg } from "./parse";
import { HEADLINE, escapeRegExp } from "./patterns";
import { outlineTitle, subtreeAtLevel } from "./refile";
import { Source, createSource, lineAt } from "./source";
import { LocalDateTime, formatDate, formatTime } from "./timestamp";
import { TodoKeywords, todoKeywordsOf } from "./todo-keywords";

/** Org's default `org-archive-location`: a sibling file with `_archive` appended. */
export const DEFAULT_ARCHIVE_LOCATION = "%s_archive::";

/** `org-archive-file-header-format`. */
export const ARCHIVE_FILE_HEADER = "\nArchived entries from file %s\n\n";

/** The line Org puts first in an empty archive file whose name does not say it is Org. */
export const ORG_MODE_LINE = "#    -*- mode: org -*-\n\n";

export interface ArchiveLocation {
  /** The archive file as written, relative to the source file's directory; null for the source file itself. */
  file: string | null;
  /** The heading to archive under, with its stars; empty for the end of the file. */
  heading: string;
}

const formatWith = (format: string, value: string): string =>
  format.replace(/%[s%]/g, (escape) => (escape === "%s" ? value : "%"));

/** Splits a `file::heading` location, `%s` standing for the source file's name. */
export const parseArchiveLocation = (
  location: string,
  fileName: string,
): ArchiveLocation | null => {
  const separator = location.indexOf("::");
  if (separator === -1) return null;
  const file = location.slice(0, separator);
  return {
    file: file.trim() === "" ? null : formatWith(file, fileName),
    heading: formatWith(location.slice(separator + 2), fileName),
  };
};

const inheritedProperty = (
  src: Source,
  tree: OrgData,
  settings: FileSettings,
  headline: Headline,
  key: string,
): string | null =>
  [...headlinesAt(src, tree, headline.begin).reverse(), tree]
    .map((owner) => propertyValue(owner, key))
    .find((value) => value !== null) ??
  settings.properties[key] ??
  null;

/**
 * The location that applies to an entry: its ARCHIVE property or the nearest
 * ancestor's, then the file's property drawer, `#+PROPERTY:` and `#+ARCHIVE:`
 * lines, then `fallback`.
 */
export const archiveLocationFor = (
  src: Source,
  tree: OrgData,
  settings: FileSettings,
  headline: Headline,
  fallback = DEFAULT_ARCHIVE_LOCATION,
): string =>
  inheritedProperty(src, tree, settings, headline, "ARCHIVE") ??
  settings.archive ??
  fallback;

/** What an entry loses by leaving its file, which Org records as ARCHIVE_ properties. */
export interface ArchiveContext {
  time: string;
  file: string;
  olpath: string;
  category: string;
  todo: string;
  itags: string[];
  ltags: string[];
}

export type ArchiveContextItem =
  | "time"
  | "file"
  | "olpath"
  | "category"
  | "todo"
  | "itags"
  | "ltags";

/** Org's default `org-archive-save-context-info`. */
export const DEFAULT_CONTEXT_INFO: ArchiveContextItem[] = [
  "time",
  "file",
  "olpath",
  "category",
  "todo",
  "itags",
];

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

const withoutExtension = (name: string): string =>
  name.lastIndexOf(".") > 0 ? name.slice(0, name.lastIndexOf(".")) : name;

const unique = (values: string[]): string[] =>
  values.filter((value, index) => values.indexOf(value) === index);

export const archiveContext = (
  src: Source,
  tree: OrgData,
  settings: FileSettings,
  headline: Headline,
  /** The source file's path as Org abbreviates it, with `~` for the home directory. */
  file: string,
  now: LocalDateTime,
): ArchiveContext => {
  const keywords = todoKeywordsOf(settings.todo);
  const ancestors = headlinesAt(src, tree, headline.begin).slice(0, -1);
  const itags = unique([
    ...settings.filetags,
    ...ancestors.flatMap((ancestor) => ancestor.tags),
  ]);
  return {
    time: `${formatDate(now)} ${formatTime(now)}`,
    file,
    olpath: ancestors
      .map((ancestor) => outlineTitle(src.lines[lineAt(src, ancestor.begin)], keywords))
      .join("/"),
    category:
      inheritedProperty(src, tree, settings, headline, "CATEGORY") ??
      settings.category ??
      withoutExtension(baseName(file)),
    todo: headline.todoKeyword ?? "",
    itags,
    ltags: headline.tags.filter((tag) => !itags.includes(tag)),
  };
};

export interface ArchiveOptions {
  tagsColumn?: number;
  contextInfo?: ArchiveContextItem[];
}

const contextValue = (context: ArchiveContext, item: ArchiveContextItem): string => {
  const value = context[item];
  return typeof value === "string" ? value : value.join(" ");
};

const firstHeadline = (text: string, keywords: TodoKeywords): Headline | undefined =>
  parseOrg(text, { todoKeywords: keywords }).children.find(
    (child): child is Headline => child.type === "headline",
  );

const editFirstHeadline = (
  text: string,
  keywords: TodoKeywords,
  edit: (src: Source, headline: Headline) => TextChange[],
): string => {
  const headline = firstHeadline(text, keywords);
  return headline ? applyChanges(text, edit(createSource(text), headline)) : text;
};

/**
 * A subtree as it lands in the archive: at `level`, with the tags it used to
 * inherit when it stays in its file, and the ARCHIVE_ properties added.
 */
export const archivedEntry = (
  subtree: string,
  level: number,
  context: ArchiveContext,
  keywords: TodoKeywords,
  sameFile: boolean,
  options: ArchiveOptions = {},
): string => {
  const tagsColumn = options.tagsColumn ?? DEFAULT_TAGS_COLUMN;
  const atLevel = subtreeAtLevel(subtree, level, tagsColumn);
  const tagged =
    sameFile && context.itags.length > 0
      ? editFirstHeadline(atLevel, keywords, (src, headline) =>
          rewriteHeading(
            src,
            headline,
            keywords,
            { tags: [...context.itags, ...context.ltags] },
            tagsColumn,
          ),
        )
      : atLevel;
  return (options.contextInfo ?? DEFAULT_CONTEXT_INFO)
    .filter((item) => contextValue(context, item).trim() !== "")
    .reduce(
      (text, item) =>
        editFirstHeadline(text, keywords, (src, headline) =>
          setProperty(
            src,
            headline,
            `ARCHIVE_${item.toUpperCase()}`,
            contextValue(context, item),
          ),
        ),
      tagged,
    );
};

export interface ArchiveFile {
  /** What the archive file holds now; empty for a file that does not exist yet. */
  text: string;
  /** The file does not exist yet, so it gets Org's header. */
  isNew: boolean;
  /** The file's name does not end in `.org`, so an empty one gets a mode line. */
  needsModeLine: boolean;
  /** The source file's full path, for the header. */
  sourcePath: string;
}

const headingLevel = (heading: string): number => /^\*+/.exec(heading)?.[0].length ?? 0;

/** The level an entry gets under archive heading `heading`. */
export const archiveLevel = (heading: string): number => headingLevel(heading) + 1;

/**
 * The change that adds `entry` to an archive: at the end of the file, or as
 * the last child of the location's heading, which is created when missing.
 * Org leaves exactly one blank line before an entry it files under a heading.
 */
export const archiveInsertion = (
  archive: ArchiveFile,
  heading: string,
  entry: string,
  keywords: TodoKeywords,
): TextChange => {
  const { text } = archive;
  const preamble =
    (archive.needsModeLine && text === "" ? ORG_MODE_LINE : "") +
    (archive.isNew ? formatWith(ARCHIVE_FILE_HEADER, archive.sourcePath) : "");
  const atEnd = (addition: string): TextChange => ({
    start: text.length,
    end: text.length,
    text: preamble + addition,
  });
  if (headingLevel(heading) === 0) return atEnd(`\n${entry}`);
  const existing = new RegExp(
    `^${escapeRegExp(heading)}(?:[ \\t]+:[\\p{L}\\p{M}\\p{Nd}\\p{Nl}_@#%:]+:)?[ \\t]*$`,
    "mu",
  ).exec(text);
  if (existing === null) {
    const base = text + preamble;
    const lineBreak = base === "" || base.endsWith("\n") ? "" : "\n";
    return atEnd(`${lineBreak}\n${heading}\n\n${entry}`);
  }
  const src = createSource(text);
  const parent = headlinesAt(
    src,
    parseOrg(text, { todoKeywords: keywords }),
    existing.index,
  ).slice(-1)[0];
  const subtreeEnd = parent ? parent.end : existing.index + existing[0].length;
  const lastText = text.slice(0, subtreeEnd).replace(/[ \t\r\n]+$/, "").length;
  const nextText = lastText + (/^[ \t\r\n]*/.exec(text.slice(lastText))?.[0].length ?? 0);
  return { start: lastText, end: nextText, text: `\n\n${entry}` };
};

export interface SameFileArchive {
  changes: TextChange[];
  cursor: number;
}

/**
 * Archiving inside the source file. Org files the copy first and cuts the
 * original afterwards, so a blank line the copy brought along can end up in
 * the cut; the changes here give the same text.
 */
export const archiveWithinFile = (
  src: Source,
  headline: Headline,
  insertion: TextChange,
  keywords: TodoKeywords,
): SameFileArchive => {
  const filed = applyChanges(src.text, [insertion]);
  const delta = insertion.text.length - (insertion.end - insertion.start);
  const begin = insertion.end <= headline.begin ? headline.begin + delta : headline.begin;
  const filedSrc = createSource(filed);
  const original = headlinesAt(
    filedSrc,
    parseOrg(filed, { todoKeywords: keywords }),
    begin,
  ).slice(-1)[0];
  const cut = { start: begin, end: original ? original.end : begin, text: "" };
  const result = applyChanges(filed, [cut]);
  const insertedEnd = insertion.start + insertion.text.length;
  const changes =
    cut.end <= insertion.start
      ? [cut, insertion]
      : cut.start >= insertedEnd
        ? [insertion, { start: cut.start - delta, end: cut.end - delta, text: "" }]
        : [minimalChange(0, src.text, result)];
  return { changes, cursor: cursorAfterCut(result, begin) };
};

/** Org moves off a blank line the cut leaves the cursor on, to the next heading. */
export const cursorAfterCut = (text: string, at: number): number => {
  const src = createSource(text);
  if (src.lines.length === 0) return 0;
  const line = lineAt(src, Math.min(at, Math.max(text.length - 1, 0)));
  if (at >= text.length || src.lines[line].trim() !== "") return Math.min(at, text.length);
  const next = src.lines.findIndex((candidate, index) => index > line && HEADLINE.test(candidate));
  return next === -1 ? text.length : src.starts[next];
};

export interface ArchiveRequest {
  src: Source;
  tree: OrgData;
  settings: FileSettings;
  cursor: number;
  /** The source file's path as Org abbreviates it. */
  file: string;
  now: LocalDateTime;
  location: ArchiveLocation;
  /** The archive file; null when the location is the source file itself. */
  archive: ArchiveFile | null;
  options?: ArchiveOptions;
}

export interface ArchiveResult {
  /** Changes to the source file. */
  source: TextChange[];
  /** Where the cursor goes in the source file afterwards. */
  cursor: number;
  /** The change to the archive file; null when the source file is the archive. */
  archive: TextChange | null;
}

/** `org-archive-subtree` for the entry at the cursor; null before the first heading. */
export const archiveSubtree = (request: ArchiveRequest): ArchiveResult | null => {
  const { src, tree, settings, location } = request;
  const headline = headlinesAt(src, tree, request.cursor).slice(-1)[0];
  if (headline === undefined) return null;
  const keywords = todoKeywordsOf(settings.todo);
  const sameFile = request.archive === null;
  const entry = archivedEntry(
    src.text.slice(headline.begin, headline.end),
    archiveLevel(location.heading),
    archiveContext(src, tree, settings, headline, request.file, request.now),
    keywords,
    sameFile,
    request.options,
  );
  if (request.archive === null) {
    const insertion = archiveInsertion(
      { text: src.text, isNew: false, needsModeLine: false, sourcePath: request.file },
      location.heading,
      entry,
      keywords,
    );
    const { changes, cursor } = archiveWithinFile(src, headline, insertion, keywords);
    return { source: changes, cursor, archive: null };
  }
  const cut = { start: headline.begin, end: headline.end, text: "" };
  return {
    source: [cut],
    cursor: cursorAfterCut(applyChanges(src.text, [cut]), headline.begin),
    archive: archiveInsertion(request.archive, location.heading, entry, keywords),
  };
};
