import { CommandContext, EditResult, TextChange } from "./edit";
import { OrgElement } from "./element-types";
import {
  elementPathAt,
  headingFields,
  headingLineOf,
  headlineAt,
  propertyValue,
  setProperty,
} from "./entry";
import { matchAll } from "./iterate";
import { BRACKET_LINK } from "./patterns";
import { linkDisplayFormat } from "./refile";
import { lineAt, lineEnd } from "./source";
import { todoKeywordsOf } from "./todo-keywords";

/** A link as `org-store-link` keeps it: the target and what to show for it. */
export interface StoredLink {
  link: string;
  description: string | null;
}

/** The file a link is stored from. */
export interface LinkSource {
  /** The path as links name it, with the home directory as `~`. */
  path: string;
  isOrg: boolean;
}

/**
 * When to link to an entry by its ID property: never, when it has one, or
 * always, giving it `newId` when it has none.
 */
export type UseId = "never" | "useExisting" | "create";

const STATISTICS_COOKIE = /\[\d*(?:%|\/\d*)\]/g;

const withoutSearchSyntax = (text: string): string => {
  if (text.length > 1 && text.startsWith("(") && text.endsWith(")")) {
    return withoutSearchSyntax(text.slice(1, -1).trim());
  }
  const marks = /^[#*]+[ \t]*/.exec(text);
  return marks ? withoutSearchSyntax(text.slice(marks[0].length)) : text;
};

/**
 * `org-link--normalize-string`: statistics cookies go and spaces are packed.
 * Context text (a line or a region) also loses the marks that would make it
 * read as a heading, custom id or regexp search.
 */
export const normalizeSearch = (text: string, isContext = false): string => {
  const packed = text
    .replace(STATISTICS_COOKIE, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  return isContext ? withoutSearchSyntax(packed) : packed;
};

/** `org-link-escape`: brackets and backslashes before them, or at the end, get a backslash. */
export const escapeLink = (link: string): string =>
  link.replace(
    /(\\*)(\[|\]|$)/g,
    (_, slashes: string, bracket: string) =>
      slashes + slashes + (bracket ? `\\${bracket}` : ""),
  );

export const unescapeLink = (link: string): string =>
  link.replace(/(\\+)(?=\[|\]|$)/g, (slashes) =>
    "\\".repeat(Math.floor(slashes.length / 2)),
  );

const ZERO_WIDTH_SPACE = "\u200b";

/** `org-link-make-string`: a bracket link, safe to read back. */
export const makeLink = (link: string, description?: string | null): string => {
  const shown = (description ?? "")
    .trim()
    .replace(/\]$/, `]${ZERO_WIDTH_SPACE}`)
    .replace(/\]\]/g, `]${ZERO_WIDTH_SPACE}]`);
  if (link.trim() === "") return shown;
  return `[[${escapeLink(link)}]${shown === "" ? "" : `[${shown}]`}]`;
};

interface PreciseTarget {
  search: string;
  description: string | null;
  position: number;
}

const NAME = /^[ \t]*#\+NAME:[ \t]*(.*?)[ \t]*$/i;

/** The `#+NAME:` of an element, as org-element reads it at the cursor. */
const nameOf = (
  { src }: CommandContext,
  element: OrgElement | undefined,
): string | null => {
  if (element === undefined || element.begin === element.postAffiliated) return null;
  const names = src.lines
    .slice(lineAt(src, element.begin), lineAt(src, element.postAffiliated))
    .map((line) => NAME.exec(line)?.[1])
    .filter((name): name is string => Boolean(name));
  return names[names.length - 1] ?? null;
};

const currentLine = ({ src, cursor }: CommandContext): string =>
  src.lines[lineAt(src, Math.min(cursor, Math.max(src.text.length - 1, 0)))] ?? "";

const headingTitle = (ctx: CommandContext, line: number): string =>
  headingFields(ctx.src.lines[line], todoKeywordsOf(ctx.settings.todo)).title;

