import { ElementType, Headline, OrgElement } from "../element-types";
import { planningOf, propertyValue } from "../entry";
import { matchAll } from "../iterate";
import { Source, lineAt } from "../source";
import { stampDay } from "./calendar";
import { AgendaFile, Entry, EntryTag } from "./types";

const ARCHIVE_TAG = "ARCHIVE";

/** A plain active timestamp that can put its entry on a day. */
export interface DatedStamp {
  entry: Entry;
  pos: number;
  /** The stamp with its brackets. */
  raw: string;
  day: number;
  /** Org only repeats a stamp whose repeater is the last thing in it. */
  repeats: boolean;
}

/** An active `<a>--<b>` range. */
export interface DatedBlock {
  entry: Entry;
  /** Offset just after the range, where Org leaves its marker. */
  pos: number;
  /** The two stamps without their brackets. */
  first: string;
  last: string;
  firstDay: number;
  lastDay: number;
}

/** A SCHEDULED or DEADLINE stamp from a planning line. */
export interface Planned {
  entry: Entry;
  pos: number;
  /** The stamp without its brackets. */
  stamp: string;
  day: number;
}

export interface FileIndex {
  entries: Entry[];
  stamps: DatedStamp[];
  blocks: DatedBlock[];
  deadlines: Planned[];
  scheduled: Planned[];
}

interface Inherited {
  tags: string[];
  category: string;
  skipped: boolean;
}

/** `org-get-tags`: file tags, then parents' tags, then the heading's own; a repeated tag counts where it is most local. */
const entryTags = (inherited: string[], local: string[]): EntryTag[] => {
  const all = [
    ...inherited.map((name) => ({ name, inherited: true })),
    ...local.map((name) => ({ name, inherited: false })),
  ];
  return all.filter(
    (tag, index) =>
      !all.slice(index + 1).some((later) => later.name === tag.name),
  );
};

const headlines = (element: OrgElement): Headline[] =>
  element.children.filter(
    (child): child is Headline => child.type === "headline",
  );

const collectEntries = (
  src: Source,
  parent: OrgElement,
  inherited: Inherited,
): Omit<Entry, "index">[] =>
  headlines(parent).flatMap((headline) => {
    const line = lineAt(src, headline.begin);
    const category = propertyValue(headline, "CATEGORY") ?? inherited.category;
    const skipped = inherited.skipped || headline.archived || headline.commented;
    const entry = {
      headline,
      line,
      head: src.lines[line].replace(/^\*+[ \t]+/, ""),
      category,
      tags: entryTags(inherited.tags, headline.tags),
      skipped,
    };
    return [
      entry,
      ...collectEntries(src, headline, {
        tags: [...inherited.tags, ...headline.tags],
        category,
        skipped,
      }),
    ];
  });

/** For each line, the type of the innermost element that covers it. */
const lineTypes = (src: Source, root: OrgElement): ElementType[] => {
  const types: ElementType[] = src.lines.map(() => root.type);
  const mark = (element: OrgElement): void => {
    if (element.end > element.begin) {
      types.fill(
        element.type,
        lineAt(src, element.begin),
        lineAt(src, element.end - 1) + 1,
      );
    }
    element.children.forEach(mark);
  };
  root.children.forEach(mark);
  return types;
};

/** Elements whose text Org reads timestamps in, by the type of their lines. */
const STAMP_BEARING: ReadonlySet<ElementType> = new Set<ElementType>([
  "headline",
  "paragraph",
  "table-row",
  "table",
  "verse-block",
  "node-property",
  "item",
]);

const ACTIVE_STAMP = /<(\d{4}-\d{2}-\d{2} ?[^\]\r\n>]*?)>/g;
const STAMP_SOURCE = String.raw`[<[]\d{4}-\d{2}-\d{2} ?[^\]\r\n>]*?[\]>]`;
const ACTIVE_RANGE =
  /<(\d{4}-\d{2}-\d{2} ?[^\]\r\n>]*?)>--?-?<(\d{4}-\d{2}-\d{2} ?[^\]\r\n>]*?)>/g;
