import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { TextChange } from "./core/edit";
import { ParsedDocument, editorConfig, parseText, parsedDocument } from "./org-document";

/** An Org file as the features that work across files read it. */
export interface OrgFile extends ParsedDocument {
  uri: vscode.Uri;
}

interface CacheEntry {
  mtime: number;
  file: OrgFile;
}

const cache = new Map<string, CacheEntry>();

const openDocument = (uri: vscode.Uri): vscode.TextDocument | undefined =>
  vscode.workspace.textDocuments.find(
    (document) => document.uri.toString() === uri.toString(),
  );

/** The parse of the file at `uri`: its open document when there is one, else what is on disk. */
export async function orgFile(uri: vscode.Uri): Promise<OrgFile> {
  const open = openDocument(uri);
  if (open) return { uri, ...parsedDocument(open) };
  const { mtime } = await vscode.workspace.fs.stat(uri);
  const cached = cache.get(uri.toString());
  if (cached?.mtime === mtime) return cached.file;
  const bytes = await vscode.workspace.fs.readFile(uri);
  const file = {
    uri,
    ...parseText(Buffer.from(bytes).toString("utf8"), editorConfig(uri), uri),
  };
  cache.set(uri.toString(), { mtime, file });
  return file;
}

export const expandHome = (entry: string): string =>
  entry === "~" || entry.startsWith("~/") ? path.join(os.homedir(), entry.slice(1)) : entry;

const EXCLUDED = "**/node_modules/**";

async function entryUris(entry: string): Promise<vscode.Uri[]> {
  const expanded = expandHome(entry);
  if (!path.isAbsolute(expanded)) {
    return vscode.workspace.findFiles(expanded, EXCLUDED);
  }
  const uri = vscode.Uri.file(expanded);
  const stat = await Promise.resolve(vscode.workspace.fs.stat(uri)).catch(() => undefined);
  if (stat === undefined) return [];
  if (stat.type & vscode.FileType.Directory) {
    return vscode.workspace.findFiles(new vscode.RelativePattern(uri, "*.org"));
  }
  return [uri];
}

const byPath = (a: vscode.Uri, b: vscode.Uri): number =>
  a.fsPath.localeCompare(b.fsPath);

/**
 * The files `org.agendaFiles` names, in the order of its entries: absolute
 * files, directories (their .org files, as in Org) and glob patterns relative
 * to the workspace folders. An entry that starts with `!` takes files out.
 */
export async function agendaFileUris(): Promise<vscode.Uri[]> {
  const entries = editorConfig().get<string[]>("agendaFiles", ["**/*.org"]);
  const urisOf = async (wanted: string[]): Promise<vscode.Uri[]> =>
    (await Promise.all(wanted.map(entryUris))).flatMap((uris) =>
      [...uris].sort(byPath),
    );
  const excluded = new Set(
    (
      await urisOf(
        entries
          .filter((entry) => entry.startsWith("!"))
          .map((entry) => entry.slice(1)),
      )
    ).map(String),
  );
  const found = await urisOf(entries.filter((entry) => !entry.startsWith("!")));
  const unique = new Map(found.map((uri): [string, vscode.Uri] => [uri.toString(), uri]));
  return [...unique.values()].filter((uri) => !excluded.has(uri.toString()));
}

export async function agendaFiles(): Promise<OrgFile[]> {
  return Promise.all((await agendaFileUris()).map(orgFile));
}

/**
 * Applies `changes` to the file at `uri`, open or not. A file that had no
 * unsaved changes is saved afterwards, so edits made from elsewhere (the
 * agenda, capture, refile) do not leave hidden dirty documents behind.
 */
export async function editFile(uri: vscode.Uri, changes: TextChange[]): Promise<boolean> {
  if (changes.length === 0) return true;
  const document = await vscode.workspace.openTextDocument(uri);
  const wasDirty = document.isDirty;
  const edit = new vscode.WorkspaceEdit();
  changes.forEach((change) =>
    edit.replace(
      uri,
      new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)),
      change.text,
    ),
  );
  const applied = await vscode.workspace.applyEdit(edit);
  if (applied && !wasDirty) await document.save();
  return applied;
}
