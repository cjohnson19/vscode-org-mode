import { firstLine, lastTextLine } from "../element-lines";
import {
  ElementType,
  Headline,
  OrgData,
  OrgElement,
  TodoType,
} from "../element-types";
import { propertiesOf } from "../entry";
import {
  elementObjects,
  radioTargets,
  tagObjects,
  titleObjects,
} from "../object-contents";
import { ObjectNode, ObjectType, OrgObject } from "../object-types";
import { ObjectOptions, parseObjects } from "../objects";
import { Source, lineAt } from "../source";
import { interpretTimestamp, stampAfter } from "./timestamps";

export type NodeType = ElementType | ObjectType | "plain-text";

/**
 * One node of the tree an export works on. Unlike the parser's nodes it can be
 * changed in place, knows its parent, and carries what org-element keeps as
 * properties: every field is present, with a neutral value where the type has
 * no use for it.
 */
export interface ExportNode {
  type: NodeType;
  parent: ExportNode | null;
  children: ExportNode[];
  /** A headline's title or the tag of a list item. */
  secondary: ExportNode[];
  postBlank: number;
  /**
   * Plain text itself, or the literal text of a block, keyword, code, table.el
   * table or similar node.
   */
  value: string;
  /**
   * Keyword or property key, drawer name, special block type, entity name,
   * language of source code, link type, or the back-end of an export block.
   */
  key: string;
  name: string | null;
  /** One parsed `#+CAPTION:` per entry. */
  caption: ExportNode[][];
  /** The `[short]` form of each caption line, empty where the line has none. */
  shortCaption: ExportNode[][];
  /** `#+ATTR_BACKEND:` lines by upper-case back-end name. */
  attributes: Record<string, string[]>;
  level: number;
  /**
   * A headline's title or a link's description as written, or the header
   * arguments of a source block.
   */
  rawValue: string;
  todoKeyword: string | null;
  todoType: TodoType | null;
  priority: string | null;
  tags: string[];
  archived: boolean;
  commented: boolean;
  footnoteSection: boolean;
  /** Node properties of a headline by upper-case key; the stamps of a planning line. */
  properties: Record<string, string>;
  listType: "ordered" | "unordered" | "descriptive";
  /** The bullet of an item with the blanks after it, as written. */
  bullet: string;
  checkbox: "on" | "off" | "trans" | null;
  counter: number | null;
  /**
   * Lines between the first line of an item or footnote definition and its
   * contents, or the blank lines after a headline.
   */
  preBlank: number;
  rowType: "standard" | "rule";
  /** Footnote label; null for an anonymous inline footnote. */
  label: string | null;
  inline: boolean;
  useBrackets: boolean;
  rawLink: string;
  searchOption: string | null;
  numberLines: { continued: boolean; start: number } | null;
  preserveIndent: boolean;
  retainLabels: boolean;
  useLabels: boolean;
  labelFormat: string | null;
}

export const createNode = (
  type: NodeType,
  fields: Partial<ExportNode> = {},
): ExportNode => ({
  type,
  parent: null,
  children: [],
  secondary: [],
  postBlank: 0,
  value: "",
  key: "",
  name: null,
  caption: [],
  shortCaption: [],
  attributes: {},
  level: 0,
  rawValue: "",
  todoKeyword: null,
  todoType: null,
  priority: null,
  tags: [],
  archived: false,
  commented: false,
  footnoteSection: false,
  properties: {},
  listType: "unordered",
  bullet: "",
  checkbox: null,
  counter: null,
  preBlank: 0,
  rowType: "standard",
  label: null,
  inline: false,
  useBrackets: false,
  rawLink: "",
  searchOption: null,
  numberLines: null,
  preserveIndent: false,
  retainLabels: true,
  useLabels: true,
  labelFormat: null,
  ...fields,
});

export const textNode = (value: string): ExportNode =>
  createNode("plain-text", { value });

