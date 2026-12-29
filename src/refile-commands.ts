import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { applyResult, commandContext } from "./core-command";
import {
  ArchiveFile,
  DEFAULT_ARCHIVE_LOCATION,
  archiveLocationFor,
  archiveSubtree,
  parseArchiveLocation,
} from "./core/archive";
import { Headline } from "./core/element-types";
import { DEFAULT_TAGS_COLUMN, headlineAt } from "./core/entry";
import {
  RefileOptions,
  TextRange,
  isInsideRange,
  outlineEntries,
  refileInsertion,
  refileRange,
  refileWithinFile,
} from "./core/refile";
import { todoKeywordsOf } from "./core/todo-keywords";
import { abbreviatePath } from "./link-commands";
import { OrgFile, agendaFiles, editFile, orgFile } from "./org-workspace";

/** A refile target given to `org.refile` in place of the picker. */
export interface RefileArgument {
  /** The target file, absolute or relative to the current one; the current file when left out. */
  file?: string;
  /** Titles from a top-level heading down to the target; empty for the top level of the file. */
  path?: string[];
}

interface RefileTarget {
  file: OrgFile;
  path: string[];
  headline: Headline | null;
}

const sameUri = (a: vscode.Uri, b: vscode.Uri): boolean =>
  a.toString() === b.toString();

const fileLabel = (uri: vscode.Uri): string => path.basename(uri.path);

const targetsIn = (file: OrgFile, maxLevel: number): RefileTarget[] => [
  { file, path: [], headline: null },
  ...outlineEntries(
    file.src,
    file.tree,
    todoKeywordsOf(file.settings.todo),
    maxLevel,
  ).map(({ headline, path: titles }) => ({ file, path: titles, headline })),
];

const samePath = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((title, index) => title === b[index]);

/** The target as the file stands now, in case it changed while the picker was open. */
async function currentTarget(
  uri: vscode.Uri,
  titles: string[],
): Promise<RefileTarget | undefined> {
  return targetsIn(await orgFile(uri), Infinity).find((target) =>
    samePath(target.path, titles),
  );
}

async function pickTarget(
  editor: vscode.TextEditor,
  range: TextRange,
): Promise<RefileTarget | undefined> {
  const { document } = editor;
  const config = commandContext(editor).config;
  const current = await orgFile(document.uri);
  const others =
    config.get<string>("refileScope", "agenda") === "agenda"
      ? (await agendaFiles()).filter((file) => !sameUri(file.uri, document.uri))
      : [];
  const maxLevel = config.get<number>("refileMaxLevel", 3);
  const targets = [current, ...others]
    .flatMap((file) => targetsIn(file, maxLevel))
    .filter(
      (target) =>
        !sameUri(target.file.uri, document.uri) ||
        !isInsideRange(range, target.headline),
    );
  const picked = await vscode.window.showQuickPick(
    targets.map((target) => ({
      label: [fileLabel(target.file.uri), ...target.path].join("/"),
      description: sameUri(target.file.uri, document.uri)
        ? undefined
        : vscode.workspace.asRelativePath(target.file.uri),
      target,
    })),
    { placeHolder: "Refile to", matchOnDescription: true },
  );
  return picked && currentTarget(picked.target.file.uri, picked.target.path);
}

const givenTarget = (
  document: vscode.TextDocument,
  { file, path: titles = [] }: RefileArgument,
): Promise<RefileTarget | undefined> =>
  currentTarget(
    file === undefined
      ? document.uri
      : vscode.Uri.file(path.resolve(path.dirname(document.uri.fsPath), file)),
    titles,
  );

/**
 * `org-refile`: moves the subtree at the cursor, or the subtrees in the
 * selection, under a heading picked by outline path from this file and the
 * agenda files.
 */
