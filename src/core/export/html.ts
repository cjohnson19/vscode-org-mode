import { entity } from "../entities";
import { parseObjects } from "../objects";
import {
  Plist,
  combinePlists,
  getCaption,
  plistGet,
  plistHas,
  plistPut,
  readAttribute,
} from "./attributes";
import {
  coderefFormat,
  formatCode,
  linesBefore,
  removeIndentation,
  resolveCoderef,
  unravelCode,
} from "./code";
import {
  Backend,
  Info,
  Transcoder,
  exportData,
  exportDataWith,
  mapNodes,
  nextElements,
  previousElement,
} from "./data";
import { collectFootnotes, footnoteNumber, isFirstReference } from "./footnotes";
import {
  collectHeadlines,
  headlineNumber,
  isLowLevel,
  isNumbered,
  relativeLevel,
} from "./headlines";
import {
  closeTag,
  encode,
  isBlank,
  isFancy,
  isHtml5,
  plainText,
  translated,
  trim,
} from "./html-common";
import { infoUrl } from "./info-links";
import { pageTemplate } from "./html-template";
import {
  ImageRules,
  fileUri,
  getOrdinal,
  getReference,
  isInlineImage,
  resolveFuzzyLink,
  resolveIdLink,
  resolveRadioLink,
} from "./links";
import { OptionSpec, isOn, item, keyword, textOf } from "./options";
import {
  cellAlignment,
  endsColumnGroup,
  endsRowGroup,
  firstRowCells,
  hasHeader,
  rowGroup,
  startsColumnGroup,
  startsRowGroup,
} from "./tables";
import {
  ExportNode,
  NodeType,
  adopt,
  ancestors,
  flatten,
  fromObject,
  isObject,
  parentElement,
  parseSecondary,
} from "./tree";

const HTML_OPTIONS: OptionSpec[] = [
  keyword("htmlDoctype", "HTML_DOCTYPE", "xhtml-strict"),
  keyword("htmlContainer", "HTML_CONTAINER", "div"),
  keyword("htmlContentClass", "HTML_CONTENT_CLASS", "content"),
  keyword("description", "DESCRIPTION", null, "newline"),
  keyword("keywords", "KEYWORDS", null, "space"),
  keyword("htmlLinkHome", "HTML_LINK_HOME", ""),
  keyword("htmlLinkUp", "HTML_LINK_UP", ""),
  keyword("htmlMathjax", "HTML_MATHJAX", "", "space"),
  keyword("htmlHead", "HTML_HEAD", "", "newline"),
  keyword("htmlHeadExtra", "HTML_HEAD_EXTRA", "", "newline"),
  keyword("subtitle", "SUBTITLE", null, "parse"),
  item("htmlHtml5Fancy", "html5-fancy", false),
  item("htmlPostamble", "html-postamble", "auto"),
  item("htmlPreamble", "html-preamble", true),
  item("htmlHeadIncludeDefaultStyle", "html-style", true),
  item("htmlHeadIncludeScripts", "html-scripts", false),
  item("withLatex", "tex", true),
];

const TOPLEVEL_HLEVEL = 2;
const IMAGE = /\.(?:avif|gif|jpe?g|png|svg|webp)/i;
const IMAGE_RULES: ImageRules = [
  ["file", IMAGE],
  ["http", IMAGE],
  ["https", IMAGE],
];
const TABLE_ATTRIBUTES: Plist = [
  ["border", "2"],
  ["cellspacing", "0"],
  ["cellpadding", "6"],
  ["rules", "groups"],
  ["frame", "hsides"],
];
const HTML5_ELEMENTS = [
  "article",
  "aside",
  "audio",
  "canvas",
  "details",
  "figcaption",
  "figure",
  "footer",
  "header",
  "menu",
  "meter",
  "nav",
  "output",
  "progress",
  "section",
  "summary",
  "video",
];
const MATH_ENVIRONMENT =
  /^[ \t]*\\begin\{(?:align(?:at)?|d(?:array|group|isplaymath|math|series)|e(?:mpheq|q(?:narray|uation))|flalign|gather|m(?:ath|ultline)|subequations|x(?:x?alignat))\*?\}/;

/** `org-html--make-attribute-string`: pairs without a value are left out. */
export const attributeString = (plist: Plist): string =>
  plist
    .filter((pair): pair is [string, string] => pair[1] !== null)
    .map(([key, value]) => `${key}="${encode(value).replace(/"/g, "&quot;")}"`)
    .join(" ");

const numbered = (
  format: string,
  number: number | number[] | null,
  info: Info,
): string => translated(format, info).replace("%d", String(number));

const spaced = (text: string): string => (text === "" ? "" : ` ${text}`);

