// Object shapes follow org-element.el, like the element shapes do. Offsets are
// 0-based UTF-16 code units into the text the objects were parsed from (plus
// the `offset` given to the parser), and `end` includes the spaces after an
// object, which `postBlank` counts.

export interface ObjectBase {
  begin: number;
  end: number;
  postBlank: number;
  contentsBegin: number | null;
  contentsEnd: number | null;
  children: ObjectNode[];
}

/** The text between objects. It has no trailing blank of its own. */
export interface PlainText {
  type: "plain-text";
  begin: number;
  end: number;
  value: string;
}

type Recursive<T extends string> = ObjectBase & { type: T };

export type Bold = Recursive<"bold">;
export type Italic = Recursive<"italic">;
export type Underline = Recursive<"underline">;
export type StrikeThrough = Recursive<"strike-through">;
export type TableCell = Recursive<"table-cell">;
export type LineBreak = Recursive<"line-break">;

export interface Code extends ObjectBase {
  type: "code";
  value: string;
}

export interface Verbatim extends ObjectBase {
  type: "verbatim";
  value: string;
}

export interface EntityObject extends ObjectBase {
  type: "entity";
  name: string;
  useBrackets: boolean;
}

export interface ExportSnippet extends ObjectBase {
  type: "export-snippet";
  backEnd: string;
  value: string;
}

export interface FootnoteReference extends ObjectBase {
  type: "footnote-reference";
  /** Null for an anonymous inline footnote, `[fn::text]`. */
  label: string | null;
  referenceType: "inline" | "standard";
}

export interface InlineBabelCall extends ObjectBase {
  type: "inline-babel-call";
  call: string;
  insideHeader: string | null;
  arguments: string | null;
  endHeader: string | null;
  value: string;
}

export interface InlineSrcBlock extends ObjectBase {
  type: "inline-src-block";
  language: string;
  parameters: string | null;
  value: string;
}

export interface LatexFragment extends ObjectBase {
  type: "latex-fragment";
  value: string;
}

export type LinkFormat = "bracket" | "plain" | "angle";

export interface Link extends ObjectBase {
  type: "link";
  /** `http`, `file`, `id`…, or `fuzzy`, `custom-id`, `coderef`, `radio`. */
  linkType: string;
  path: string;
  format: LinkFormat;
  rawLink: string;
  /** The `app` of a `file+app:` link. */
  application: string | null;
  /** What follows `::` in a file link. */
  searchOption: string | null;
}

export interface Macro extends ObjectBase {
  type: "macro";
  key: string;
  value: string;
  args: string[];
}

export interface RadioTarget extends ObjectBase {
  type: "radio-target";
  value: string;
}

export interface Target extends ObjectBase {
  type: "target";
  value: string;
}

export interface StatisticsCookie extends ObjectBase {
  type: "statistics-cookie";
  value: string;
}

export interface Subscript extends ObjectBase {
  type: "subscript";
  useBrackets: boolean;
}

export interface Superscript extends ObjectBase {
  type: "superscript";
  useBrackets: boolean;
}

export interface TimestampObject extends ObjectBase {
  type: "timestamp";
  timestampType:
    | "active"
    | "inactive"
    | "active-range"
    | "inactive-range"
    | "diary";
  rangeType: "daterange" | "timerange" | null;
  rawValue: string;
}

export type OrgObject =
  | Bold
  | Italic
  | Underline
  | StrikeThrough
  | Code
  | Verbatim
  | EntityObject
  | ExportSnippet
  | FootnoteReference
  | InlineBabelCall
  | InlineSrcBlock
  | LatexFragment
  | LineBreak
  | Link
  | Macro
  | RadioTarget
  | Target
  | StatisticsCookie
  | Subscript
  | Superscript
  | TableCell
  | TimestampObject;

export type ObjectType = OrgObject["type"];

export type ObjectNode = OrgObject | PlainText;

/** What can hold objects: the object types that nest, and these elements. */
export type ObjectContainer =
  | ObjectType
  | "paragraph"
  | "verse-block"
  | "headline"
  | "item"
  | "keyword"
  | "table-row";

const MINIMAL: ObjectType[] = [
  "bold",
  "code",
  "entity",
  "italic",
  "latex-fragment",
  "strike-through",
  "subscript",
  "superscript",
  "underline",
  "verbatim",
];

const STANDARD: ObjectType[] = [
  ...MINIMAL,
  "export-snippet",
  "footnote-reference",
  "inline-babel-call",
  "inline-src-block",
  "line-break",
  "link",
  "macro",
  "radio-target",
  "statistics-cookie",
  "target",
  "timestamp",
];

const without = (types: ObjectType[], ...removed: ObjectType[]): ObjectType[] =>
  types.filter((type) => !removed.includes(type));

/** org-element-object-restrictions: the objects each container may hold. */
export const OBJECT_RESTRICTIONS: Partial<Record<ObjectContainer, ObjectType[]>> = {
  bold: STANDARD,
  "footnote-reference": STANDARD,
  headline: without(STANDARD, "line-break"),
  italic: STANDARD,
  item: without(STANDARD, "line-break"),
  keyword: without(STANDARD, "footnote-reference"),
  link: [
    "export-snippet",
    "inline-babel-call",
    "inline-src-block",
    "macro",
    "statistics-cookie",
    ...MINIMAL,
  ],
  paragraph: STANDARD,
  "radio-target": MINIMAL,
  "strike-through": STANDARD,
  subscript: STANDARD,
  superscript: STANDARD,
  "table-cell": [
    "export-snippet",
    "footnote-reference",
    "link",
    "macro",
    "radio-target",
    "target",
    "timestamp",
    ...MINIMAL,
  ],
  "table-row": ["table-cell"],
  underline: STANDARD,
  "verse-block": STANDARD,
};
