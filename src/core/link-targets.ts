import { CommandContext } from "./edit";
import { OrgElement } from "./element-types";
import { documentObjects } from "./object-contents";
import { LINK_TYPES, flattenObjects, parseObjects } from "./objects";
import { OrgObject } from "./object-types";
import { TextRange } from "./refile";
import { flattenElements } from "./traverse";

/** A link in the text and what following it opens. */
export interface LinkTarget extends TextRange {
  /** The link without its brackets, escapes and abbreviations. */
  target: string;
}

type Parsed = Pick<CommandContext, "src" | "tree" | "settings">;

/** Text that holds no objects but where Org still follows what looks like a link. */
const RAW_TEXT = ["comment", "comment-block", "keyword", "node-property"];

const targetOf = (object: OrgObject): LinkTarget[] =>
  object.type === "link"
    ? [
        {
          start: object.begin,
          end: object.end - object.postBlank,
          target: object.rawLink.replace(/^file\+(?:sys|emacs):/, "file:"),
        },
      ]
    : [];

/**
 * Every link `org-open-at-point` would follow, in document order: bracket,
 * angle and plain links where the text has objects, and anything that looks
 * like one in comments, keywords and properties. Source and example blocks
 * have none.
 */
export const linkTargets = ({ src, tree, settings }: Parsed): LinkTarget[] => {
  const options = { linkAbbreviations: settings.links };
  const inRange = (start: number, end: number): OrgObject[] =>
    flattenObjects(
      parseObjects(src.text.slice(start, end), ["link"], { ...options, offset: start }),
    );
  const elements = flattenElements(tree);
  const raw = elements
    .filter(({ type }) => RAW_TEXT.includes(type))
    .map(({ begin, end }) => ({ start: begin, end }));
  const affiliated = elements
    .filter((element: OrgElement) => element.postAffiliated > element.begin)
    .map(({ begin, postAffiliated }) => ({ start: begin, end: postAffiliated }));
  const found = [
    ...documentObjects(src, tree, options),
    ...[...raw, ...affiliated].flatMap(({ start, end }) => inRange(start, end)),
  ];
  return found
    .flatMap(targetOf)
    .sort((a, b) => a.start - b.start)
    .filter((link, index, all) => index === 0 || link.start >= all[index - 1].end);
};

/** The link the cursor is on; right behind one also counts, as nothing else is meant there. */
export const linkTargetAt = (
  parsed: Parsed,
  cursor: number,
): LinkTarget | undefined => {
  const near = linkTargets(parsed).filter(
    ({ start, end }) => start <= cursor && cursor <= end,
  );
  return near[near.length - 1];
};

/** The link types that open something here; the rest need Emacs. */
const FOLLOWED = ["file", "file+emacs", "file+sys", "id", "http", "https", "ftp"];

/** The type of a link Org would hand to a part of Emacs, such as `elisp:` or `info:`. */
export const emacsLinkType = (
  target: string,
  externalSchemes: string[],
): string | undefined => {
  const type = /^([^:]+):(?!\/\/)/.exec(target)?.[1].toLowerCase();
  return type !== undefined &&
    LINK_TYPES.includes(type) &&
    !FOLLOWED.includes(type) &&
    !externalSchemes.includes(type)
    ? type
    : undefined;
};
