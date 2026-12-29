import { matchAll } from "../iterate";
import { ExportError, Info } from "./data";
import { Lisp, isOn, listOf } from "./options";
import { hasSpecialColumn, isSpecialRow } from "./tables";
import {
  ExportNode,
  adopt,
  adoptSecondary,
  ancestors,
  createNode,
  flatten,
  isObject,
  parentElement,
  textNode,
} from "./tree";

const sameName = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

/** `org-export-get-tags` with inheritance: own, ancestors' and file tags. */
export const inheritedTags = (headline: ExportNode, info: Info): string[] => [
  ...new Set([
    ...listOf(info.options.filetags),
    ...[headline, ...ancestors(headline)]
      .filter((node) => node.type === "headline")
      .flatMap((node) => node.tags),
  ]),
];

const skipDrawer = (name: string, setting: Lisp | null): boolean => {
  if (!isOn(setting)) return true;
  if (!Array.isArray(setting)) return false;
  const names = listOf(setting);
  return names[0] === "not"
    ? names.slice(1).some((entry) => sameName(entry, name))
    : !names.some((entry) => sameName(entry, name));
};

const skipTask = (headline: ExportNode, setting: Lisp | null): boolean => {
  if (headline.todoKeyword === null) return false;
  if (!isOn(setting)) return true;
  if (setting === "todo" || setting === "done") return headline.todoType !== setting;
  return Array.isArray(setting) && !listOf(setting).includes(headline.todoKeyword);
};

/** True when a paragraph or verse holds nothing but timestamps and blanks. */
const onlyTimestamps = (container: ExportNode): boolean =>
  container.children
    .flatMap(flatten)
    .every((node) =>
      node.type === "plain-text" ? node.value.trim() === "" : node.type === "timestamp",
    );

const skipTimestamp = (node: ExportNode, setting: Lisp | null): boolean => {
  const container = parentElement(node);
  if (
    container === null ||
    (container.type !== "paragraph" && container.type !== "verse-block") ||
    !onlyTimestamps(container)
  ) {
    return false;
  }
  if (!isOn(setting)) return true;
  if (setting === "active") return !node.key.startsWith("active");
  return setting === "inactive" && !node.key.startsWith("inactive");
};

interface Selection {
  selected: Set<ExportNode> | null;
  excluded: string[];
}

/**
 * `org-export--skip-p`, but for comments, which `pruneList` handles. A source
 * block that exports only its results is skipped too: Babel would have
 * removed it, and the results are in the document already.
 */
const skip = (node: ExportNode, info: Info, selection: Selection): boolean => {
  const { options } = info;
  switch (node.type) {
    case "clock":
      return !isOn(options.withClocks);
    case "drawer":
      return skipDrawer(node.key, options.withDrawers);
    case "fixed-width":
      return !isOn(options.withFixedWidth);
    case "footnote-definition":
    case "footnote-reference":
      return !isOn(options.withFootnotes);
    case "headline":
      return (
        inheritedTags(node, info).some((tag) => selection.excluded.includes(tag)) ||
        (selection.selected !== null && !selection.selected.has(node)) ||
        node.commented ||
        (!isOn(options.withArchivedTrees) && node.archived) ||
        skipTask(node, options.withTasks)
      );
    case "latex-environment":
    case "latex-fragment":
      return !isOn(options.withLatex);
    case "node-property":
      return Array.isArray(options.withProperties)
        ? !listOf(options.withProperties).some((key) => sameName(key, node.key))
        : !isOn(options.withProperties);
    case "planning":
      return !isOn(options.withPlanning);
    case "property-drawer":
      return !isOn(options.withProperties);
    case "src-block":
      return /(?:^|\s):exports\s+(?:results|none)\b/.test(node.rawValue);
    case "statistics-cookie":
      return !isOn(options.withStatisticsCookies);
    case "table":
      return !isOn(options.withTables);
    case "table-cell":
      return (
        node.parent !== null &&
        node.parent.children[0] === node &&
        node.parent.parent !== null &&
        hasSpecialColumn(node.parent.parent)
      );
    case "table-row":
      return isSpecialRow(node);
    case "timestamp":
      return skipTimestamp(node, options.withTimestamps);
    default:
      return false;
  }
};