const htmlAttributes = (node: ExportNode): Plist => readAttribute(node, "HTML");

const isAnchored = (node: ExportNode): boolean =>
  node.type === "headline" || node.type === "target" || node.type === "radio-target";

/**
 * `org-html--reference`: the id of a node. A `CUSTOM_ID` is used as it is;
 * with `namedOnly`, a node without a name of its own gets none.
 */
const reference = (node: ExportNode, info: Info, namedOnly = false): string | null => {
  const customId = node.type === "headline" ? (node.properties.CUSTOM_ID ?? null) : null;
  if (customId !== null) return customId;
  return namedOnly && !isAnchored(node) && node.name === null
    ? null
    : getReference(node, info);
};

const anchor = (id: string | null, text: string, attributes: string): string =>
  `<a${id === null ? "" : ` id="${id}"`}${attributes}>${text}</a>`;

const fixClassName = (name: string): string => name.replace(/[^a-zA-Z0-9_]/g, "_");

const markup =
  (open: string, close: string): Transcoder =>
  (_node, contents) =>
    `${open}${contents ?? ""}${close}`;

const verbatim: Transcoder = (node) => `<code>${encode(node.value)}</code>`;

const todoSpan = (headline: ExportNode, info: Info): string | null => {
  if (!isOn(info.options.withTodoKeywords) || headline.todoKeyword === null) return null;
  const todo = plainText(headline.todoKeyword, info);
  return `<span class="${headline.todoType === "done" ? "done" : "todo"} ${fixClassName(todo)}">${todo}</span>`;
};

const tagsSpan = (tags: string[]): string | null =>
  tags.length === 0
    ? null
    : `<span class="tag">${tags
        .map((tag) => `<span class="${fixClassName(tag)}">${tag}</span>`)
        .join("&#xa0;")}</span>`;

/** `org-html-format-headline-default-function`. */
const formatHeadline = (
  headline: ExportNode,
  text: string,
  tags: string[],
  info: Info,
): string => {
  const todo = todoSpan(headline, info);
  const priority =
    isOn(info.options.withPriority) && headline.priority !== null
      ? `<span class="priority">[${headline.priority}]</span>`
      : null;
  const tagged = tagsSpan(tags);
  return [
    todo === null ? "" : `${todo} `,
    priority === null ? "" : `${priority} `,
    text,
    tagged === null ? "" : `&#xa0;&#xa0;&#xa0;${tagged}`,
  ].join("");
};

const checkboxText: Record<string, string> = {
  on: "<code>[X]</code>",
  off: "<code>[&#xa0;]</code>",
  trans: "<code>[-]</code>",
};

/** `org-html-format-list-item`. */
const formatListItem = (
  contents: string | null,
  type: ExportNode["listType"],
  checkbox: ExportNode["checkbox"],
  info: Info,
  termCounterId: string | null,
  headline: string | null = null,
): string => {
  const cssClass = checkbox === null ? "" : ` class="${checkbox}"`;
  const box = checkbox === null ? "" : `${checkboxText[checkbox]} `;
  const extraNewline = !isBlank(contents) && headline !== null ? "\n" : "";
  const heading = headline === null ? "" : headline + closeTag("br", "", info);
  const extra = (attribute: string): string =>
    termCounterId === null ? "" : ` ${attribute}="${termCounterId}"`;
  const open =
    type === "descriptive"
      ? `<dt${cssClass}>${box}${termCounterId ?? "(no term)"}</dt><dd>`
      : `<li${cssClass}${extra(type === "ordered" ? "value" : "id")}>${heading}${box}`;
  return [
    open,
    extraNewline,
    isBlank(contents) ? "" : trim(contents ?? ""),
    extraNewline,
    type === "descriptive" ? "</dd>" : "</li>",
  ].join("");
};

const sectionWrapper = (headline: ExportNode, contents: string, info: Info): string => {
  const level = relativeLevel(headline, info) + TOPLEVEL_HLEVEL - 1;
  const number = headlineNumber(headline, info);
  const id =
    headline.properties.CUSTOM_ID ??
    (number === null ? getReference(headline, info) : number.join("-"));
  return `<div class="outline-text-${level}" id="text-${id}">\n${contents}</div>\n`;
};

const section: Transcoder = (node, contents, info) => {
  const headline = ancestors(node).find((ancestor) => ancestor.type === "headline");
  return headline === undefined
    ? contents
    : sectionWrapper(headline, contents ?? "", info);
};

