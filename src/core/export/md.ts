import { getCaption } from "./attributes";
import { coderefFormat, formatCodeDefault, removeIndentation, resolveCoderef } from "./code";
import {
  Backend,
  ExportError,
  Info,
  Transcoder,
  exportData,
  exportDataWithBackend,
  exportWithBackend,
  mapNodes,
  nextElements,
  previousElement,
} from "./data";
import { collectFootnotes } from "./footnotes";
import {
  collectHeadlines,
  headlineNumber,
  isFirstSibling,
  isLowLevel,
  relativeLevel,
} from "./headlines";
import { anchor, htmlBackend, IMAGE_RULES, insertImageLinks } from "./html";
import { convertSpecialStrings, smartQuotes, translated } from "./html-common";
import {
  fileUri,
  getOrdinal,
  getReference,
  isInlineImage,
  itemNumber,
  resolveFuzzyLink,
  resolveIdLink,
  resolveRadioLink,
} from "./links";
import { OptionSpec, isOn, textOf, variable } from "./options";
import { isBlank, numberText, prefixLines, removeBlankLines, tagString, trim } from "./strings";
import { headlinesToc, tocEntryTitle } from "./toc";
import { ExportNode, ancestors, isObject, parentElement } from "./tree";

const MD_OPTIONS: OptionSpec[] = [
  variable("mdFootnoteFormat", "<sup>%s</sup>"),
  variable("mdFootnotesSection", "%s%s"),
  variable("mdHeadlineStyle", "atx", "exportMarkdownHeadlineStyle"),
  variable("mdToplevelHlevel", 1, "exportMarkdownToplevelHlevel"),
];

const INDENT = "    ";
const STYLES = ["atx", "mixed", "setext"];

const toplevel = (info: Info): number => {
  const level = info.options.mdToplevelHlevel;
  return typeof level === "number" ? level : 1;
};

/** `org-md-separate-elements`: one blank line after every element. */
const separateElements = (tree: ExportNode, info: Info): void =>
  mapNodes(tree, { ...info, ignored: new Set() })
    .filter(
      (node) =>
        !isObject(node) &&
        node.type !== "org-data" &&
        node.type !== "item" &&
        node.type !== "table-row",
    )
    .forEach((node) => {
      const [next, afterNext] = nextElements(node, info);
      const beforeLastSublist =
        node.type === "paragraph" &&
        node.parent?.type === "item" &&
        isFirstSibling(node, previousElement(node, info)) &&
        next?.type === "plain-list" &&
        afterNext === undefined;
      node.postBlank = beforeLastSublist ? 0 : 1;
    });

/** `org-md--headline-title`. */
const headlineTitle = (
  style: string,
  level: number,
  title: string,
  anchorTag: string | null = null,
  tags = "",
): string => {
  const anchorLines = anchorTag === null ? "" : `${anchorTag}\n\n`;
  if ((style === "setext" || style === "mixed") && level < 3) {
    const underline = (level === 1 ? "=" : "-").repeat([...title].length);
    return `\n${anchorLines}${title}${tags}\n${underline}\n\n`;
  }
  return `\n${anchorLines}${"#".repeat(level)} ${title}${tags}\n\n`;
};

const headlineId = (headline: ExportNode, info: Info): string =>
  headline.properties.CUSTOM_ID ?? getReference(headline, info);

/** The bullet of a list entry, padded to the four columns Markdown indents by. */
const padded = (bullet: string): string =>
  bullet + " ".repeat(Math.max(1, INDENT.length - bullet.length));

/** `org-md--build-toc`. */
const buildToc = (
  info: Info,
  depth: number | null,
  scope: ExportNode | null = null,
): string => {
  const title =
    scope === null
      ? headlineTitle(
          textOf(info.options.mdHeadlineStyle),
          toplevel(info),
          translated("Table of Contents", info),
        )
      : "";
  const withTags = info.options.withTags;
  const entries = collectHeadlines(info, depth, scope).map((headline) => {
    const number = headlineNumber(headline, info);
    const bullet = number === null ? "-" : `${number[number.length - 1]}.`;
    const tags = isOn(withTags) && withTags !== "not-in-toc" ? tagString(headline.tags) : "";
    return [
      INDENT.repeat(relativeLevel(headline, info) - 1),
      padded(bullet),
      `[${tocEntryTitle(headline, info)}](#${headlineId(headline, info)})`,
      tags,
    ].join("");
  });
  return `${title}${entries.join("\n")}\n`;
};

