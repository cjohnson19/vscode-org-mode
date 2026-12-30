import { LocalDateTime } from "../timestamp";
import { TodoSettings } from "../todo-keywords";
import { Options, OptionSpec } from "./options";
import { ExportNode, NodeType, isObject, siblings, textNode } from "./tree";

/** Turns a node into output. `contents` is null for a node without contents. */
export type Transcoder = (
  node: ExportNode,
  contents: string | null,
  info: Info,
) => string | null;

/** One way to leave a dispatcher entry, such as "to a file and open it". */
export interface BackendAction {
  key: string;
  label: string;
  target: "file" | "open" | "buffer";
  /** Options the action sets, as the EXT-PLIST of an Org export command does. */
  options?: Options;
}

/** Changes the output of a node, as a `:filter-TYPE` function does. */
export type Filter = (output: string, info: Info) => string;

/**
 * An export back-end in the shape `org-export-define-backend` gives one: a
 * table of transcoders by node type, templates around their output, and the
 * options the back-end adds to the common ones.
 */
export interface Backend {
  name: string;
  /** Extension of the files it writes, without the dot. */
  extension: string;
  /** VS Code language id for output shown in an editor. */
  languageId: string;
  /** Its entry in the export dispatcher. */
  menu: { key: string; label: string; actions: BackendAction[] };
  options: OptionSpec[];
  transcoders: Partial<Record<NodeType, Transcoder>>;
  /** `node` is the text in the tree; text that is not part of it has none. */
  plainText?: (text: string, info: Info, node?: ExportNode) => string;
  innerTemplate?: (contents: string, info: Info) => string;
  template?: (contents: string, info: Info) => string;
  /** Changes the tree after pruning, as a `:filter-parse-tree` function does. */
  filterTree?: (tree: ExportNode, info: Info) => void;
  /** Filters by the type of the node whose output they change. */
  filters?: Partial<Record<NodeType, Filter>>;
  /** Changes the whole output last of all, as a `:filter-final-output` function does. */
  finalOutput?: (output: string, info: Info) => string;
}

/** The communication channel: what transcoders know besides their node. */
export interface Info {
  backend: Backend;
  options: Options;
  tree: ExportNode;
  /** Keywords that hold Org markup, such as the title, by option name. */
  parsed: Record<string, ExportNode[]>;
  /** Special table rows and cells: kept in the tree, never exported. */
  ignored: Set<ExportNode>;
  headlineOffset: number;
  numbering: Map<ExportNode, number[]>;
  exported: Map<ExportNode, string>;
  references: Map<ExportNode, string>;
  /** Footnote definitions found before pruning, by label. */
  definitions: Map<string, ExportNode>;
  todo: TodoSettings;
  bodyOnly: boolean;
  /** The file being exported, when there is one. */
  file: { name: string; modified: LocalDateTime | null } | null;
  now: LocalDateTime;
  /** The home directory `~` stands for, when it is known. */
  home: string | null;
  /** Values a back-end keeps between transcoder calls. */
  scratch: Record<string, number>;
}

/** An error Org reports to the user and aborts the export with. */
export class ExportError extends Error {}

/** `org-link-broken`: a link whose destination is not in the document. */
export class BrokenLink extends Error {
  constructor(public readonly path: string) {
    super(`Unable to resolve link: ${JSON.stringify(path)}`);
  }
}

/** `org-element-normalize-string`: exactly one newline at the end. */
export const normalizeString = (text: string): string =>
  text === "" ? "" : text.replace(/(?:\n[ \t]*)*$/, "\n");

const GREATER_ELEMENTS = new Set<NodeType>([
  "center-block",
  "drawer",
  "dynamic-block",
  "footnote-definition",
  "headline",
  "item",
  "plain-list",
  "property-drawer",
  "quote-block",
  "section",
  "special-block",
  "table",
  "org-data",
]);

/** The nearest sibling before `node` that is exported. */
export const previousElement = (node: ExportNode, info: Info): ExportNode | null => {
  const all = siblings(node);
  return (
    all
      .slice(0, all.indexOf(node))
      .reverse()
      .find((sibling) => !info.ignored.has(sibling)) ?? null
  );
};

/** The exported siblings after `node`. */
export const nextElements = (node: ExportNode, info: Info): ExportNode[] => {
  const all = siblings(node);
  return all
    .slice(all.indexOf(node) + 1)
    .filter((sibling) => !info.ignored.has(sibling));
};