/** Makes `children` the contents of `node`. */
export const adopt = (node: ExportNode, children: ExportNode[]): ExportNode => {
  children.forEach((child) => {
    child.parent = node;
  });
  node.children = children;
  return node;
};

/** Makes `objects` the title or tag of `node`. */
export const adoptSecondary = (
  node: ExportNode,
  objects: ExportNode[],
): ExportNode => {
  objects.forEach((object) => {
    object.parent = node;
  });
  node.secondary = objects;
  return node;
};

const objectFields = (object: OrgObject): Partial<ExportNode> => {
  switch (object.type) {
    case "code":
    case "verbatim":
    case "latex-fragment":
    case "target":
    case "radio-target":
    case "statistics-cookie":
    case "inline-babel-call":
      return { value: object.value };
    case "entity":
      return { key: object.name, useBrackets: object.useBrackets };
    case "export-snippet":
      return { key: object.backEnd, value: object.value };
    case "footnote-reference":
      return { label: object.label, inline: object.referenceType === "inline" };
    case "inline-src-block":
      return { key: object.language, value: object.value };
    case "link":
      return {
        key: object.linkType,
        value: object.path,
        rawLink: object.rawLink,
        searchOption: object.searchOption,
      };
    case "macro":
      return { key: object.key, value: object.value };
    case "subscript":
    case "superscript":
      return { useBrackets: object.useBrackets };
    case "timestamp":
      return {
        key: object.timestampType,
        value: interpretTimestamp(object.rawValue) + " ".repeat(object.postBlank),
      };
    default:
      return {};
  }
};

/**
 * The export node of an object. `text` is what the object's offsets point
 * into; a link keeps the text of its description from it.
 */
export const fromObject = (object: ObjectNode, text: string): ExportNode =>
  object.type === "plain-text"
    ? textNode(object.value)
    : adopt(
        createNode(object.type, {
          postBlank: object.postBlank,
          ...objectFields(object),
          ...(object.type === "link" &&
          object.contentsBegin !== null &&
          object.contentsEnd !== null
            ? { rawValue: text.slice(object.contentsBegin, object.contentsEnd) }
            : {}),
        }),
        object.children.map((child) => fromObject(child, text)),
      );

/** Parses `text` as the objects `container` may hold. */
export const parseSecondary = (
  text: string,
  container: "keyword" | "headline" | "item",
  options: ObjectOptions = {},
): ExportNode[] =>
  parseObjects(text, container, options).map((object) => fromObject(object, text));

interface Build {
  src: Source;
  options: ObjectOptions;
}

const AFFILIATED_LINE = /^[ \t]*#\+(\S+?)(?:\[(.*)\])?:[ \t]*(.*?)[ \t]*$/;
const NAME_KEYWORDS = ["NAME", "LABEL", "SRCNAME", "TBLNAME", "DATA", "RESNAME", "SOURCE"];

const affiliated = (build: Build, element: OrgElement): Partial<ExportNode> => {
  const { src } = build;
  const lines = src.lines
    .slice(lineAt(src, element.begin), lineAt(src, element.postAffiliated))
    .flatMap((line) => {
      const match = AFFILIATED_LINE.exec(line);
      return match
        ? [{ key: match[1].toUpperCase(), short: match[2] ?? "", value: match[3] }]
        : [];
    });
  if (element.begin === element.postAffiliated) return {};
  const name = lines.filter(({ key }) => NAME_KEYWORDS.includes(key)).pop();
  const captions = lines.filter(({ key }) => key === "CAPTION");
  return {
    name: name ? name.value : null,
    caption: captions.map(({ value }) => parseSecondary(value, "keyword", build.options)),
    shortCaption: captions.map(({ short }) =>
      parseSecondary(short, "keyword", build.options),
    ),
    attributes: lines
      .filter(({ key }) => key.startsWith("ATTR_"))
      .reduce<Record<string, string[]>>((acc, { key, value }) => {
        const backend = key.slice("ATTR_".length);
        return { ...acc, [backend]: [...(acc[backend] ?? []), value] };
      }, {}),
  };
};