const headline: Transcoder = (node, contents, info) => {
  if (node.footnoteSection) return null;
  const numbered = isNumbered(node, info);
  const numbers = headlineNumber(node, info) ?? [];
  const level = relativeLevel(node, info) + TOPLEVEL_HLEVEL - 1;
  const text = formatHeadline(
    node,
    exportData(node.secondary, info),
    isOn(info.options.withTags) ? node.tags : [],
    info,
  );
  const id = reference(node, info) ?? "";
  const body = contents ?? "";
  if (isLowLevel(node, info)) {
    const tag = numbered ? "ol" : "ul";
    const previous = previousElement(node, info);
    const next = nextElements(node, info)[0];
    const isFirst = previous === null || previous.type === "section";
    const isLast = next === undefined || node.level > next.level;
    return [
      isFirst ? `<${tag} class="org-${tag}">\n` : "",
      formatListItem(
        body,
        numbered ? "ordered" : "unordered",
        null,
        info,
        null,
        anchor(id, "", "") + text,
      ),
      "\n",
      isLast ? `</${tag}>\n` : "",
    ].join("");
  }
  const container =
    node.properties.HTML_CONTAINER ??
    (relativeLevel(node, info) === 1 ? textOf(info.options.htmlContainer) : "div");
  const extraClass = node.properties.HTML_CONTAINER_CLASS;
  const headlineClass = node.properties.HTML_HEADLINE_CLASS;
  const number = numbered
    ? `<span class="section-number-${level}">${numbers.join(".")}.</span> `
    : "";
  const first = node.children[0];
  const inner =
    first === undefined || first.type === "section"
      ? body
      : sectionWrapper(node, "", info) + body;
  return [
    `<${container} id="outline-container-${id}" class="outline-${level}${extraClass ? ` ${extraClass}` : ""}">`,
    `\n<h${level} id="${id}"${headlineClass ? ` class="${headlineClass}"` : ""}>${number}${text}</h${level}>\n`,
    inner,
    `</${container}>\n`,
  ].join("");
};

const TOC_TRANSCODERS: Backend["transcoders"] = {
  "footnote-reference": () => null,
  link: (node, contents, info) =>
    contents ?? plainText(node.rawLink, info),
  "radio-target": (_node, contents) => contents,
  target: () => null,
};

const tocTitle = (node: ExportNode, info: Info): string => {
  const alternative = node.properties.ALT_TITLE;
  return exportDataWith(
    alternative === undefined ? node.secondary : parseSecondary(alternative, "headline"),
    TOC_TRANSCODERS,
    info,
  );
};

/** `org-html--format-toc-headline`. */
const tocEntry = (node: ExportNode, info: Info): string => {
  const number = headlineNumber(node, info);
  const text = formatHeadline(
    node,
    tocTitle(node, info),
    info.options.withTags === true ? node.tags : [],
    info,
  );
  const numbering =
    !isLowLevel(node, info) && number !== null ? `${number.join(".")}. ` : "";
  return `<a href="#${reference(node, info)}">${numbering}${text}</a>`;
};

/** `org-html--toc-text`: nested lists that follow the levels of the entries. */
const tocText = (entries: Array<{ text: string; level: number }>): string => {
  const start = entries[0].level - 1;
  const { out, level } = entries.reduce(
    (state, entry) => {
      const step = entry.level - state.level;
      const nesting =
        step > 0
          ? "\n<ul>\n<li>".repeat(step - 1)
          : "</li>\n</ul>\n".repeat(-step);
      return {
        out: state.out + nesting + (step > 0 ? "\n<ul>\n<li>" : "</li>\n<li>") + entry.text,
        level: entry.level,
      };
    },
    { out: "", level: start },
  );
  return out + "</li>\n</ul>\n".repeat(level - start);
};

/** `org-html-toc`. */
const tableOfContents = (
  depth: number | null,
  info: Info,
  scope: ExportNode | null = null,
): string | null => {
  const entries = collectHeadlines(info, depth, scope).map((node) => ({
    text: tocEntry(node, info),
    level: relativeLevel(node, info),
  }));
  if (entries.length === 0) return null;
  const count = info.scratch.toc;
  const suffix = count === undefined ? "" : `-${count}`;
  info.scratch.toc = (count ?? 0) + 1;
  const toc = `<div id="text-table-of-contents${suffix}" role="doc-toc">${tocText(entries)}</div>\n`;
  if (scope !== null) return toc;
  const tag = isFancy(info) ? "nav" : "div";
  return [
    `<${tag} id="table-of-contents${suffix}" role="doc-toc">\n`,
    `<h${TOPLEVEL_HLEVEL}>${translated("Table of Contents", info)}</h${TOPLEVEL_HLEVEL}>\n`,
    toc,
    `</${tag}>\n`,
  ].join("");
};

interface Listing {
  type: NodeType;
  id: string;
  title: string;
  numberClass: string;
  format: string;
}