/** `org-link-precise-link-target`: what, inside the file, a link should find. */
const preciseTarget = (ctx: CommandContext, isOrg: boolean): PreciseTarget | null => {
  const { src, tree, cursor, selection } = ctx;
  const contextTarget = (text: string, position: number): PreciseTarget => ({
    search: normalizeSearch(text, true),
    description: null,
    position,
  });
  const found = ((): PreciseTarget | null => {
    if (selection.start !== selection.end) {
      return contextTarget(
        src.text.slice(selection.start, selection.end),
        selection.start,
      );
    }
    const lineStart = src.starts[lineAt(src, cursor)] ?? 0;
    if (!isOrg) return contextTarget(currentLine(ctx), lineStart);
    const element = elementPathAt(src, tree, cursor).slice(-1)[0];
    const name = nameOf(ctx, element);
    if (name !== null) {
      return { search: name, description: name, position: element.begin };
    }
    const headline = headlineAt(src, tree, cursor);
    if (headline === null) return contextTarget(currentLine(ctx), lineStart);
    const title = normalizeSearch(headingTitle(ctx, headingLineOf(src, headline)));
    const customId = propertyValue(headline, "CUSTOM_ID");
    return {
      search: customId ? `#${customId}` : `*${title}`,
      description: title,
      position: headline.begin,
    };
  })();
  return found && found.search.trim() !== "" ? found : null;
};

const fileLink = (ctx: CommandContext, source: LinkSource): StoredLink => {
  const target = preciseTarget(ctx, source.isOrg);
  return target
    ? {
        link: `file:${source.path}::${target.search}`,
        description: target.description,
      }
    : { link: `file:${source.path}`, description: null };
};

const TARGET = /[^<]<<([^<>]+)>>[^>]/g;

const targetAt = ({ src, cursor }: CommandContext): string | null =>
  matchAll(TARGET, src.text).find(
    (match) => match.index <= cursor && cursor <= match.index + match[0].length,
  )?.[1] ?? null;

const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** `org-id-store-link`: the entry by its ID, with what it is called. */
const idLink = (ctx: CommandContext, source: LinkSource, id: string): StoredLink => {
  const { src, tree, cursor } = ctx;
  const headline = headlineAt(src, tree, cursor);
  const line = headline === null ? null : src.lines[headingLineOf(src, headline)];
  const fields =
    line === null ? null : headingFields(line, todoKeywordsOf(ctx.settings.todo));
  const description =
    fields === null
      ? (ctx.settings.keywords.TITLE?.[0] ?? fileName(source.path))
      : (fields.commented ? `COMMENT ${fields.title}` : fields.title) || line;
  const target = preciseTarget(ctx, true);
  return target && target.position > (headline?.begin ?? 0)
    ? { link: `id:${id}::${target.search}`, description: target.description }
    : { link: `id:${id}`, description };
};

const displayed = ({ link, description }: StoredLink): StoredLink => ({
  link,
  description: description === null ? null : linkDisplayFormat(description),
});

export interface LinksToStore {
  /** Most recent first, as `org-stored-links` holds them. */
  links: StoredLink[];
  /** An ID given to the entry so that it can be linked to. */
  changes: TextChange[];
}

/**
 * `org-store-link`: a link to where the cursor is. In an Org file that is a
 * `<<target>>` under the cursor, the region, a named element, or the entry:
 * by ID when `useId` allows, else by custom id or heading text. When an
 * entry is stored by ID and has a custom id, a file link by custom id is
 * stored as well, as Org does when the command is called interactively.
 */
export const linksToStore = (
  ctx: CommandContext,
  source: LinkSource,
  useId: UseId = "never",
  newId?: string,
): LinksToStore => {
  if (!source.isOrg) return { links: [fileLink(ctx, source)], changes: [] };
  const { src, tree, cursor } = ctx;
  const target = targetAt(ctx);
  if (target !== null && useId === "never") {
    return {
      links: [{ link: `file:${source.path}::${target}`, description: null }],
      changes: [],
    };
  }
  const owner = headlineAt(src, tree, cursor) ?? tree;
  const existing = useId === "never" ? null : propertyValue(owner, "ID");
  const created = existing === null && useId === "create" ? (newId ?? null) : null;
  const id = existing ?? created;
  const byFile = displayed(fileLink(ctx, source));
  if (id === null) {
    return target === null
      ? { links: [byFile], changes: [] }
      : {
          links: [{ link: `file:${source.path}::${target}`, description: null }],
          changes: [],
        };
  }
  const byId = displayed(idLink(ctx, source, id));
  const hasCustomId =
    owner.type === "headline" && propertyValue(owner, "CUSTOM_ID") !== null;
  return {
    links: hasCustomId && byFile.link !== byId.link ? [byFile, byId] : [byId],
    changes: created === null ? [] : setProperty(src, owner, "ID", created),
  };
};