interface References {
  /** The headlines the table of contents of the document lists. */
  listed: Set<ExportNode>;
  /** The headlines a link names by `ID` or `CUSTOM_ID`. */
  linked: Set<ExportNode>;
  /** The headlines each `#+TOC:` line lists. */
  local: Map<ExportNode, Set<ExportNode>>;
}

const referenceTables = new WeakMap<ExportNode, References>();

const referencesOf = (info: Info): References => {
  const known = referenceTables.get(info.tree);
  if (known) return known;
  const nodes = mapNodes(info.tree, info);
  const withToc = info.options.withToc;
  const byId = nodes
    .filter((node) => node.type === "headline")
    .reduce((ids, headline) => {
      [headline.properties.ID, headline.properties.CUSTOM_ID]
        .filter((id): id is string => id !== undefined && !ids.has(id))
        .forEach((id) => ids.set(id, headline));
      return ids;
    }, new Map<string, ExportNode>());
  const found: References = {
    listed: new Set(
      isOn(withToc)
        ? collectHeadlines(info, typeof withToc === "number" ? withToc : null)
        : [],
    ),
    linked: new Set(
      nodes
        .filter((node) => node.type === "link")
        .flatMap((link) => byId.get(link.value) ?? []),
    ),
    local: new Map(),
  };
  referenceTables.set(info.tree, found);
  return found;
};

const listedBy = (keyword: ExportNode, info: Info): Set<ExportNode> => {
  const { local } = referencesOf(info);
  const known = local.get(keyword);
  if (known) return known;
  const toc = headlinesToc(keyword.value);
  const listed = new Set(
    toc === null ? [] : collectHeadlines(info, toc.depth, toc.local ? keyword : null),
  );
  local.set(keyword, listed);
  return listed;
};

/**
 * `org-md--headline-referred-p`: true when the table of contents, a `#+TOC:`
 * line in the section of a headline above, or a link by id leads to
 * `headline`, which then needs an anchor.
 */
const isReferred = (headline: ExportNode, info: Info): boolean => {
  const { listed, linked } = referencesOf(info);
  return (
    listed.has(headline) ||
    linked.has(headline) ||
    ancestors(headline).some((above) => {
      const section = above.children[0];
      return (
        section?.type === "section" &&
        mapNodes(section, info).some(
          (node) =>
            node.type === "keyword" &&
            node.key === "TOC" &&
            listedBy(node, info).has(headline),
        )
      );
    })
  );
};

const text = (value: string, info: Info): string => info.backend.plainText?.(value, info) ?? value;

const headline: Transcoder = (node, contents, info) => {
  if (node.footnoteSection) return null;
  const level = relativeLevel(node, info) + toplevel(info) - 1;
  const title = exportData(node.secondary, info);
  const todo =
    isOn(info.options.withTodoKeywords) && node.todoKeyword !== null
      ? `${text(node.todoKeyword, info)} `
      : "";
  const tags =
    isOn(info.options.withTags) && node.tags.length > 0 ? `     ${tagString(node.tags)}` : "";
  const priority =
    isOn(info.options.withPriority) && node.priority !== null ? `[#${node.priority}] ` : "";
  const heading = todo + priority + title;
  const style = textOf(info.options.mdHeadlineStyle);
  const asItem =
    isLowLevel(node, info) ||
    !STYLES.includes(style) ||
    (style === "setext" ? level > 2 : level > 6);
  if (asItem) {
    const number = headlineNumber(node, info);
    const bullet = number === null ? "-" : `${number[number.length - 1]}.`;
    return [
      bullet,
      " ".repeat(Math.max(0, INDENT.length - bullet.length)),
      heading,
      tags,
      "\n\n",
      contents === null ? "" : prefixLines(contents, INDENT),
    ].join("");
  }
  const anchorTag = isReferred(node, info)
    ? `<a id="${headlineId(node, info)}"></a>`
    : null;
  return headlineTitle(style, level, heading, anchorTag, tags) + (contents ?? "");
};