const LISTINGS: Record<string, Listing> = {
  listings: {
    type: "src-block",
    id: "list-of-listings",
    title: "List of Listings",
    numberClass: "listing-number",
    format: "Listing %d:",
  },
  tables: {
    type: "table",
    id: "list-of-tables",
    title: "List of Tables",
    numberClass: "table-number",
    format: "Table %d:",
  },
};

/** `org-html-list-of-listings` and `org-html-list-of-tables`: the captioned ones. */
const listOf = (listing: Listing, info: Info): string | null => {
  const entries = mapNodes(info.tree, info).filter(
    (node) => node.type === listing.type && hasCaption(node),
  );
  if (entries.length === 0) return null;
  const items = entries.map((entry, index) => {
    const label = reference(entry, info, true);
    const number = `<span class="${listing.numberClass}">${numbered(listing.format, index + 1, info)}</span>`;
    const text = `${number} ${trim(exportData(getCaption(entry), info))}`;
    return `<li>${label === null ? text : `<a href="#${label}">${text}</a>`}</li>`;
  });
  return [
    `<div id="${listing.id}">\n`,
    `<h${TOPLEVEL_HLEVEL}>${translated(listing.title, info)}</h${TOPLEVEL_HLEVEL}>\n`,
    `<div id="text-${listing.id}">\n<ul>\n${items.join("\n")}\n</ul>\n</div>\n</div>`,
  ].join("");
};

const keywordLine: Transcoder = (node, _contents, info) => {
  if (node.key === "HTML") return node.value;
  if (node.key !== "TOC") return null;
  if (node.value in LISTINGS) return listOf(LISTINGS[node.value], info);
  if (!/\bheadlines\b/i.test(node.value)) return null;
  const depth = /\b[0-9]+\b/.exec(node.value);
  return tableOfContents(
    depth ? Number(depth[0]) : null,
    info,
    /\blocal\b/i.test(node.value) ? node : null,
  );
};

/** `org-html-do-format-code`, without colors: htmlize is an Emacs package. */
const formatBlockCode = (
  code: string,
  references: Map<number, string>,
  retainLabels: boolean,
  firstNumber: number | null,
): string => {
  const width = String(code.split("\n").length + (firstNumber ?? 0)).length;
  return formatCode(
    encode(code),
    (line, number, label) => {
      const numbered =
        number === null
          ? line
          : `<span class="linenr">${" ".repeat(Math.max(width - String(number).length, 0))}${number}: </span>${line}`;
      const labeled = label !== null && retainLabels ? `${numbered} (${label})` : numbered;
      return label === null
        ? labeled
        : `<span id="coderef-${label}" class="coderef-off">${labeled}</span>`;
    },
    firstNumber,
    references,
  );
};

const blockCode = (node: ExportNode, info: Info): string => {
  const { code, references } = unravelCode(node);
  return formatBlockCode(code, references, node.retainLabels, linesBefore(node, info));
};

const lineCount = (text: string): number =>
  text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);

const textareaBlock = (node: ExportNode): string => {
  const { code } = unravelCode(node);
  const attributes = htmlAttributes(node);
  return `<p>\n<textarea cols="${plistGet(attributes, "width") ?? 80}" rows="${plistGet(attributes, "height") ?? lineCount(code)}">\n${code}</textarea>\n</p>`;
};

const withId = (attributes: Plist, id: string | null): Plist =>
  id === null || plistHas(attributes, "id") ? attributes : plistPut(attributes, "id", id);

const exampleBlock: Transcoder = (node, _contents, info) => {
  const attributes = htmlAttributes(node);
  if (plistGet(attributes, "textarea") !== null) return textareaBlock(node);
  const cssClass = plistGet(attributes, "class");
  const classed = plistPut(
    attributes,
    "class",
    cssClass === null ? "example" : `example ${cssClass}`,
  );
  return `<pre${spaced(attributeString(withId(classed, reference(node, info))))}>\n${blockCode(node, info)}</pre>`;
};

const hasCaption = (node: ExportNode): boolean => node.caption.length > 0;

const srcBlock: Transcoder = (node, _contents, info) => {
  if (plistGet(htmlAttributes(node), "textarea") !== null) return textareaBlock(node);
  const id = reference(node, info, true);
  const caption = getCaption(node);
  const label =
    caption.length === 0
      ? ""
      : `<label class="org-src-name"><span class="listing-number">${numbered("Listing %d:", getOrdinal(node, info, [], hasCaption), info)} </span>${trim(exportData(caption, info))}</label>`;
  return `<div class="org-src-container">\n${label}<pre class="src src-${node.key || "nil"}"${id === null ? "" : ` id="${id}"`}>${blockCode(node, info)}</pre>\n</div>`;
};

const fixedWidth: Transcoder = (node) =>
  `<pre class="example">\n${formatBlockCode(removeIndentation(node.value), new Map(), true, null)}</pre>`;

