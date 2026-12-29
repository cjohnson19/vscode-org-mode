import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { Backend, BackendAction, ExportError } from "./core/export/data";
import { ExportSettings, exportAs, exportFileName } from "./core/export/export";
import { htmlBackend } from "./core/export/html";
import { SetupReader } from "./core/export/setup-files";
import { localDateTime } from "./core/timestamp";
import { editorConfig } from "./org-document";

/** The back-ends the dispatcher offers; a new one only has to be added here. */
const BACKENDS: Backend[] = [htmlBackend];

/** The scope toggles of the dispatcher, as in `org-export-dispatch`. */
export interface ExportScope {
  bodyOnly?: boolean;
  subtree?: boolean;
  visibleOnly?: boolean;
}

/**
 * The lines folded away in `editor`, as `[from, to)`. VS Code only tells
 * which lines of the viewport are shown, so folds scrolled out of view are
 * not seen.
 */
const hiddenLines = (editor: vscode.TextEditor): ExportSettings["hiddenLines"] =>
  editor.visibleRanges.slice(1).map((range, index) => ({
    from: editor.visibleRanges[index].end.line + 1,
    to: range.start.line,
  }));

const expandHome = (name: string): string =>
  name.startsWith("~/") ? path.join(os.homedir(), name.slice(2)) : name;

/** Reads `#+SETUPFILE:` files from disk; one given by URL is not fetched. */
const setupReader =
  (document: vscode.TextDocument): SetupReader =>
  (name, relativeTo) => {
    const from = relativeTo ?? (document.isUntitled ? null : document.uri.fsPath);
    const expanded = expandHome(name);
    if (from === null && !path.isAbsolute(expanded)) return null;
    const resolved = path.resolve(from === null ? "" : path.dirname(from), expanded);
    try {
      return { path: resolved, text: fs.readFileSync(resolved, "utf8") };
    } catch {
      return null;
    }
  };

async function modifiedAt(uri: vscode.Uri): Promise<Date | null> {
  if (uri.scheme !== "file") return null;
  return Promise.resolve(vscode.workspace.fs.stat(uri)).then(
    (stat) => new Date(stat.mtime),
    () => null,
  );
}

async function settingsOf(
  editor: vscode.TextEditor,
  scope: ExportScope,
): Promise<ExportSettings> {
  const { document, selection } = editor;
  const modified = await modifiedAt(document.uri);
  return {
    bodyOnly: scope.bodyOnly ?? false,
    subtreeAt: scope.subtree ? document.offsetAt(selection.active) : null,
    hiddenLines: scope.visibleOnly ? hiddenLines(editor) : [],
    config: editorConfig(document.uri),
    now: localDateTime(new Date()),
    readSetupFile: setupReader(document),
    file: document.isUntitled
      ? null
      : {
          name: path.basename(document.uri.fsPath),
          modified: modified && localDateTime(modified),
        },
  };
}

/** Where the export of `document` goes: beside it, or where the user says for an unsaved one. */
async function outputUri(
  document: vscode.TextDocument,
  backend: Backend,
  settings: ExportSettings,
): Promise<vscode.Uri | undefined> {
  const named = exportFileName(document.getText(), settings.subtreeAt, settings.config);
  if (document.isUntitled && (named === null || !path.isAbsolute(named))) {
    return vscode.window.showSaveDialog({
      filters: { [backend.name.toUpperCase()]: [backend.extension] },
    });
  }
  const directory = path.dirname(document.uri.fsPath);
  const base = named ?? path.basename(document.uri.fsPath, path.extname(document.uri.fsPath));
  return vscode.Uri.file(path.resolve(directory, `${base}.${backend.extension}`));
}

/**
 * Exports the document of `editor` and puts the result where `target` says.
 * Returns the text for a new editor and the path of the file otherwise;
 * undefined when Org would abort the export, after saying why.
 */
