import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { asciiBackend } from "./core/export/ascii";
import { Backend, BackendAction, ExportError } from "./core/export/data";
import { ExportSettings, exportAs, exportFileName } from "./core/export/export";
import { htmlBackend } from "./core/export/html";
import { mdBackend } from "./core/export/md";
import { Options } from "./core/export/options";
import { SetupReader } from "./core/export/setup-files";
import { localDateTime } from "./core/timestamp";
import { editorConfig } from "./org-document";

/** The back-ends the dispatcher offers; a new one only has to be added here. */
const BACKENDS: Backend[] = [htmlBackend, mdBackend, asciiBackend];

/** The scope toggles of the dispatcher, as in `org-export-dispatch`. */
export interface ExportScope {
  bodyOnly?: boolean;
  subtree?: boolean;
  visibleOnly?: boolean;
}

/** What a plain text command takes besides the scope: `ascii`, `latin1` or `utf-8`. */
interface TextScope extends ExportScope {
  charset?: string;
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
  options: Options,
): Promise<ExportSettings> {
  const { document, selection } = editor;
  const modified = await modifiedAt(document.uri);
  return {
    bodyOnly: scope.bodyOnly ?? false,
    subtreeAt: scope.subtree ? document.offsetAt(selection.active) : null,
    hiddenLines: scope.visibleOnly ? hiddenLines(editor) : [],
    config: editorConfig(document.uri),
    options,
    now: localDateTime(new Date()),
    home: os.homedir(),
    readSetupFile: setupReader(document),
    file: document.isUntitled
      ? null
      : {
          name: path.basename(document.uri.fsPath),
          modified: modified && localDateTime(modified),
        },
  };
}

/** `file-equal-p`: true for two names of one file on disk. */
const isSameFile = (a: string, b: string): boolean => {
  const [first, second] = [a, b].map((name) => fs.statSync(name, { throwIfNoEntry: false }));
  return (
    first !== undefined &&
    second !== undefined &&
    first.dev === second.dev &&
    first.ino === second.ino
  );
};

/**
 * Where the export of `document` goes: beside it, or where the user says for an
 * unsaved one. An export never replaces the file it comes from: its name gets
 * the extension a second time.
 */
async function outputUri(
  document: vscode.TextDocument,
  backend: Backend,
  settings: ExportSettings,
): Promise<vscode.Uri | undefined> {
  const given = exportFileName(document.getText(), settings.subtreeAt, settings.config);
  const named = given === null ? null : expandHome(given);
  if (document.isUntitled && (named === null || !path.isAbsolute(named))) {
    return vscode.window.showSaveDialog({
      filters: { [backend.name.toUpperCase()]: [backend.extension] },
    });
  }
  const directory = path.dirname(document.uri.fsPath);
  const base = named ?? path.basename(document.uri.fsPath, path.extname(document.uri.fsPath));
  const output = path.resolve(directory, `${base}.${backend.extension}`);
  return vscode.Uri.file(
    isSameFile(output, document.uri.fsPath) ? `${output}.${backend.extension}` : output,
  );
}

/** Shows a written file: a page in the browser, text in an editor as `org-open-file` does. */
const openResult = (uri: vscode.Uri, backend: Backend): Thenable<unknown> =>
  backend.languageId === "html"
    ? vscode.env.openExternal(uri)
    : vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.Beside });

/**
 * Exports the document of `editor` and puts the result where `target` says.
 * `options` are those of the dispatcher entry, above the settings. Returns
 * the text for a new editor and the path of the file otherwise; undefined
 * when Org would abort the export, after saying why.
 */
export async function runExport(
  editor: vscode.TextEditor,
  backend: Backend,
  target: BackendAction["target"],
  scope: ExportScope = {},
  options: Options = {},
): Promise<string | undefined> {
  const settings = await settingsOf(editor, scope, options);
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
    if (target === "open") await openResult(uri, backend);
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

const runItem = (
  editor: vscode.TextEditor,
  { backend, action }: NonNullable<DispatchItem["run"]>,
  scope: ExportScope,
): Promise<string | undefined> =>
  runExport(editor, backend, action.target, scope, action.options);

/** What the dispatcher takes when called with its answer: the keys of an entry and the scope. */
interface DispatchRequest extends ExportScope {
  keys?: string;
}

/**
 * `org-export-dispatch` as a quick pick. Typing the keys of an action, such
 * as `ho`, runs it at once; choosing a toggle flips it and keeps the pick
 * open. Called with `keys`, as from a key binding, it runs that entry
 * without asking.
 */
function dispatch(
  editor: vscode.TextEditor,
  { keys, ...scope }: DispatchRequest = {},
): Promise<string | undefined> {
  if (keys !== undefined) {
    const entry = dispatchItems(scope).find((item) => item.keys === keys)?.run;
    return entry ? runItem(editor, entry, scope) : Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const pick = vscode.window.createQuickPick<DispatchItem>();
    const state: { scope: ExportScope; chosen?: DispatchItem["run"] } = { scope };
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
      resolve(state.chosen && runItem(editor, state.chosen, state.scope));
    });
    pick.show();
  });
}

interface ExportCommand {
  id: string;
  backend: Backend;
  target: BackendAction["target"];
}

const COMMANDS: ExportCommand[] = [
  { id: "org.exportHtmlToBuffer", backend: htmlBackend, target: "buffer" },
  { id: "org.exportHtmlToFile", backend: htmlBackend, target: "file" },
  { id: "org.exportHtmlToFileAndOpen", backend: htmlBackend, target: "open" },
  { id: "org.exportMarkdownToBuffer", backend: mdBackend, target: "buffer" },
  { id: "org.exportMarkdownToFile", backend: mdBackend, target: "file" },
  { id: "org.exportMarkdownToFileAndOpen", backend: mdBackend, target: "open" },
  { id: "org.exportAsciiToBuffer", backend: asciiBackend, target: "buffer" },
  { id: "org.exportAsciiToFile", backend: asciiBackend, target: "file" },
];

/** The charset a plain text command was called with; without one the setting decides. */
const charsetOption = ({ charset }: TextScope): Options =>
  charset === undefined ? {} : { asciiCharset: charset };

const inActiveEditor =
  <T>(run: (editor: vscode.TextEditor) => Promise<T>) =>
  async (): Promise<T | undefined> => {
    const editor = vscode.window.activeTextEditor;
    return editor ? run(editor) : undefined;
  };

export function registerExport(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("org.exportDispatch", (request?: DispatchRequest) =>
      inActiveEditor((editor) => dispatch(editor, request))(),
    ),
    ...COMMANDS.map(({ id, backend, target }) =>
      vscode.commands.registerCommand(id, (scope: TextScope = {}) =>
        inActiveEditor((editor) =>
          runExport(editor, backend, target, scope, charsetOption(scope)),
        )(),
      ),
    ),
  );
}