/**
 * `org-export--keep-spaces`: true when removing `node` would join the words
 * around it, as "Foo.[10%] Bar" would become "Foo.Bar".
 */
const leavesGap = (node: ExportNode, previous: ExportNode | undefined): boolean =>
  node.postBlank > 0 &&
  isObject(node) &&
  previous !== undefined &&
  previous.type === "plain-text" &&
  !/[ \t\r\n]$/.test(previous.value);

const isComment = (node: ExportNode): boolean =>
  node.type === "comment" || node.type === "comment-block";

/**
 * Prunes a list of siblings in place of `org-export--prune-tree`'s walk. A
 * comment leaves at least one blank line where it was.
 */
const pruneList = (
  nodes: ExportNode[],
  info: Info,
  selection: Selection,
): ExportNode[] =>
  nodes.reduce<ExportNode[]>((kept, node) => {
    if (isComment(node)) {
      const previous = kept[kept.length - 1];
      if (previous) {
        previous.postBlank = Math.max(previous.postBlank, node.postBlank, 1);
      }
      return kept;
    }
    if (skip(node, info, selection)) {
      if (node.type === "table-cell" || node.type === "table-row") {
        info.ignored.add(node);
        return [...kept, node];
      }
      return leavesGap(node, kept[kept.length - 1])
        ? [...kept, textNode(" ".repeat(node.postBlank))]
        : kept;
    }
    pruneNode(node, info, selection);
    return [...kept, node];
  }, []);

const pruneNode = (node: ExportNode, info: Info, selection: Selection): void => {
  const titleOnly =
    node.type === "headline" &&
    node.archived &&
    info.options.withArchivedTrees === "headline";
  adopt(node, titleOnly ? [] : pruneList(node.children, info, selection));
  adoptSecondary(node, pruneList(node.secondary, info, selection));
};

/** `org-export--selected-trees`: null when no select tag is in use. */
const selectedTrees = (tree: ExportNode, info: Info): Set<ExportNode> | null => {
  const select = listOf(info.options.selectTags);
  const headlines = (node: ExportNode): ExportNode[] =>
    flatten(node).filter((child) => child.type === "headline");
  if (listOf(info.options.filetags).some((tag) => select.includes(tag))) {
    return new Set(headlines(tree));
  }
  const walk = (node: ExportNode, genealogy: ExportNode[]): ExportNode[] => {
    if (node.type !== "headline") {
      return node.children.flatMap((child) => walk(child, genealogy));
    }
    return node.tags.some((tag) => select.includes(tag))
      ? [...genealogy, ...headlines(node)]
      : node.children.flatMap((child) => walk(child, [node, ...genealogy]));
  };
  const found = walk(tree, []);
  return found.length > 0 ? new Set(found) : null;
};

const labeledDefinitions = (tree: ExportNode): ExportNode[] =>
  flatten(tree).filter(
    (node) =>
      node.label !== null &&
      (node.type === "footnote-definition" ||
        (node.type === "footnote-reference" && node.inline)),
  );

const standardLabels = (node: ExportNode): string[] => [
  ...new Set(
    flatten(node)
      .filter((child) => child.type === "footnote-reference" && !child.inline)
      .map((reference) => reference.label ?? ""),
  ),
];

/** A labeled inline footnote as the definition element it stands for. */
const asDefinition = (node: ExportNode): ExportNode =>
  node.type === "footnote-definition"
    ? node
    : adopt(
        createNode("footnote-definition", { label: node.label, postBlank: 1 }),
        node.children,
      );

/**
 * `org-export--missing-definitions`: definitions pruned with their surroundings
 * that the remaining tree still refers to, whatever they refer to included.
 */