const ANY_RANGE = new RegExp(`${STAMP_SOURCE}--?-?${STAMP_SOURCE}`, "g");
const REPEATING = /^<\d+-\d+-\d+[^>\n]+?\+\d+[hdwmy]>$/;
const PLANNING_LINE = /^[ \t]*(?:CLOSED|DEADLINE|SCHEDULED):/;
const COMMENT_LINE = /^\s*#(?: |$)/;
/** `#+NAME:` and the like above an element, which belong to it but hold no objects. */
const KEYWORD_LINE = /^[ \t]*#\+\S+:/;
const VERBATIM = /(?:^|[\s\-({'"])([=~])\S(?:.*?\S)?\1(?=$|[\s\-.,;:!?'")}[\\])/g;

const within = (spans: RegExpExecArray[], column: number): boolean =>
  spans.some(
    (span) => span.index <= column && column < span.index + span[0].length,
  );

const stampsOfLine = (
  src: Source,
  line: number,
  entry: Entry,
): DatedStamp[] => {
  const text = src.lines[line];
  const ranges = matchAll(ANY_RANGE, text);
  const verbatim = matchAll(VERBATIM, text);
  return matchAll(ACTIVE_STAMP, text).flatMap((match) => {
    const day = stampDay(match[1]);
    return day === null ||
      within(ranges, match.index) ||
      within(verbatim, match.index)
      ? []
      : [
          {
            entry,
            pos: src.starts[line] + match.index,
            raw: match[0],
            day,
            repeats: REPEATING.test(match[0]),
          },
        ];
  });
};

const blocksOfLine = (
  src: Source,
  line: number,
  entry: Entry,
): DatedBlock[] =>
  matchAll(ACTIVE_RANGE, src.lines[line]).flatMap((match) => {
    const firstDay = stampDay(match[1]);
    const lastDay = stampDay(match[2]);
    return firstDay === null || lastDay === null
      ? []
      : [
          {
            entry,
            pos: src.starts[line] + match.index + match[0].length,
            first: match[1],
            last: match[2],
            firstDay,
            lastDay,
          },
        ];
  });

const planned = (
  src: Source,
  entry: Entry,
  keyword: "SCHEDULED" | "DEADLINE",
): Planned[] => {
  const planning = planningOf(entry.headline);
  const raw =
    keyword === "SCHEDULED" ? planning?.scheduled : planning?.deadline;
  if (!planning || !raw || !raw.startsWith("<") || raw.startsWith("<%%")) {
    return [];
  }
  const stamp = raw.slice(1, raw.indexOf(">"));
  const day = stampDay(stamp);
  const line = lineAt(src, planning.begin);
  const at = new RegExp(`\\b${keyword}: *<`).exec(src.lines[line]);
  return day === null || at === null
    ? []
    : [{ entry, pos: src.starts[line] + at.index + at[0].length - 1, stamp, day }];
};

const fileCategory = (file: AgendaFile): string =>
  propertyValue(file.tree, "CATEGORY") ??
  (file.settings.keywords.CATEGORY ?? []).slice(-1)[0] ??
  file.name;

const buildIndex = (file: AgendaFile): FileIndex => {
  const { src, tree, settings } = file;
  const entries = collectEntries(src, tree, {
    tags: settings.filetags,
    category: fileCategory(file),
    skipped: settings.filetags.includes(ARCHIVE_TAG),
  }).map((entry, index) => ({ ...entry, index }));
  const types = lineTypes(src, tree);
  const shown = entries.filter((entry) => !entry.skipped);
  const bodies = entries.flatMap((entry, index) => {
    const end = entries[index + 1]?.line ?? src.lines.length;
    return entry.skipped
      ? []
      : Array.from({ length: end - entry.line }, (_, offset) => ({
          entry,
          line: entry.line + offset,
        }));
  });
  return {
    entries,
    stamps: bodies.flatMap(({ entry, line }) =>
      STAMP_BEARING.has(types[line]) &&
      !KEYWORD_LINE.test(src.lines[line]) &&
      !(line === entry.line + 1 && PLANNING_LINE.test(src.lines[line]))
        ? stampsOfLine(src, line, entry)
        : [],
    ),
    blocks: bodies.flatMap(({ entry, line }) =>
      types[line] === "src-block" || COMMENT_LINE.test(src.lines[line])
        ? []
        : blocksOfLine(src, line, entry),
    ),
    deadlines: shown.flatMap((entry) => planned(src, entry, "DEADLINE")),
    scheduled: shown.flatMap((entry) => planned(src, entry, "SCHEDULED")),
  };
};

const cache = new WeakMap<object, FileIndex>();

/** What a file can contribute to agendas, read once per parse. */
export const fileIndex = (file: AgendaFile): FileIndex => {
  const cached = cache.get(file.tree);
  if (cached) return cached;
  const index = buildIndex(file);
  cache.set(file.tree, index);
  return index;
};