const identified = (node: ExportNode, info: Info, namedOnly: boolean): string =>
  spaced(attributeString(withId(htmlAttributes(node), reference(node, info, namedOnly))));

const specialBlock: Transcoder = (node, contents, info) => {
  const fancy = isFancy(info) && HTML5_ELEMENTS.includes(node.key);
  const attributes = htmlAttributes(node);
  const cssClass = plistGet(attributes, "class");
  const classed = fancy
    ? attributes
    : plistPut(attributes, "class", cssClass === null ? node.key : `${cssClass} ${node.key}`);
  const text = spaced(attributeString(withId(classed, reference(node, info))));
  return fancy
    ? `<${node.key}${text}>\n${contents ?? ""}</${node.key}>`
    : `<div${text}>\n${contents ?? ""}\n</div>`;
};

const verseBlock: Transcoder = (_node, contents, info) => {
  const br = closeTag("br", "", info);
  const lines = (contents ?? "")
    .replace(new RegExp(`(?:${br.replace(/[/]/g, "\\/")})?[ \\t]*\\n`, "g"), `${br}\n`)
    .replace(/^[ \t]+/gm, (blank) => "&#xa0;".repeat(blank.length));
  return `<p class="verse">\n${lines}</p>`;
};

/** `org-html-inline-image-p`: an image, or a link whose description is one image. */
const showsImage = (link: ExportNode): boolean => {
  if (link.children.length === 0) return isInlineImage(link, IMAGE_RULES);
  const parts = link.children.flatMap(flatten);
  return (
    parts.every((part) =>
      part.type === "plain-text"
        ? part.value.trim() === ""
        : part.type === "link" && isInlineImage(part, IMAGE_RULES),
    ) && parts.filter((part) => part.type === "link").length <= 1
  );
};

/** `org-html-standalone-image-p`: a paragraph that holds one image and nothing else. */
const isStandaloneImage = (
  node: ExportNode,
  needsCaption = false,
): boolean => {
  const paragraph = node.type === "link" ? node.parent : node;
  if (paragraph === null || paragraph.type !== "paragraph") return false;
  if (needsCaption && !hasCaption(paragraph)) return false;
  return (
    paragraph.children.every((child) =>
      child.type === "plain-text"
        ? child.value.trim() === ""
        : child.type === "link" && showsImage(child),
    ) && paragraph.children.filter((child) => child.type === "link").length === 1
  );
};

const firstLink = (node: ExportNode, info: Info): ExportNode | undefined =>
  mapNodes(node, info).find((child) => child.type === "link");

const figureNumber = (paragraph: ExportNode, info: Info): number | number[] | null => {
  const link = firstLink(paragraph, info);
  return link === undefined
    ? null
    : getOrdinal(link, info, [], (other) => isStandaloneImage(other, true));
};

/** `org-html--wrap-image`. */
const wrapImage = (
  contents: string,
  info: Info,
  caption: string,
  label: string | null,
): string => {
  const id = label === null ? "" : ` id="${label}"`;
  if (isFancy(info)) {
    return `\n<figure${id}>\n${contents}${isBlank(caption) ? "" : `\n<figcaption>${caption}</figcaption>`}\n</figure>`;
  }
  return `\n<div${id} class="figure">\n<p>${contents}</p>${isBlank(caption) ? "" : `\n<p>${caption}</p>`}\n</div>`;
};

const paragraph: Transcoder = (node, contents, info) => {
  const parent = node.parent;
  if (parent?.type === "item" && previousElement(node, info) === null) {
    const followers = nextElements(node, info).slice(0, 2);
    if (
      followers.length < 2 &&
      (followers.length === 0 || followers[0].type === "plain-list")
    ) {
      return contents;
    }
  }
  if (isStandaloneImage(node)) {
    const raw = exportData(getCaption(node), info);
    const caption = isBlank(raw)
      ? raw
      : `<span class="figure-number">${numbered("Figure %d:", figureNumber(node, info), info)} </span>${raw}`;
    return wrapImage(contents ?? "", info, caption, reference(node, info));
  }
  const extra = parent?.type === "footnote-definition" ? ' class="footpara"' : "";
  return `<p${spaced(attributeString(htmlAttributes(node)))}${extra}>\n${contents ?? ""}</p>`;
};

const plainList: Transcoder = (node, contents) => {
  const tag = { ordered: "ol", unordered: "ul", descriptive: "dl" }[node.listType];
  const attributes = htmlAttributes(node);
  const cssClass = trim(`org-${tag} ${plistGet(attributes, "class") ?? ""}`);
  return `<${tag} ${attributeString(plistPut(attributes, "class", cssClass))}>\n${contents ?? ""}</${tag}>`;
};