/**
 * `node` and what is under it in document order, leaving out ignored nodes
 * with their contents: what `org-element-map` visits when given INFO.
 */
export const mapNodes = (node: ExportNode, info: Info): ExportNode[] =>
  info.ignored.has(node)
    ? []
    : [
        node,
        ...node.secondary.flatMap((child) => mapNodes(child, info)),
        ...node.children.flatMap((child) => mapNodes(child, info)),
      ];

/** `org-export--keep-spaces`: the blank after an object that exports to nothing. */
const keptSpaces = (node: ExportNode, info: Info): string => {
  if (node.postBlank === 0 || !isObject(node)) return "";
  const previous = previousElement(node, info);
  return previous !== null &&
    previous.type === "plain-text" &&
    !/[ \t\r\n]$/.test(previous.value)
    ? " ".repeat(node.postBlank)
    : "";
};

const brokenLink = (error: BrokenLink, info: Info): string | null => {
  const policy = info.options.withBrokenLinks;
  if (policy === false || policy === null) {
    throw new ExportError(
      `Org export aborted.  Unable to resolve link: ${JSON.stringify(error.path)}`,
    );
  }
  return policy === "mark"
    ? exportData(textNode(`[BROKEN LINK: ${error.path}]`), info)
    : null;
};

const guarded = (run: () => string | null, info: Info): string | null => {
  try {
    return run();
  } catch (error) {
    if (error instanceof BrokenLink) return brokenLink(error, info);
    throw error;
  }
};

const transcode = (node: ExportNode, info: Info): string | null => {
  if (info.ignored.has(node)) return null;
  if (node.type === "plain-text") {
    return info.backend.plainText
      ? info.backend.plainText(node.value, info, node)
      : node.value;
  }
  const transcoder: Transcoder | undefined =
    node.type === "org-data"
      ? (_node, contents) => contents
      : info.backend.transcoders[node.type];
  if (transcoder === undefined) return null;
  const titleOnly =
    node.type === "headline" &&
    node.archived &&
    info.options.withArchivedTrees === "headline";
  if (node.children.length === 0 || titleOnly) {
    return guarded(() => transcoder(node, null, info), info);
  }
  const contents = exportData(node.children, info);
  return guarded(
    () =>
      transcoder(
        node,
        GREATER_ELEMENTS.has(node.type) ? normalizeString(contents) : contents,
        info,
      ),
    info,
  );
};

const exportNode = (node: ExportNode, info: Info): string => {
  const cached = info.exported.get(node);
  if (cached !== undefined) return cached;
  const results = transcode(node, info);
  const filter = info.backend.filters?.[node.type] ?? ((output: string) => output);
  const output =
    results === null
      ? keptSpaces(node, info)
      : node.type === "org-data" || node.type === "plain-text"
        ? results
        : filter(
            isObject(node)
              ? results + " ".repeat(node.postBlank)
              : normalizeString(results) + "\n".repeat(node.postBlank),
            info,
          );
  info.exported.set(node, output);
  return output;
};

/** `org-export-data`: the output for a node, or for a list of them in a row. */
export const exportData = (data: ExportNode | ExportNode[], info: Info): string =>
  Array.isArray(data)
    ? data.map((node) => exportNode(node, info)).join("")
    : exportNode(data, info);

/**
 * `org-export-data-with-backend` for a back-end derived on the spot: the same
 * nodes through other transcoders.
 */
export const exportDataWith = (
  data: ExportNode[],
  transcoders: Partial<Record<NodeType, Transcoder>>,
  info: Info,
): string =>
  exportData(data, {
    ...info,
    backend: {
      ...info.backend,
      transcoders: { ...info.backend.transcoders, ...transcoders },
    },
    exported: new Map(),
  });

/** `org-export-data-with-backend`: nodes and what they hold through `backend`. */
export const exportDataWithBackend = (
  data: ExportNode | ExportNode[],
  backend: Backend,
  info: Info,
): string => exportData(data, { ...info, backend, exported: new Map() });

/** `org-export-with-backend`: the transcoder `backend` has for `node`, called on it. */
export const exportWithBackend = (
  backend: Backend,
  node: ExportNode,
  contents: string | null,
  info: Info,
): string | null =>
  backend.transcoders[node.type]?.(node, contents, {
    ...info,
    backend,
    exported: new Map(),
  }) ?? null;