async function refile(target?: RefileArgument): Promise<boolean> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return false;
  const ctx = commandContext(editor);
  const range = refileRange(ctx.src, ctx.tree, ctx.selection);
  if (range === null) {
    vscode.window.showInformationMessage(
      ctx.selection.start === ctx.selection.end
        ? "No subtree to refile here"
        : "The region is not a run of subtrees",
    );
    return false;
  }
  const chosen = target
    ? await givenTarget(editor.document, target)
    : await pickTarget(editor, range);
  if (chosen === undefined) {
    if (target) vscode.window.showErrorMessage("Refile target not found");
    return false;
  }
  const options: RefileOptions = {
    reversed: ctx.config.get("reverseNoteOrder", false),
    tagsColumn: ctx.config.get("tagsColumn", DEFAULT_TAGS_COLUMN),
  };
  const message = `Refiled to ${[fileLabel(chosen.file.uri), ...chosen.path].join("/")}`;
  if (sameUri(chosen.file.uri, editor.document.uri)) {
    const changes = refileWithinFile(ctx.src, range, chosen.headline, options);
    if (changes === null) {
      vscode.window.showErrorMessage(
        "Cannot refile to position inside the tree or region",
      );
      return false;
    }
    return applyResult(editor, { changes, message });
  }
  const moved = ctx.src.text.slice(range.start, range.end);
  const filed = await editFile(chosen.file.uri, [
    refileInsertion(chosen.file.src, chosen.headline, moved, options),
  ]);
  return filed && applyResult(editor, { changes: [{ ...range, text: "" }], message });
}

const expandHome = (file: string): string =>
  file === "~" || file.startsWith("~/") ? path.join(os.homedir(), file.slice(1)) : file;

const textOf = async (uri: vscode.Uri): Promise<string | null> => {
  const open = vscode.workspace.textDocuments.find((document) =>
    sameUri(document.uri, uri),
  );
  if (open) return open.getText();
  return Promise.resolve(vscode.workspace.fs.readFile(uri)).then(
    (bytes) => Buffer.from(bytes).toString("utf8"),
    () => null,
  );
};

/** Creates the file at `uri`, and the directories above it, when it is not there yet. */
export async function ensureFile(uri: vscode.Uri): Promise<void> {
  if ((await textOf(uri)) !== null) return;
  await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(uri.fsPath)));
  await vscode.workspace.fs.writeFile(uri, new Uint8Array());
}

/**
 * `org-archive-subtree`: moves the entry at the cursor to its archive
 * location, by default the file next to this one with `_archive` added to
 * its name, and records where it came from.
 */
async function archive(): Promise<boolean> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return false;
  const { document } = editor;
  const ctx = commandContext(editor);
  const headline = headlineAt(ctx.src, ctx.tree, ctx.cursor);
  if (headline === null) {
    vscode.window.showInformationMessage("Before first headline");
    return false;
  }
  const location = parseArchiveLocation(
    archiveLocationFor(
      ctx.src,
      ctx.tree,
      ctx.settings,
      headline,
      ctx.config.get("archiveLocation", DEFAULT_ARCHIVE_LOCATION),
    ),
    path.basename(document.uri.fsPath),
  );
  if (location === null) {
    vscode.window.showErrorMessage("Invalid archive location: it needs a `::`");
    return false;
  }
  const sourcePath = document.uri.fsPath;
  const archivePath =
    location.file === null
      ? sourcePath
      : path.resolve(path.dirname(sourcePath), expandHome(location.file));
  const sameFile = archivePath === sourcePath;
  if (!sameFile && document.uri.scheme !== "file") {
    vscode.window.showErrorMessage("Save this file before archiving to another one");
    return false;
  }
  const archiveUri = vscode.Uri.file(archivePath);
  const existing = sameFile ? null : await textOf(archiveUri);
  const archiveFile: ArchiveFile | null = sameFile
    ? null
    : {
        text: existing ?? "",
        isNew: existing === null,
        needsModeLine: !archivePath.endsWith(".org"),
        sourcePath,
      };
  const result = archiveSubtree({
    src: ctx.src,
    tree: ctx.tree,
    settings: ctx.settings,
    cursor: ctx.cursor,
    file: abbreviatePath(sourcePath),
    now: ctx.now,
    location: { ...location, file: sameFile ? null : location.file },
    archive: archiveFile,
    options: { tagsColumn: ctx.config.get("tagsColumn", DEFAULT_TAGS_COLUMN) },
  });
  if (result === null) return false;
  if (result.archive !== null) {
    await ensureFile(archiveUri);
    if (!(await editFile(archiveUri, [result.archive]))) return false;
  }
  return applyResult(editor, {
    changes: result.source,
    cursor: result.cursor,
    message: `Subtree archived in file: ${abbreviatePath(archivePath)}`,
  });
}

export function registerRefile(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("org.refile", (target?: RefileArgument) =>
      refile(target && typeof target === "object" ? target : undefined),
    ),
    vscode.commands.registerCommand("org.archiveSubtree", archive),
  );
}
