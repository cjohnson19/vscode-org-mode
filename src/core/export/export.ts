import { BabelDocument } from "../babel/blocks";
import { Config, TextChange, applyChanges, configOf, shiftOffset } from "../edit";
import { lastTextLine } from "../element-lines";
import { Headline, OrgData, OrgElement } from "../element-types";
import { headlineAt, propertiesOf } from "../entry";
import { configuredTodo, fileSettings } from "../file-settings";
import { matchAll } from "../iterate";
import { radioTargets } from "../object-contents";
import { parseOrg } from "../parse";
import { Source, createSource, lineAt } from "../source";
import { LocalDateTime } from "../timestamp";
import { todoKeywordsOf } from "../todo-keywords";
import { blockChanges, resultChanges } from "./babel";
import { Backend, exportData, ExportError, Info, normalizeString } from "./data";
import { collectNumbering, headlineOffset } from "./headlines";
import { expandMacros } from "./macros";
import {
  CORE_OPTIONS,
  Lisp,
  Options,
  OptionSpec,
  defaultOptions,
  inBufferOptions,
  parseOptionLine,
  subtreeOptions,
} from "./options";
import { normalizeIndentation, pruneTree, removeUninterpreted } from "./prune";
import { SetupReader, setupFileChanges } from "./setup-files";
import { ExportNode, buildTree, flatten, parseSecondary } from "./tree";

export interface ExportSettings {
  /** Leaves out the template around the contents, as BODY-ONLY does. */
  bodyOnly?: boolean;
  /** An offset inside the subtree to export in place of the whole document. */
  subtreeAt?: number | null;
  /** Lines that are folded away, to leave out as VISIBLE-ONLY does: `[from, to)`. */
  hiddenLines?: Array<{ from: number; to: number }>;
  /**
   * Editor settings: `exportAuthor`, `exportEmail`, `exportOptions` and the
   * ones the options of the back-end name.
   */
  config?: Config;
  /** Options above the settings and below the document's own, as EXT-PLIST. */
  options?: Options;
  now?: LocalDateTime;
  file?: { name: string; modified: LocalDateTime | null } | null;
  /** The home directory; without it a path from `~` stays as written. */
  home?: string;
  /** Reads the files `#+SETUPFILE:` lines name; without it the lines do nothing. */
  readSetupFile?: SetupReader;
}

const EPOCH: LocalDateTime = { year: 1970, month: 1, day: 1, hour: 0, minute: 0 };

interface Edited {
  text: string;
  shift: (offset: number) => number;
}

const edit = (text: string, changes: TextChange[]): Edited => ({
  text: applyChanges(text, changes),
  shift: (offset) => shiftOffset(changes, offset),
});

const removeHidden = (text: string, hidden: ExportSettings["hiddenLines"] = []): Edited => {
  const src = createSource(text);
  return edit(
    text,
    hidden.map(({ from, to }) => ({
      start: src.starts[Math.min(from, src.lines.length)],
      end: src.starts[Math.min(to, src.lines.length)],
      text: "",
    })),
  );
};

const commentedTrees = (element: OrgElement): OrgElement[] => {
  if (element.type === "headline" && element.commented) return [element];
  return element.type === "headline" || element.type === "org-data"
    ? element.children.flatMap(commentedTrees)
    : [];
};

/** `org-export--delete-comment-trees`. */
const removeCommentTrees = (text: string, tree: OrgData): Edited =>
  edit(
    text,
    commentedTrees(tree).map(({ begin, end }) => ({ start: begin, end, text: "" })),
  );

/** Where `org-end-of-meta-data` leaves point: after planning and properties. */
const afterMetaData = (src: Source, headline: Headline): number => {
  const section = headline.children[0]?.type === "section" ? headline.children[0] : null;
  const [first, second] = section?.children ?? [];
  const meta = [
    ...(first?.type === "planning" || first?.type === "property-drawer" ? [first] : []),
    ...(first?.type === "planning" && second?.type === "property-drawer" ? [second] : []),
  ];
  const last = meta[meta.length - 1];
  return src.starts[
    last === undefined ? lineAt(src, headline.begin) + 1 : lastTextLine(src, last) + 1
  ];
};

/**
 * What `org-export-as` narrows to for a subtree: its contents, without the
 * newline before the next heading that `org-narrow-to-subtree` leaves out.
 */
const subtreeText = (src: Source, headline: Headline): string => {
  const end = headline.end === src.text.length ? headline.end : headline.end - 1;
  return src.text.slice(Math.min(afterMetaData(src, headline), end), end);
};

const configuredOptions = (config: Config, specs: OptionSpec[]): Options => {
  const author = config.get("exportAuthor", "");
  return {
    ...specs.reduce<Options>((acc, spec) => {
      const value =
        spec.setting === undefined
          ? undefined
          : config.get<Lisp | null | undefined>(spec.setting, undefined);
      return value === undefined ? acc : { ...acc, [spec.property]: value };
    }, {}),
    ...(author === "" ? {} : { author }),
    email: config.get("exportEmail", ""),
    ...parseOptionLine(config.get("exportOptions", ""), specs),
  };
};

const upperKeys = (headline: Headline): Record<string, string> =>
  propertiesOf(headline).reduce<Record<string, string>>(
    (acc, { key, value }) => ({ ...acc, [key.toUpperCase()]: value }),
    {},
  );