const listItem: Transcoder = (node, contents, info) => {
  const tag = node.secondary.length > 0 ? exportData(node.secondary, info) : null;
  return formatListItem(
    contents,
    node.parent?.listType ?? "unordered",
    node.checkbox,
    info,
    tag ?? (node.counter === null ? null : String(node.counter)),
  );
};

const table: Transcoder = (node, contents, info) => {
  if (node.key === "table.el") return null;
  const caption = getCaption(node);
  const attributes = attributeString(
    combinePlists(
      [["id", reference(node, info, true)]],
      isHtml5(info) ? [] : TABLE_ATTRIBUTES,
      htmlAttributes(node),
    ),
  );
  const columns = firstRowCells(node, info)
    .map((cell) =>
      [
        startsColumnGroup(cell, info) ? "\n<colgroup>" : "",
        `\n${closeTag("col", ` class="org-${cellAlignment(cell, info)}"`, info)}`,
        endsColumnGroup(cell) ? "\n</colgroup>" : "",
      ].join(""),
    )
    .join("\n");
  const title =
    caption.length === 0
      ? ""
      : `<caption class="t-above"><span class="table-number">${numbered("Table %d:", getOrdinal(node, info, [], hasCaption), info)}</span> ${exportData(caption, info)}</caption>`;
  return `<table${spaced(attributes)}>\n${title}\n${columns}\n${contents ?? ""}</table>`;
};

const tableRow: Transcoder = (node, contents, info) => {
  if (node.rowType === "rule" || node.parent === null) return null;
  const inHeader = rowGroup(node, info) === 1 && hasHeader(node.parent, info);
  const [open, close] = inHeader
    ? ["<thead>", "\n</thead>"]
    : ["<tbody>", "\n</tbody>"];
  return [
    startsRowGroup(node) ? open : "",
    `\n<tr>${contents ?? ""}\n</tr>`,
    endsRowGroup(node) ? close : "",
  ].join("");
};

const tableCell: Transcoder = (node, contents, info) => {
  const row = node.parent as ExportNode;
  const tableNode = row.parent as ExportNode;
  const attributes = ` class="org-${cellAlignment(node, info)}"`;
  const text = isBlank(contents) ? "&#xa0;" : (contents ?? "");
  return hasHeader(tableNode, info) && rowGroup(row, info) === 1
    ? `\n<th scope="col"${attributes}>${text}</th>`
    : `\n<td${attributes}>${text}</td>`;
};