/** The bracket link `org-store-link` returns for the cursor position. */
export const linkToHere = (
  ctx: CommandContext,
  source: LinkSource,
  useId: UseId = "never",
): string => {
  const { links } = linksToStore(ctx, source, useId);
  const { link, description } = links[links.length - 1];
  return makeLink(link, description);
};

const expandHome = (path: string, home: string): string =>
  path === "~" || path.startsWith("~/") ? home + path.slice(1) : path;

const abbreviateHome = (path: string, home: string): string =>
  home !== "" && (path === home || path.startsWith(`${home}/`))
    ? `~${path.slice(home.length)}`
    : path;

/**
 * What `org-insert-link` makes of a link before inserting it into the file
 * at `currentPath`: a link into that same file keeps only its search part,
 * a file below the current directory is named relative to it, and any other
 * file by its path from the home directory.
 */
export const linkForInsertion = (
  link: string,
  currentPath: string | null,
  home: string,
): string => {
  const file = /^(file|docview):([\s\S]*?)(?:::([\s\S]*))?$/.exec(link);
  if (file === null) return link;
  const [, type, path, search] = file;
  const absolute = expandHome(path, home);
  if (type === "file" && search !== undefined && absolute === currentPath) return search;
  if (!absolute.startsWith("/")) return link;
  const directory =
    currentPath === null ? null : currentPath.slice(0, currentPath.lastIndexOf("/") + 1);
  const shown =
    directory !== null && absolute.startsWith(directory)
      ? absolute.slice(directory.length)
      : abbreviateHome(absolute, home);
  return `${type}:${shown}${search === undefined ? "" : `::${search}`}`;
};

/** A link in the text, as `org-insert-link` finds one to edit. */
export interface LinkAtCursor {
  start: number;
  end: number;
  /** The target, unescaped. */
  link: string;
  description: string | null;
}

const ANGLE_LINK = /<([A-Za-z][-A-Za-z0-9+.]*:[^>\n]+)>/g;
const PLAIN_LINK = /\b(?:https?|ftp|file|mailto|id|doi|news|shell|elisp):[^\s<>[\]()]*[^\s<>[\]().,;:!?'"]/g;

export const linkAt = ({ src, cursor }: CommandContext): LinkAtCursor | null => {
  const line = lineAt(src, Math.min(cursor, Math.max(src.text.length - 1, 0)));
  const start = src.starts[line] ?? 0;
  const text = src.text.slice(start, lineEnd(src, line));
  const around = (pattern: RegExp): RegExpExecArray | undefined =>
    matchAll(new RegExp(pattern.source, "g"), text).find(
      (match) =>
        start + match.index <= cursor &&
        cursor <= start + match.index + match[0].length,
    );
  const range = (match: RegExpExecArray) => ({
    start: start + match.index,
    end: start + match.index + match[0].length,
  });
  const bracket = around(BRACKET_LINK);
  if (bracket) {
    return {
      ...range(bracket),
      link: unescapeLink(bracket[1]),
      description: bracket[2] ?? null,
    };
  }
  const angle = around(ANGLE_LINK);
  if (angle) return { ...range(angle), link: angle[1], description: null };
  const plain = around(PLAIN_LINK);
  return plain ? { ...range(plain), link: plain[0], description: null } : null;
};

/** The description `org-insert-link` offers: the edited link's, or the region. */
export const defaultDescription = (ctx: CommandContext): string | null => {
  const existing = linkAt(ctx);
  if (existing) return existing.description;
  const { start, end } = ctx.selection;
  return start === end ? null : ctx.src.text.slice(start, end);
};

/**
 * Inserts a bracket link at the cursor, in place of the link under it, or of
 * the selection.
 */
export const insertLink = (
  ctx: CommandContext,
  link: string,
  description?: string | null,
): EditResult => {
  const replaced = linkAt(ctx) ?? ctx.selection;
  const text = makeLink(link, description);
  return {
    changes: [{ start: replaced.start, end: replaced.end, text }],
    cursor: replaced.start + text.length,
  };
};

/** A bracket link and the part of it a descriptive display leaves visible. */
export interface LinkParts {
  start: number;
  end: number;
  /** The description, or the target of a link that has none. */
  shownStart: number;
  shownEnd: number;
}

export const bracketLinks = (text: string): LinkParts[] =>
  matchAll(BRACKET_LINK, text).map((match) => {
    const start = match.index;
    const end = start + match[0].length;
    const shownStart =
      match[2] === undefined ? start + 2 : start + 2 + match[1].length + 2;
    return { start, end, shownStart, shownEnd: end - 2 };
  });
