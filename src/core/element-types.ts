// Node shapes follow org-element.el: the same types, and the same meaning for
// every position. Offsets are 0-based UTF-16 code units, as in a VS Code
// TextDocument. `end` includes the blank lines after an element, and a
// headline's range covers its whole subtree.

export interface ElementBase {
  begin: number;
  end: number;
  /** Start of the element proper, after any `#+NAME:`-style keywords. */
  postAffiliated: number;
  contentsBegin: number | null;
  contentsEnd: number | null;
  /** Blank lines between the element's last line and `end`. */
  postBlank: number;
  children: OrgElement[];
}

type Plain<T extends string> = ElementBase & { type: T };

export type TodoType = "todo" | "done";

export type OrgData = Plain<"org-data">;
export type Section = Plain<"section">;
export type Paragraph = Plain<"paragraph">;
export type PropertyDrawer = Plain<"property-drawer">;
export type HorizontalRule = Plain<"horizontal-rule">;
export type LatexEnvironment = Plain<"latex-environment">;
export type CenterBlock = Plain<"center-block">;
export type QuoteBlock = Plain<"quote-block">;
export type CommentBlock = Plain<"comment-block">;
export type ExampleBlock = Plain<"example-block">;
export type VerseBlock = Plain<"verse-block">;

export interface Headline extends ElementBase {
  type: "headline";
  level: number;
  rawValue: string;
  todoKeyword: string | null;
  todoType: TodoType | null;
  priority: string | null;
  tags: string[];
  commented: boolean;
  archived: boolean;
}

export interface PlainList extends ElementBase {
  type: "plain-list";
  listType: "ordered" | "unordered" | "descriptive";
}

export interface Item extends ElementBase {
  type: "item";
  /** The bullet with its trailing whitespace, as Org stores it. */
  bullet: string;
  checkbox: "on" | "off" | "trans" | null;
  counter: number | null;
  tag: string | null;
}

export interface Drawer extends ElementBase {
  type: "drawer";
  name: string;
}

export interface NodeProperty extends ElementBase {
  type: "node-property";
  key: string;
  value: string;
}

export interface Planning extends ElementBase {
  type: "planning";
  scheduled: string | null;
  deadline: string | null;
  closed: string | null;
}

export interface Clock extends ElementBase {
  type: "clock";
  value: string | null;
  duration: string | null;
  status: "running" | "closed";
}

export interface Table extends ElementBase {
  type: "table";
  tableType: "org" | "table.el";
  tblfm: string[];
}

export interface TableRow extends ElementBase {
  type: "table-row";
  rowType: "standard" | "rule";
}

export interface Keyword extends ElementBase {
  type: "keyword";
  key: string;
  value: string;
}

export interface Comment extends ElementBase {
  type: "comment";
  value: string;
}

export interface FixedWidth extends ElementBase {
  type: "fixed-width";
  value: string;
}

export interface BabelCall extends ElementBase {
  type: "babel-call";
  value: string;
}

export interface DiarySexp extends ElementBase {
  type: "diary-sexp";
  value: string;
}

export interface SrcBlock extends ElementBase {
  type: "src-block";
  language: string | null;
  parameters: string | null;
}

export interface ExportBlock extends ElementBase {
  type: "export-block";
  backend: string | null;
}

export interface SpecialBlock extends ElementBase {
  type: "special-block";
  blockType: string;
  parameters: string | null;
}

export interface DynamicBlock extends ElementBase {
  type: "dynamic-block";
  blockName: string;
  arguments: string | null;
}

export interface FootnoteDefinition extends ElementBase {
  type: "footnote-definition";
  label: string;
}

export type OrgElement =
  | OrgData
  | Section
  | Headline
  | Paragraph
  | PlainList
  | Item
  | Drawer
  | PropertyDrawer
  | NodeProperty
  | Planning
  | Clock
  | Table
  | TableRow
  | Keyword
  | Comment
  | FixedWidth
  | HorizontalRule
  | BabelCall
  | DiarySexp
  | LatexEnvironment
  | SrcBlock
  | ExampleBlock
  | ExportBlock
  | CommentBlock
  | VerseBlock
  | CenterBlock
  | QuoteBlock
  | SpecialBlock
  | DynamicBlock
  | FootnoteDefinition;

export type ElementType = OrgElement["type"];

export const BLOCK_TYPES: ReadonlySet<ElementType> = new Set<ElementType>([
  "center-block",
  "comment-block",
  "dynamic-block",
  "example-block",
  "export-block",
  "quote-block",
  "special-block",
  "src-block",
  "verse-block",
]);