/** `org-md-verbatim`: enough backquotes around the text to hold the ones in it. */
const verbatim: Transcoder = (node) => {
  const { value } = node;
  if (!value.includes("`")) return `\`${value}\``;
  return value.startsWith("`") || value.endsWith("`")
    ? `\`\` ${value} \`\``
    : `\`\`${value}\`\``;
};

const exampleBlock: Transcoder = (node, _contents, info) =>
  prefixLines(removeIndentation(formatCodeDefault(node, info)), INDENT);

const CHECKBOXES = { on: "[X] ", trans: "[-] ", off: "[ ] " };

const item: Transcoder = (node, contents, info) => {
  const bullet = node.parent?.listType === "ordered" ? `${itemNumber(node)}.` : "-";
  return [
    padded(bullet),
    node.checkbox === null ? "" : CHECKBOXES[node.checkbox],
    node.secondary.length > 0 ? `**${exportData(node.secondary, info)}:** ` : "",
    contents === null ? "" : trim(prefixLines(contents, INDENT)),
  ].join("");
};

const keyword: Transcoder = (node, contents, info) => {
  if (node.key === "MARKDOWN" || node.key === "MD") return node.value;
  if (node.key !== "TOC") return exportWithBackend(htmlBackend, node, contents, info);
  const toc = headlinesToc(node.value);
  return (
    toc && removeIndentation(buildToc(info, toc.depth, toc.local ? node : null))
  );
};

const latexFragment: Transcoder = (node) => {
  const { value } = node;
  if (value.startsWith("\\(")) return `$${value.slice(2, -2)}$`;
  return value.startsWith("\\[") ? `$$${value.slice(2, -2)}$$` : value;
};

/** Links to `file.org` lead to `file.md`. */
const orgFileAsMd = (path: string): string =>
  /\.org$/i.test(path) ? `${path.replace(/\.[^./]*$/, "")}.md` : path;

const internalLink = (
  node: ExportNode,
  description: string | null,
  info: Info,
): string | null => {
  const destination =
    node.key === "fuzzy" ? resolveFuzzyLink(node, info) : resolveIdLink(node, info);
  const given = isBlank(description) ? null : description;
  if (destination.type === "headline") {
    const number = headlineNumber(destination, info);
    const shown =
      given ??
      (number === null ? exportData(destination.secondary, info) : number.join("."));
    return `[${shown}](#${headlineId(destination, info)})`;
  }
  const shown = given ?? numberText(getOrdinal(destination, info));
  return shown === null ? null : `[${shown}](#${getReference(destination, info)})`;
};

const link: Transcoder = (node, description, info) => {
  const path =
    node.key === "file" ? fileUri(orgFileAsMd(node.value)) : `${node.key}:${node.value}`;
  if (node.key === "doi") return `https://doi.org/${node.value}`;
  if (["custom-id", "id", "fuzzy"].includes(node.key)) {
    return internalLink(node, description, info);
  }
  if (isInlineImage(node, IMAGE_RULES)) {
    const source = node.key === "file" ? node.value : path;
    const container = parentElement(node);
    const caption = container === null ? "" : exportData(getCaption(container), info);
    return `![img](${isBlank(caption) ? source : `${source} "${caption}"`})`;
  }
  if (node.key === "coderef") {
    // ox-md looks the reference up with its link type in front, so finds none.
    return coderefFormat(path, description).replace("%s", resolveCoderef(path, info));
  }
  if (node.key === "radio") {
    const destination = resolveRadioLink(node, info);
    return destination === null
      ? description
      : `<a href="#${getReference(destination, info)}">${description}</a>`;
  }
  return description === null ? `<${path}>` : `[${description}](${path})`;
};

const paragraph: Transcoder = (node, contents) => {
  const lines = removeBlankLines(contents ?? "");
  const [first] = node.children;
  return first?.type === "plain-text" && first.value.startsWith("#") ? `\\${lines}` : lines;
};