const parsedKeywords = (
  options: Options,
  specs: OptionSpec[],
  links: Record<string, string>,
): Record<string, ExportNode[]> =>
  specs
    .filter((spec) => spec.behavior === "parse")
    .reduce<Record<string, ExportNode[]>>((acc, { property }) => {
      const value = options[property];
      if (typeof value !== "string" || property in acc) return acc;
      const nodes = parseSecondary(value, "keyword", { linkAbbreviations: links });
      nodes.flatMap(flatten).forEach((node) => {
        if (node.type === "plain-text") node.value = node.value.replace(/\n/g, " ");
      });
      return { ...acc, [property]: nodes };
    }, {});

/**
 * `org-export-as`: `text` exported by `backend`, with the line ends of Unix
 * as Emacs reads any file. Throws an `ExportError` for what Org aborts an
 * export over, such as a link that leads nowhere.
 */
export function exportAs(
  text: string,
  backend: Backend,
  settings: ExportSettings = {},
): string {
  const config = settings.config ?? configOf();
  const parse = (source: string): OrgData =>
    parseOrg(source, { todoKeywords: todoKeywordsOf(configuredTodo(config)) });
  const specs = [...backend.options, ...CORE_OPTIONS];
  const now = settings.now ?? EPOCH;
  const file = settings.file ?? null;

  const unix = edit(
    text,
    matchAll(/\r\n/g, text).map(({ index }) => ({ start: index, end: index + 1, text: "" })),
  );
  const visible = removeHidden(unix.text, settings.hiddenLines);
  const uncommented = removeCommentTrees(visible.text, parse(visible.text));
  const configured = edit(
    uncommented.text,
    settings.readSetupFile
      ? setupFileChanges(uncommented.text, parse, settings.readSetupFile)
      : [],
  );
  const expanded = expandMacros(configured.text, {
    now,
    file,
    parse,
    parsedKeywords: specs.flatMap((spec) =>
      spec.behavior === "parse" && spec.keyword ? [spec.keyword] : [],
    ),
  });

  const babelDocument = (source: string): BabelDocument => {
    const tree = parse(source);
    return { src: createSource(source), tree, settings: fileSettings(tree, config), config };
  };
  const cleaned = edit(expanded.text, resultChanges(babelDocument(expanded.text)));
  const evaluated = edit(cleaned.text, blockChanges(babelDocument(cleaned.text)));

  const whole = babelDocument(evaluated.text);
  const fileWide = whole.settings;
  const subtree =
    settings.subtreeAt === undefined || settings.subtreeAt === null
      ? null
      : headlineAt(
          whole.src,
          whole.tree,
          [unix, visible, uncommented, configured, expanded, cleaned, evaluated].reduce(
            (offset, { shift }) => shift(offset),
            settings.subtreeAt,
          ),
        );
  if (settings.subtreeAt !== undefined && settings.subtreeAt !== null && !subtree) {
    throw new ExportError("Before first headline");
  }
  const options: Options = {
    ...defaultOptions(specs),
    ...configuredOptions(config, specs),
    ...settings.options,
    ...inBufferOptions(fileWide.keywords, specs),
    ...(subtree ? subtreeOptions(upperKeys(subtree), subtree.rawValue, specs) : {}),
  };

  const region = subtree ? subtreeText(whole.src, subtree) : evaluated.text;
  const src = subtree ? createSource(region) : whole.src;
  const parsed = subtree
    ? parseOrg(region, { todoKeywords: todoKeywordsOf(fileWide.todo) })
    : whole.tree;
  const tree = buildTree(src, parsed, fileWide.links, radioTargets(whole.src, whole.tree));

  const info: Info = {
    backend,
    options,
    tree,
    parsed: parsedKeywords(options, specs, fileWide.links),
    ignored: new Set(),
    headlineOffset: 0,
    numbering: new Map(),
    exported: new Map(),
    references: new Map(),
    definitions: new Map(),
    todo: fileWide.todo,
    bodyOnly: settings.bodyOnly ?? false,
    file,
    now,
    home: settings.home ?? null,
    scratch: {},
  };
  if (subtree) {
    flatten(buildTree(whole.src, whole.tree, fileWide.links))
      .filter((node) => node.type === "footnote-definition" && node.label !== null)
      .forEach((node) => info.definitions.set(node.label ?? "", node));
  }

  pruneTree(tree, info);
  removeUninterpreted(tree, info);
  backend.filterTree?.(tree, info);
  normalizeIndentation(tree);
  info.headlineOffset = headlineOffset(tree, info);
  info.numbering = collectNumbering(tree, info);

  const body = normalizeString(exportData(tree, info));
  const inner = backend.innerTemplate ? backend.innerTemplate(body, info) : body;
  const output =
    info.bodyOnly || !backend.template ? inner : backend.template(inner, info);
  return backend.finalOutput ? backend.finalOutput(output, info) : output;
}

/**
 * `org-export-output-file-name`, without its extension: the name that
 * EXPORT_FILE_NAME gives the subtree at `subtreeAt` or the whole file, or
 * null when the file is to be named after the one it is exported from.
 */
export function exportFileName(
  text: string,
  subtreeAt: number | null = null,
  config: Config = configOf(),
): string | null {
  const tree = parseOrg(text, { todoKeywords: todoKeywordsOf(configuredTodo(config)) });
  const headline =
    subtreeAt === null ? null : headlineAt(createSource(text), tree, subtreeAt);
  const name =
    (headline && upperKeys(headline).EXPORT_FILE_NAME) ||
    fileSettings(tree, config).keywords.EXPORT_FILE_NAME?.[0];
  return name ? name.replace(/\.[^./\\]*$/, "") : null;
}