const missingDefinitions = (tree: ExportNode, info: Info): ExportNode[] => {
  const known = new Set(labeledDefinitions(tree).map((node) => node.label ?? ""));
  const find = (pending: string[], defined: Set<string>): ExportNode[] => {
    if (pending.length === 0) return [];
    const [label, ...rest] = pending;
    const definition = info.definitions.get(label);
    if (definition === undefined) {
      throw new ExportError(`Definition not found for footnote ${label}`);
    }
    const settled = new Set([...defined, label]);
    const more = standardLabels(definition).filter(
      (other) => !settled.has(other) && !rest.includes(other),
    );
    return [asDefinition(definition), ...find([...more, ...rest], settled)];
  };
  return find(
    standardLabels(tree).filter((label) => !known.has(label)),
    known,
  );
};

/**
 * `org-export--prune-tree`: removes what the options exclude from the tree
 * and from the parsed keywords, and records the table parts to ignore.
 */
export const pruneTree = (tree: ExportNode, info: Info): void => {
  const selection: Selection = {
    selected: selectedTrees(tree, info),
    excluded: listOf(info.options.excludeTags),
  };
  labeledDefinitions(tree).forEach((definition) =>
    info.definitions.set(definition.label ?? "", definition),
  );
  if (selection.selected !== null && tree.children[0]?.type === "section") {
    adopt(tree, tree.children.slice(1));
  }
  pruneNode(tree, info, selection);
  Object.keys(info.parsed).forEach((key) => {
    info.parsed[key] = pruneList(info.parsed[key], info, selection);
  });
  const missing = pruneList(missingDefinitions(tree, info), info, selection);
  if (missing.length === 0) return;
  const section =
    flatten(tree).find((node) => node.type === "headline" && node.footnoteSection)
      ?.children[0] ?? null;
  if (section?.type === "section") {
    adopt(section, [...section.children, ...missing]);
    return;
  }
  const headline = createNode("headline", {
    level: 1,
    rawValue: "Footnotes",
    footnoteSection: true,
  });
  adopt(headline, [adopt(createNode("section"), missing)]);
  adopt(tree, [...tree.children, headline]);
};

const MARKERS: Record<string, string> = {
  bold: "*",
  italic: "/",
  "strike-through": "+",
  underline: "_",
};

/** What a node turns back into when its syntax is switched off, or null to keep it. */
const uninterpreted = (node: ExportNode, info: Info): ExportNode[] | null => {
  const { options } = info;
  const blank = " ".repeat(node.postBlank);
  const texts = (...values: string[]): ExportNode[] =>
    values.filter((value) => value !== "").map(textNode);
  switch (node.type) {
    case "entity":
      return isOn(options.withEntities)
        ? null
        : texts(`\\${node.key}${node.useBrackets ? "{}" : ""}${blank}`);
    case "bold":
    case "italic":
    case "strike-through":
    case "underline": {
      if (isOn(options.withEmphasize)) return null;
      const marker = MARKERS[node.type];
      return [...texts(marker), ...node.children, ...texts(marker + blank)];
    }
    case "latex-environment":
      return options.withLatex === "verbatim"
        ? texts(node.value + "\n".repeat(node.postBlank))
        : null;
    case "latex-fragment":
      return options.withLatex === "verbatim" ? texts(node.value + blank) : null;
    case "subscript":
    case "superscript": {
      const setting = options.withSubSuperscript;
      if (isOn(setting) && !(setting === "{}" && !node.useBrackets)) return null;
      const open = (node.type === "subscript" ? "_" : "^") + (node.useBrackets ? "{" : "");
      return [
        ...texts(open),
        ...node.children,
        ...texts((node.useBrackets ? "}" : "") + blank),
      ];
    }
    default:
      return null;
  }
};

const interpretList = (nodes: ExportNode[], info: Info): ExportNode[] =>
  nodes.flatMap((node) => {
    const replacement = uninterpreted(node, info);
    if (replacement !== null) return interpretList(replacement, info);
    interpretNode(node, info);
    return [node];
  });

const interpretNode = (node: ExportNode, info: Info): void => {
  adopt(node, interpretList(node.children, info));
  adoptSecondary(node, interpretList(node.secondary, info));
};