/** `org-md-plain-text`. */
const plainText = (value: string, info: Info, node?: ExportNode): string => {
  const protectedText = smartQuotes(value, info, node)
    .replace(/[`*_\\]/g, "\\$&")
    .replace(/\n#/g, "\n\\#")
    .replace(/!\[/g, "\\![");
  const special = isOn(info.options.withSpecialStrings)
    ? convertSpecialStrings(protectedText)
    : protectedText;
  return isOn(info.options.preserveBreaks) ? special.replace(/[ \t]*\n/g, "  \n") : special;
};

// An empty quote block has no contents, and ox-md fails on the nil it is given.
const quoteBlock: Transcoder = (_node, contents) => {
  if (contents === null) throw new ExportError("Wrong type argument: arrayp, nil");
  return prefixLines(contents.replace(/\n$/, ""), "> ");
};

const asHtml: Transcoder = (node, _contents, info) =>
  exportDataWithBackend(node, htmlBackend, info);

const contentsOnly: Transcoder = (_node, contents) => contents;

const transcoders: Backend["transcoders"] = {
  ...htmlBackend.transcoders,
  bold: (_node, contents) => `**${contents}**`,
  "center-block": asHtml,
  code: verbatim,
  drawer: contentsOnly,
  "dynamic-block": contentsOnly,
  "example-block": exampleBlock,
  "export-block": (node, contents, info) =>
    node.key === "MARKDOWN" || node.key === "MD"
      ? removeIndentation(node.value)
      : exportWithBackend(htmlBackend, node, contents, info),
  "fixed-width": exampleBlock,
  headline,
  "horizontal-rule": () => "---",
  "inline-src-block": verbatim,
  italic: (_node, contents) => `*${contents}*`,
  item,
  keyword,
  "latex-fragment": latexFragment,
  "line-break": () => "  \n",
  link,
  paragraph,
  "plain-list": contentsOnly,
  "property-drawer": (_node, contents) =>
    isBlank(contents) ? null : prefixLines(contents ?? "", INDENT),
  "quote-block": quoteBlock,
  section: contentsOnly,
  "special-block": asHtml,
  "src-block": exampleBlock,
  table: asHtml,
  verbatim,
};

/** `org-md--footnote-section`. */
const footnoteSection = (info: Info): string => {
  const footnotes = collectFootnotes(info);
  if (footnotes.length === 0) return "";
  const format = textOf(info.options.mdFootnoteFormat);
  const definitions = footnotes.map(({ number, definition }) => {
    const backlink = anchor(`fn.${number}`, String(number), ` href="#fnr.${number}"`);
    return `${format.replace("%s", backlink)} ${trim(exportData(definition, info))}\n`;
  });
  const title = headlineTitle(
    textOf(info.options.mdHeadlineStyle),
    toplevel(info),
    translated("Footnotes", info),
  );
  return [title, definitions.join("\n")].reduce(
    (section, part) => section.replace("%s", () => part),
    textOf(info.options.mdFootnotesSection),
  );
};

/** `org-md-inner-template`: a table of contents before the contents, footnotes after. */
const innerTemplate = (contents: string, info: Info): string => {
  const depth = info.options.withToc;
  const toc = isOn(depth) ? `${buildToc(info, typeof depth === "number" ? depth : null)}\n` : "";
  return `${toc}${contents}\n${footnoteSection(info)}`;
};

/** The back-end that follows ox-md.el: Markdown, with HTML for what Markdown lacks. */
export const mdBackend: Backend = {
  name: "md",
  extension: "md",
  languageId: "markdown",
  menu: {
    key: "m",
    label: "Export to Markdown",
    actions: [
      { key: "M", label: "To temporary buffer", target: "buffer" },
      { key: "m", label: "To file", target: "file" },
      { key: "o", label: "To file and open", target: "open" },
    ],
  },
  options: [...MD_OPTIONS, ...htmlBackend.options],
  transcoders,
  plainText,
  innerTemplate,
  filterTree: (tree, info) => {
    separateElements(tree, info);
    insertImageLinks(tree);
  },
};