/** `org-unescape-code-in-string`. */
const unescapeCode = (code: string): string =>
  code.replace(/^([ \t]*,*),(?=\*|#\+)/gm, "$1");

/** The lines between the opening and closing lines of a block. */
const blockValue = (src: Source, element: OrgElement): string => {
  const lines = src.lines.slice(
    firstLine(src, element) + 1,
    lastTextLine(src, element),
  );
  return unescapeCode(lines.map((line) => `${line}\n`).join(""));
};

const ownText = (src: Source, element: OrgElement): string =>
  src.lines
    .slice(firstLine(src, element), lastTextLine(src, element) + 1)
    .map((line) => `${line}\n`)
    .join("");

const SRC_SWITCHES =
  /^[ \t]*#\+BEGIN_SRC(?: +\S+)?((?: +(?:-(?:l ".+"|[ikr])|[-+]n(?: *[0-9]+)?))+)?/i;
const EXAMPLE_SWITCHES = /^[ \t]*#\+BEGIN_EXAMPLE(?: +(.*))?/i;

const codeSwitches = (switches: string | undefined): Partial<ExportNode> => {
  if (switches === undefined) return {};
  const lines = /([-+])n(?: *([0-9]+))?\b/.exec(switches);
  const keep = /-k\b/.test(switches);
  const retainLabels = !/-r\b/.test(switches) || (lines !== null && keep);
  return {
    numberLines: lines
      ? {
          continued: lines[1] === "+",
          start: lines[2] === undefined ? 0 : Number(lines[2]) - 1,
        }
      : null,
    preserveIndent: /-i\b/.test(switches),
    retainLabels,
    useLabels: retainLabels && !keep,
    labelFormat: /-l +"([^"\n]+)"/.exec(switches)?.[1] ?? null,
  };
};

const preBlank = (src: Source, element: OrgElement): number =>
  element.contentsBegin === null
    ? 0
    : lineAt(src, element.contentsBegin) - lineAt(src, element.postAffiliated);

const headlineProperties = (headline: Headline): Record<string, string> =>
  propertiesOf(headline).reduce<Record<string, string>>(
    (acc, { key, value }) => ({ ...acc, [key.toUpperCase()]: value }),
    {},
  );

const FOOTNOTE_SECTION = "Footnotes";

const elementFields = (build: Build, element: OrgElement): Partial<ExportNode> => {
  const { src } = build;
  switch (element.type) {
    case "headline":
      return {
        level: element.level,
        rawValue: element.rawValue,
        todoKeyword: element.todoKeyword,
        todoType: element.todoType,
        priority: element.priority,
        tags: element.tags,
        archived: element.archived,
        commented: element.commented,
        footnoteSection: element.rawValue === FOOTNOTE_SECTION,
        properties: headlineProperties(element),
        preBlank: Math.max(0, preBlank(src, element) - 1),
      };
    case "plain-list":
      return { listType: element.listType };
    case "item":
      return {
        bullet: element.bullet,
        checkbox: element.checkbox,
        counter: element.counter,
        preBlank: preBlank(src, element),
      };
    case "footnote-definition":
      return { label: element.label, preBlank: preBlank(src, element) };
    case "drawer":
      return { key: element.name };
    case "node-property":
      return { key: element.key, value: element.value };
    case "keyword":
      return { key: element.key.toUpperCase(), value: element.value };
    case "planning":
      return {
        properties: ["CLOSED", "DEADLINE", "SCHEDULED"].reduce<Record<string, string>>(
          (acc, key) => {
            const stamp = stampAfter(src.lines[firstLine(src, element)], key);
            return stamp === null ? acc : { ...acc, [key]: stamp };
          },
          {},
        ),
      };
    case "clock":
      return {
        value: stampAfter(src.lines[firstLine(src, element)], "CLOCK") ?? "",
        properties: element.duration === null ? {} : { DURATION: element.duration },
      };
    case "table":
      return {
        key: element.tableType,
        value: element.tableType === "table.el" ? ownText(src, element) : "",
      };
    case "table-row":
      return { rowType: element.rowType };
    case "fixed-width":
    case "comment":
      return { value: element.value };
    case "src-block":
      return {
        key: element.language ?? "",
        rawValue: element.parameters ?? "",
        value: blockValue(src, element),
        ...codeSwitches(
          SRC_SWITCHES.exec(src.lines[firstLine(src, element)])?.[1],
        ),
      };
    case "example-block":
      return {
        value: blockValue(src, element),
        ...codeSwitches(
          EXAMPLE_SWITCHES.exec(src.lines[firstLine(src, element)])?.[1],
        ),
      };
    case "export-block":
      return {
        key: (element.backend ?? "").toUpperCase(),
        value: blockValue(src, element),
      };
    case "special-block":
      return { key: element.blockType };
    case "latex-environment":
      return { value: ownText(src, element) };
    default:
      return {};
  }
};