/**
 * `org-export--remove-uninterpreted-data`: turns emphasis, entities, LaTeX and
 * sub- and superscripts back into text where the options switch them off.
 */
export const removeUninterpreted = (tree: ExportNode, info: Info): void => {
  interpretNode(tree, info);
  Object.keys(info.parsed).forEach((key) => {
    info.parsed[key] = interpretList(info.parsed[key], info);
  });
};

const RECURSIVE_OBJECTS = new Set([
  "bold",
  "footnote-reference",
  "italic",
  "link",
  "subscript",
  "radio-target",
  "strike-through",
  "superscript",
  "table-cell",
  "underline",
]);

type Token = ExportNode | "object";

/** The texts of a paragraph in order, with a marker for each other object. */
const lineTokens = (nodes: ExportNode[]): Token[] =>
  nodes.flatMap((node): Token[] => {
    if (node.type === "plain-text" || node.type === "line-break") return [node];
    return RECURSIVE_OBJECTS.has(node.type)
      ? ["object", ...lineTokens(node.children)]
      : ["object"];
  });

const width = (blank: string): number =>
  [...blank].reduce((sum, char) => sum + (char === "\t" ? 8 : 1), 0);

const INDENTED_LINE = /(\n|^)([ \t]*)(?=([^ \t\n]|\n|$))/g;

interface Indentation {
  /** Smallest indentation seen, or 0 when a line starts at the margin. */
  least: number;
  /** True when the next token starts a line. */
  lineStart: boolean;
}

const measure = (tokens: Token[], ignoreFirst: boolean): number =>
  tokens.reduce<Indentation>(
    (state, token) => {
      if (state.least === 0) return state;
      if (token === "object" || token.type === "line-break") {
        return state.lineStart
          ? { least: 0, lineStart: false }
          : { least: state.least, lineStart: token !== "object" };
      }
      const text = token.value;
      const first = /^([ \t]+)([^ \t\n]|\n|$)/.exec(text);
      if (state.lineStart && first === null) return { least: 0, lineStart: false };
      const widths = matchAll(INDENTED_LINE, text).flatMap((match) => {
        const atStart = match.index === 0 && match[1] === "";
        if (atStart && !state.lineStart) return [];
        if (match[3] === "\n") return [];
        if (match[2] === "") return atStart || match[3] === "" ? [] : [0];
        return [width(match[2])];
      });
      return { least: Math.min(state.least, ...widths), lineStart: false };
    },
    { least: Infinity, lineStart: !ignoreFirst },
  ).least;

const indentTo = (columns: number): string =>
  "\t".repeat(Math.floor(columns / 8)) + " ".repeat(columns % 8);

const reindent = (tokens: Token[], ignoreFirst: boolean, least: number): void => {
  tokens.reduce<boolean>((lineStart, token) => {
    if (token === "object") return false;
    if (token.type === "line-break") return true;
    token.value = token.value.replace(
      INDENTED_LINE,
      (whole, start: string, blank: string, next: string, offset: number) => {
        if (offset === 0 && start === "" && !lineStart) return whole;
        if (next === "\n") return start;
        return blank === "" ? whole : start + indentTo(width(blank) - least);
      },
    );
    return false;
  }, !ignoreFirst);
};

/**
 * `org-element-normalize-contents` for every paragraph and verse: removes the
 * indentation their lines share, as `org-export-data` does before exporting.
 */
export const normalizeIndentation = (tree: ExportNode): void =>
  flatten(tree)
    .filter((node) => node.type === "paragraph" || node.type === "verse-block")
    .forEach((node) => {
      const parent = node.parent;
      const ignoreFirst =
        node.type === "paragraph" &&
        parent !== null &&
        (parent.type === "item" || parent.type === "footnote-definition") &&
        parent.children[0] === node &&
        parent.preBlank === 0;
      const tokens = lineTokens(node.children);
      const least = measure(tokens, ignoreFirst);
      if (least > 0 && least !== Infinity) reindent(tokens, ignoreFirst, least);
    });