/** `url-encode-url`, near enough: escapes what a URL cannot hold as it is. */
const encodeUrl = (url: string): string =>
  url.replace(/[^A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/gu, (char) => encodeURIComponent(char));

const orgFileAsHtml = (path: string): string => {
  const match = /^(.+)\.org(?:\.gpg)?$/i.exec(path);
  return match ? `${match[1]}.html` : path;
};

const linkPath = (link: ExportNode): string => {
  if (link.key !== "file") return encodeUrl(`${link.key}:${link.value}`);
  const path = orgFileAsHtml(fileUri(link.value));
  if (link.searchOption === null) return path;
  return link.searchOption.startsWith("#")
    ? `${path}${link.searchOption}`
    : `${path}#MissingReference`;
};

const formatImage = (source: string, attributes: Plist, info: Info): string => {
  const base: Plist = [
    ["src", source],
    ["alt", source.slice(source.lastIndexOf("/") + 1)],
  ];
  const all = /\.svg$/.test(source)
    ? combinePlists(base, [["class", "org-svg"]], attributes, [["fallback", null]])
    : combinePlists(base, attributes);
  return closeTag("img", attributeString(all), info);
};

const linkAttributes = (link: ExportNode, info: Info): Plist => {
  const container =
    link.parent?.type === "link" && showsImage(link) ? link.parent : link;
  const element = parentElement(link);
  return element !== null && firstLink(element, info) === container
    ? htmlAttributes(element)
    : [];
};

const numberText = (number: number | number[] | null): string | null => {
  if (number === null) return null;
  return Array.isArray(number) ? number.join(".") : String(number);
};

const internalLink = (
  link: ExportNode,
  description: string | null,
  attributes: string,
  info: Info,
): string => {
  const destination =
    link.key === "fuzzy" ? resolveFuzzyLink(link, info) : resolveIdLink(link, info);
  if (destination.type === "headline") {
    const number = headlineNumber(destination, info);
    const text =
      description ??
      (number === null ? exportData(destination.secondary, info) : number.join("."));
    return `<a href="#${reference(destination, info)}"${attributes}>${text}</a>`;
  }
  if (
    destination.type === "latex-environment" &&
    isOn(info.options.withLatex) &&
    MATH_ENVIRONMENT.test(destination.value)
  ) {
    return `\\eqref{${reference(destination, info)}}`;
  }
  const number =
    description !== null
      ? null
      : isStandaloneImage(destination, true)
        ? figureNumber(destination, info)
        : getOrdinal(
            destination,
            info,
            [],
            destination.type === "latex-environment"
              ? (node) => MATH_ENVIRONMENT.test(node.value)
              : hasCaption,
          );
  const text = description ?? numberText(number) ?? "No description for this link";
  return `<a href="#${reference(destination, info)}"${attributes}>${text}</a>`;
};

const link: Transcoder = (node, contents, info) => {
  const description = isBlank(contents) ? null : contents;
  const plist = linkAttributes(node, info);
  const attributes = spaced(attributeString(plist));
  if (node.key === "doi") {
    const uri = `https://doi.org/${node.value}`;
    return `<a href="${uri}">${description ?? uri}</a>`;
  }
  if (node.key === "info") {
    return `<a href="${infoUrl(node.value)}">${description ?? node.value}</a>`;
  }
  const path = linkPath(node);
  if (isInlineImage(node, IMAGE_RULES)) return formatImage(path, plist, info);
  if (node.key === "radio") {
    const destination = resolveRadioLink(node, info);
    return destination === null
      ? description
      : `<a href="#${getReference(destination, info)}"${attributes}>${description ?? ""}</a>`;
  }
  if (["custom-id", "fuzzy", "id"].includes(node.key)) {
    return internalLink(node, description, attributes, info);
  }
  if (node.key === "coderef") {
    const fragment = `coderef-${encode(node.value)}`;
    const text = coderefFormat(node.value, description).replace(
      "%s",
      resolveCoderef(node.value, info),
    );
    return `<a href="#${fragment}" class="coderef" onmouseover="CodeHighlightOn(this, '${fragment}');" onmouseout="CodeHighlightOff(this, '${fragment}');"${attributes}>${text}</a>`;
  }
  return `<a href="${encode(path)}"${attributes}>${description ?? encode(path)}</a>`;
};

const footnoteLabel = (label: string | null): string | null =>
  label !== null && label === String(Number(label)) ? null : label;

const footnoteReference: Transcoder = (node, _contents, info) => {
  const previous = previousElement(node, info);
  const number = footnoteNumber(node, info);
  const name = footnoteLabel(node.label) ?? String(number);
  const id = `fnr.${name}${isFirstReference(node, info) ? "" : `.${number}`}`;
  return [
    previous?.type === "footnote-reference" ? "<sup>, </sup>" : "",
    "<sup>",
    anchor(id, String(number), ` class="footref" href="#fn.${name}" role="doc-backlink"`),
    "</sup>",
  ].join("");
};

/** `org-html-footnote-section`. */
const footnoteSection = (info: Info): string => {
  const footnotes = collectFootnotes(info);
  if (footnotes.length === 0) return "";
  const definitions = footnotes.map(({ number, label, definition }) => {
    const name = footnoteLabel(label) ?? String(number);
    const contents = trim(exportData(definition, info));
    const isInline = definition.every(isObject);
    const text = isInline ? `<p class="footpara">${contents}</p>` : contents;
    const backlink = anchor(
      `fn.${name}`,
      String(number),
      ` class="footnum" href="#fnr.${name}" role="doc-backlink"`,
    );
    return `<div class="footdef"><sup>${backlink}</sup> <div class="footpara" role="doc-footnote">${text}</div></div>\n`;
  });
  return `<div id="footnotes">\n<h2 class="footnotes">${translated("Footnotes", info)}: </h2>\n<div id="text-footnotes">\n\n${definitions.join("\n")}\n\n</div>\n</div>`;
};

const latexFragment: Transcoder = (node) => {
  const display = /^\$\$([^]*)\$\$$/.exec(node.value);
  if (display) return `\\[${display[1]}\\]`;
  const inline = /^\$([^]*)\$$/.exec(node.value);
  return inline ? `\\(${inline[1]}\\)` : node.value;
};

const latexEnvironment: Transcoder = (node, _contents, info) => {
  const label = reference(node, info, true);
  const value = removeIndentation(node.value);
  return label === null ? value : value.replace(/^.*/, `$&\n\\label{${label}}`);
};

const planning: Transcoder = (node, _contents, info) => {
  const parts = ["CLOSED", "DEADLINE", "SCHEDULED"]
    .filter((key) => key in node.properties)
    .map(
      (key) =>
        `<span class="timestamp-kwd">${key}:</span> <span class="timestamp">${plainText(node.properties[key], info)}</span> `,
    );
  return `<p><span class="timestamp-wrapper">${trim(parts.join(""))}</span></p>`;
};

// A clock that is still running has no duration, and ox-html writes the
// `nil` it finds in its place.
const clock: Transcoder = (node) =>
  [
    "<p>\n",
    '<span class="timestamp-wrapper">\n',
    `<span class="timestamp-kwd">CLOCK:</span> <span class="timestamp">${node.value}</span>`,
    node.properties.DURATION === undefined
      ? "nil"
      : ` <span class="timestamp">(${node.properties.DURATION})</span>`,
    "\n</span>\n</p>",
  ].join("");

// An empty quote or center block has no contents, and ox-html writes the
// `nil` it is given in their place.
const transcoders: Backend["transcoders"] = {
  bold: markup("<b>", "</b>"),
  italic: markup("<i>", "</i>"),
  underline: markup('<span class="underline">', "</span>"),
  "strike-through": markup("<del>", "</del>"),
  subscript: markup("<sub>", "</sub>"),
  superscript: markup("<sup>", "</sup>"),
  code: verbatim,
  verbatim,
  entity: (node) => entity(node.key)?.html ?? null,
  "export-snippet": (node) => (node.key === "html" ? node.value : null),
  "footnote-reference": footnoteReference,
  "inline-src-block": (node) =>
    `<code class="src src-${node.key}">${encode(node.value)}</code>`,
  "latex-fragment": latexFragment,
  "line-break": (_node, _contents, info) => `${closeTag("br", "", info)}\n`,
  link,
  "radio-target": (node, contents, info) =>
    anchor(reference(node, info), contents ?? "", ""),
  target: (node, _contents, info) => anchor(reference(node, info), "", ""),
  "statistics-cookie": (node) => `<code>${node.value}</code>`,
  timestamp: (node, _contents, info) =>
    `<span class="timestamp-wrapper"><span class="timestamp">${plainText(node.value, info).replace(/--/g, "&#x2013;")}</span></span>`,
  "table-cell": tableCell,
  "table-row": tableRow,
  table,
  headline,
  section,
  paragraph,
  "plain-list": plainList,
  item: listItem,
  keyword: keywordLine,
  "src-block": srcBlock,
  "example-block": exampleBlock,
  "fixed-width": fixedWidth,
  "export-block": (node) => (node.key === "HTML" ? removeIndentation(node.value) : null),
  "center-block": (_node, contents) => `<div class="org-center">\n${contents ?? "nil"}</div>`,
  "quote-block": (node, contents, info) =>
    `<blockquote${identified(node, info, true)}>\n${contents ?? "nil"}</blockquote>`,
  "special-block": specialBlock,
  "verse-block": verseBlock,
  drawer: (_node, contents) => contents,
  "dynamic-block": (_node, contents) => contents,
  "property-drawer": (_node, contents) =>
    isBlank(contents) ? null : `<pre class="example">\n${contents}</pre>`,
  "node-property": (node) => `${node.key}:${node.value === "" ? "" : ` ${node.value}`}`,
  planning,
  clock,
  "horizontal-rule": (_node, _contents, info) => closeTag("hr", "", info),
  "latex-environment": latexEnvironment,
};

/**
 * `org-export-insert-image-links`: a description that is nothing but the
 * address of an image becomes that image.
 */
const insertImageLinks = (tree: ExportNode): void =>
  flatten(tree)
    .filter((node) => node.type === "link" && node.rawValue.trim() !== "")
    .forEach((node) => {
      const [image, ...rest] = parseObjects(node.rawValue, ["link"]);
      if (
        rest.length === 0 &&
        image?.type === "link" &&
        image.end - image.begin === node.rawValue.length &&
        image.format !== "bracket" &&
        IMAGE_RULES.some(([type, path]) => image.linkType === type && path.test(image.path))
      ) {
        adopt(node, [fromObject(image, node.rawValue)]);
      }
    });

/** `org-html-inner-template`: contents, a table of contents before, footnotes after. */
const innerTemplate = (contents: string, info: Info): string => {
  const depth = info.options.withToc;
  const toc = isOn(depth)
    ? (tableOfContents(typeof depth === "number" ? depth : null, info) ?? "")
    : "";
  return toc + contents + footnoteSection(info);
};

/** The back-end that follows ox-html.el. */
export const htmlBackend: Backend = {
  name: "html",
  extension: "html",
  languageId: "html",
  menu: {
    key: "h",
    label: "Export to HTML",
    actions: [
      { key: "H", label: "As HTML buffer", target: "buffer" },
      { key: "h", label: "As HTML file", target: "file" },
      { key: "o", label: "As HTML file and open", target: "open" },
    ],
  },
  options: HTML_OPTIONS,
  transcoders,
  plainText,
  innerTemplate,
  template: pageTemplate,
  filterTree: insertImageLinks,
};