const secondary = (build: Build, element: OrgElement): ObjectNode[] =>
  element.type === "headline"
    ? titleObjects(build.src, element, build.options)
    : element.type === "item"
      ? tagObjects(build.src, element, build.options)
      : [];

const fromElement = (build: Build, element: OrgElement): ExportNode => {
  const node = createNode(element.type, {
    postBlank: element.postBlank,
    ...affiliated(build, element),
    ...elementFields(build, element),
  });
  const objects = elementObjects(build.src, element, build.options);
  const toNode = (object: ObjectNode): ExportNode => fromObject(object, build.src.text);
  adopt(
    node,
    objects.length > 0
      ? objects.map(toNode)
      : element.children.map((child) => fromElement(build, child)),
  );
  return adoptSecondary(node, secondary(build, element).map(toNode));
};

/**
 * The export tree of a parsed document, objects included. `radio` names the
 * radio targets to link when they are not all in `tree`, as for a subtree.
 */
export const buildTree = (
  src: Source,
  tree: OrgData,
  linkAbbreviations: Record<string, string> = {},
  radio: string[] = radioTargets(src, tree),
): ExportNode =>
  fromElement({ src, options: { radioTargets: radio, linkAbbreviations } }, tree);

/** `node` and everything under it, titles and tags before contents. */
export const flatten = (node: ExportNode): ExportNode[] => [
  node,
  ...node.secondary.flatMap(flatten),
  ...node.children.flatMap(flatten),
];

export const ancestors = (node: ExportNode): ExportNode[] =>
  node.parent ? [node.parent, ...ancestors(node.parent)] : [];

const OBJECT_TYPES = new Set<NodeType>([
  "plain-text",
  "bold",
  "italic",
  "underline",
  "strike-through",
  "code",
  "verbatim",
  "entity",
  "export-snippet",
  "footnote-reference",
  "inline-babel-call",
  "inline-src-block",
  "latex-fragment",
  "line-break",
  "link",
  "macro",
  "radio-target",
  "target",
  "statistics-cookie",
  "subscript",
  "superscript",
  "table-cell",
  "timestamp",
]);

export const isObject = (node: ExportNode): boolean => OBJECT_TYPES.has(node.type);

/** The nearest ancestor that is an element, as `org-element-parent-element`. */
export const parentElement = (node: ExportNode): ExportNode | null =>
  ancestors(node).find((ancestor) => !isObject(ancestor)) ?? null;

/** The list `node` sits in: its parent's title or tag, or its contents. */
export const siblings = (node: ExportNode): ExportNode[] => {
  if (node.parent === null) return [node];
  return node.parent.secondary.includes(node)
    ? node.parent.secondary
    : node.parent.children;
};