export async function runExport(
  editor: vscode.TextEditor,
  backend: Backend,
  target: BackendAction["target"],
  scope: ExportScope = {},
): Promise<string | undefined> {
  const settings = await settingsOf(editor, scope);
  try {
    const output = exportAs(editor.document.getText(), backend, settings);
    if (target === "buffer") {
      const document = await vscode.workspace.openTextDocument({
        language: backend.languageId,
        content: output,
      });
      await vscode.window.showTextDocument(document, vscode.ViewColumn.Beside);
      return output;
    }
    const uri = await outputUri(editor.document, backend, settings);
    if (uri === undefined) return undefined;
    await vscode.workspace.fs.writeFile(uri, Buffer.from(output, "utf8"));
    vscode.window.setStatusBarMessage(`Wrote ${uri.fsPath}`, 5000);
    if (target === "open") await vscode.env.openExternal(uri);
    return uri.fsPath;
  } catch (error) {
    if (!(error instanceof ExportError)) throw error;
    vscode.window.showErrorMessage(error.message);
    return undefined;
  }
}

interface DispatchItem extends vscode.QuickPickItem {
  /** The keys that choose the item when typed, as in Org's dispatcher. */
  keys?: string;
  toggle?: keyof ExportScope;
  run?: { backend: Backend; action: BackendAction };
}

const TOGGLES: Array<{ toggle: keyof ExportScope; label: string; key: string }> = [
  { toggle: "bodyOnly", label: "Body only", key: "C-b" },
  { toggle: "subtree", label: "Export scope: subtree", key: "C-s" },
  { toggle: "visibleOnly", label: "Visible only", key: "C-v" },
];

const dispatchItems = (scope: ExportScope): DispatchItem[] => [
  ...BACKENDS.flatMap((backend) =>
    backend.menu.actions.map(
      (action): DispatchItem => ({
        label: `${backend.menu.key} ${action.key}`,
        description: action.label,
        detail: backend.menu.label,
        keys: backend.menu.key + action.key,
        run: { backend, action },
      }),
    ),
  ),
  ...TOGGLES.map(
    ({ toggle, label, key }): DispatchItem => ({
      label: `${scope[toggle] ? "$(check)" : "$(circle-large-outline)"} ${label}`,
      description: `${scope[toggle] ? "on" : "off"} (${key} in Org)`,
      toggle,
    }),
  ),
];

/**
 * `org-export-dispatch` as a quick pick. Typing the keys of an action, such
 * as `ho`, runs it at once; choosing a toggle flips it and keeps the pick
 * open.
 */
function dispatch(editor: vscode.TextEditor): Promise<string | undefined> {
  return new Promise((resolve) => {
    const pick = vscode.window.createQuickPick<DispatchItem>();
    const state: { scope: ExportScope; chosen?: DispatchItem["run"] } = { scope: {} };
    const choose = (item: DispatchItem | undefined) => {
      if (item?.toggle) {
        state.scope = { ...state.scope, [item.toggle]: !state.scope[item.toggle] };
        pick.value = "";
        pick.items = dispatchItems(state.scope);
      } else if (item?.run) {
        state.chosen = item.run;
        pick.hide();
      }
    };
    pick.title = "Org Export";
    pick.placeholder = "Type the keys of an export, or choose one";
    pick.matchOnDescription = true;
    pick.items = dispatchItems(state.scope);
    pick.onDidChangeValue((value) =>
      choose(pick.items.find((item) => item.keys === value)),
    );
    pick.onDidAccept(() => choose(pick.selectedItems[0]));
    pick.onDidHide(() => {
      pick.dispose();
      resolve(
        state.chosen &&
          runExport(editor, state.chosen.backend, state.chosen.action.target, state.scope),
      );
    });
    pick.show();
  });
}

const COMMANDS: Array<{ id: string; target: BackendAction["target"] }> = [
  { id: "org.exportHtmlToBuffer", target: "buffer" },
  { id: "org.exportHtmlToFile", target: "file" },
  { id: "org.exportHtmlToFileAndOpen", target: "open" },
];

const inActiveEditor =
  <T>(run: (editor: vscode.TextEditor) => Promise<T>) =>
  async (): Promise<T | undefined> => {
    const editor = vscode.window.activeTextEditor;
    return editor ? run(editor) : undefined;
  };

export function registerExport(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("org.exportDispatch", inActiveEditor(dispatch)),
    ...COMMANDS.map(({ id, target }) =>
      vscode.commands.registerCommand(id, (scope: ExportScope = {}) =>
        inActiveEditor((editor) => runExport(editor, htmlBackend, target, scope))(),
      ),
    ),
  );
}
