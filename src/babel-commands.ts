import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import {
  BabelHost,
  TemporaryDirectory,
  evaluateBlock,
  failureOf,
  insertEvaluation,
  nodeHost,
} from "./babel-run";
import { applyResult, commandContext, runCoreCommand } from "./core-command";
import {
  BabelDocument,
  BlockInfo,
  blockInfo,
  srcBlockAt,
  srcBlocks,
} from "./core/babel/blocks";
import {
  EditableBlock,
  blockOffset,
  bodyRange,
  editContents,
  editLanguage,
  editSelection,
  editableBlockAt,
  writeBack,
} from "./core/babel/edit-special";
import {
  STRUCTURE_TEMPLATES,
  demarcateBlock,
  demarcateNeedsLanguage,
  insertStructureTemplate,
  removeResultAtPoint,
} from "./core/babel/structure";
import { TangledFile, tangle } from "./core/babel/tangle";
import { TextChange } from "./core/edit";
import { SrcBlock } from "./core/element-types";
import { headlineAt } from "./core/entry";
import { editorConfig, parsedDocument } from "./org-document";
import { editFile } from "./org-workspace";
import { pickByKey } from "./pick-by-key";

const temporary = new TemporaryDirectory();

const confirmWithUser = async (prompt: string): Promise<boolean> =>
  (await vscode.window.showWarningMessage(prompt.trim(), { modal: true }, "Yes")) === "Yes";

let host: BabelHost = nodeHost(temporary, confirmWithUser);

/** Replaces what asks for confirmation and runs programs, for tests; returns what was there. */
export function setBabelHost(replacement: BabelHost): BabelHost {
  const previous = host;
  host = replacement;
  return previous;
}

let channel: vscode.OutputChannel | undefined;

const errorChannel = (): vscode.OutputChannel => {
  channel = channel ?? vscode.window.createOutputChannel("Org Babel");
  return channel;
};

const babelDocument = (document: vscode.TextDocument): BabelDocument => ({
  ...parsedDocument(document),
  config: editorConfig(document.uri),
});

/** The directory blocks of `document` run in: its own, else the workspace's, else home. */
const directoryOf = (document: vscode.TextDocument): string => {
  if (document.uri.scheme === "file") return path.dirname(document.uri.fsPath);
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
};

const say = (message: string): void => {
  vscode.window.setStatusBarMessage(message, 5000);
};

const reportError = (error: unknown): void => {
  void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
};

/**
 * The block a finished run belongs to in the document as it is now: the
 * same one when nothing changed, else the block of the same name, or the
 * nearest one with the same language and code.
 */
const sameBlock = (doc: BabelDocument, ran: BlockInfo): BlockInfo | undefined => {
  const candidates = srcBlocks(doc.tree)
    .map((block) => blockInfo(doc, block))
    .filter((info) =>
      ran.name === null
        ? info.name === null && info.language === ran.language && info.body === ran.body
        : info.name === ran.name,
    );
  const distance = (info: BlockInfo): number => Math.abs(info.block.begin - ran.block.begin);
  return [...candidates].sort((a, b) => distance(a) - distance(b))[0];
};

const applyChanges = async (
  document: vscode.TextDocument,
  result: { changes: TextChange[]; message: string },
): Promise<boolean> => {
  const editor = vscode.window.visibleTextEditors.find(
    (candidate) => candidate.document === document,
  );
  if (editor) return applyResult(editor, result);
  say(result.message);
  return editFile(document.uri, result.changes);
};

/**
 * `org-babel-execute-src-block` for one block of `document`: asks first
 * when Org would, runs it, and writes the result under it.
 */
async function executeBlock(document: vscode.TextDocument, block: SrcBlock): Promise<boolean> {
  const doc = babelDocument(document);
  const info = blockInfo(doc, block);
  const orgDirectory = directoryOf(document);
  try {
    const evaluation = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: `Executing ${info.language ?? ""} code block${info.name ? ` (${info.name})` : ""}...`,
      },
      () => evaluateBlock(doc, info, host, orgDirectory),
    );
    if (evaluation.outcome !== "ran") {
      say(evaluation.message);
      return false;
    }
    const failure = failureOf(evaluation.output);
    if (failure !== null) {
      const errors = errorChannel();
      errors.append(evaluation.output.stderr);
      errors.appendLine(`[ ${failure} ]`);
      errors.show(true);
    }
    const now = babelDocument(document);
    const target = sameBlock(now, info);
    if (target === undefined) {
      void vscode.window.showWarningMessage(
        "The code block changed while it was running; its result was not inserted.",
      );
      return false;
    }
    const finished = insertEvaluation(
      now,
      target,
      evaluation.value,
      evaluation.directory,
      orgDirectory,
    );
    return applyChanges(document, {
      changes: finished.changes,
      message: failure ?? finished.message,
    });
  } catch (error) {
    reportError(error);
    return false;
  }
}

/**
 * Runs the source block the cursor is on. False when the cursor is not on
 * one, so a key shared with other commands can go on to the next.
 */
export async function executeSrcBlockAtCursor(editor: vscode.TextEditor): Promise<boolean> {
  const { src, tree, cursor } = commandContext(editor);
  const block = srcBlockAt(src, tree, cursor);
  if (block === null) return false;
  await executeBlock(editor.document, block);
  return true;
}

/**
 * Runs, one after another, the blocks of `document` that start in [from, to).
 * Results written on the way move the blocks after them, so each is looked
 * up again by its place in the list.
 */
async function executeBlocksIn(
  document: vscode.TextDocument,
  from: number,
  to: number,
): Promise<void> {
  const length = document.getText().length;
  const inRange = (): SrcBlock[] => {
    const end = to + document.getText().length - length;
    return srcBlocks(parsedDocument(document).tree).filter(
      (block) => block.language !== null && block.begin >= from && block.begin < end,
    );
  };
  await inRange().reduce<Promise<void>>(
    (earlier, _block, index) =>
      earlier.then(async () => {
        const block = inRange()[index];
        if (block !== undefined) await executeBlock(document, block);
      }),
    Promise.resolve(),
  );
}

async function executeBuffer(editor: vscode.TextEditor): Promise<void> {
  await executeBlocksIn(editor.document, 0, editor.document.getText().length + 1);
}

async function executeSubtree(editor: vscode.TextEditor): Promise<void> {
  const { src, tree, cursor } = commandContext(editor);
  const headline = headlineAt(src, tree, cursor);
  if (headline === null) return executeBuffer(editor);
  await executeBlocksIn(editor.document, headline.begin, headline.end);
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

async function writeTangled(base: vscode.Uri, file: TangledFile): Promise<void> {
  const uri = base.with({ path: file.path });
  if (file.makeDirectory) {
    await vscode.workspace.fs.createDirectory(uri.with({ path: path.posix.dirname(file.path) }));
  }
  const bytes = Buffer.from(file.text, "utf8");
  const existing = await Promise.resolve(vscode.workspace.fs.readFile(uri)).catch(() => undefined);
  if (existing === undefined || !sameBytes(existing, bytes)) {
    await vscode.workspace.fs.writeFile(uri, bytes);
  }
  if (file.mode !== null && uri.scheme === "file") fs.chmodSync(uri.fsPath, file.mode);
}

/** `org-babel-tangle`: writes the document's source blocks to the files they name. */
async function tangleDocument(editor: vscode.TextEditor): Promise<void> {
  const { document } = editor;
  if (document.isUntitled) {
    reportError("Save the Org file before tangling it: tangled files are named after it.");
    return;
  }
  try {
    const tangled = tangle(babelDocument(document), {
      file: document.uri.path,
      shell: host.environment.shell,
      home: vscode.Uri.file(os.homedir()).path,
    });
    await tangled.files.reduce<Promise<void>>(
      (earlier, file) => earlier.then(() => writeTangled(document.uri, file)),
      Promise.resolve(),
    );
    say(tangled.message);
  } catch (error) {
    reportError(error);
  }
}

/**
 * Org's menu of block types, each chosen by its one key. SPC asks for a
 * type by name, as it does in Org beside TAB and RET, which a pick list
 * keeps for itself.
 */
async function chooseStructureType(): Promise<string | undefined> {
  const picked = await pickByKey<string | null>("Select a structure type", [
    ...STRUCTURE_TEMPLATES.map(({ key, type }) => ({ label: type, key, value: type })),
    { label: "Write the block's name", key: " ", value: null },
  ]);
  return picked === null ? vscode.window.showInputBox({ prompt: "Structure type" }) : picked;
}

async function insertTemplate(editor: vscode.TextEditor, type?: string): Promise<boolean> {
  const chosen = typeof type === "string" ? type : await chooseStructureType();
  return chosen === undefined || chosen === ""
    ? false
    : runCoreCommand(editor, (ctx) => insertStructureTemplate(ctx, chosen));
}

async function demarcate(editor: vscode.TextEditor, language?: string): Promise<boolean> {
  const asked =
    typeof language === "string" || !demarcateNeedsLanguage(commandContext(editor))
      ? language
      : await vscode.window.showInputBox({ prompt: "Lang" });
  if (asked === undefined && demarcateNeedsLanguage(commandContext(editor))) return false;
  return runCoreCommand(editor, (ctx) => demarcateBlock(ctx, asked ?? null));
}

/** The VS Code language whose editor suits an Org block language. */
const LANGUAGE_IDS: Record<string, string> = {
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  shell: "shellscript",
  js: "javascript",
  ts: "typescript",
  "emacs-lisp": "lisp",
  elisp: "lisp",
  C: "c",
  "C++": "cpp",
  R: "r",
  latex: "latex",
  ascii: "plaintext",
};

const EXTENSIONS: Record<string, string> = {
  python: "py",
  shellscript: "sh",
  javascript: "js",
  typescript: "ts",
  ruby: "rb",
  perl: "pl",
  lisp: "el",
  latex: "tex",
  plaintext: "txt",
};

interface EditSession {
  org: vscode.Uri;
  /** Where the block's `#+begin` line starts in the Org document, kept up to date. */
  anchor: number;
  /** Set while the edit document is saved only to be closed, which must not save the Org file. */
  closing: boolean;
}

const sessions = new Map<string, EditSession>();

const EDITING_CONTEXT = "org.editingSrcBlock";

const updateEditingContext = (editor: vscode.TextEditor | undefined): void => {
  void vscode.commands.executeCommand(
    "setContext",
    EDITING_CONTEXT,
    editor !== undefined && sessions.has(editor.document.uri.toString()),
  );
};

const blockOfSession = (
  doc: BabelDocument,
  session: EditSession,
): EditableBlock | undefined => {
  const block = editableBlockAt(doc.src, doc.tree, session.anchor);
  return block !== null && block.postAffiliated === session.anchor ? block : undefined;
};

/** Moves each session's anchor with the edits made above it in its Org document. */
const followEdits = (event: vscode.TextDocumentChangeEvent): void => {
  const uri = event.document.uri.toString();
  [...sessions.values()]
    .filter((session) => session.org.toString() === uri)
    .forEach((session) => {
      session.anchor += event.contentChanges
        .filter((change) => change.rangeOffset + change.rangeLength <= session.anchor)
        .reduce((moved, change) => moved + change.text.length - change.rangeLength, 0);
    });
};

/** An edit document's text with the line ends Org's blocks are written with. */
const editText = (document: vscode.TextDocument, range?: vscode.Range): string =>
  document.getText(range).replace(/\r\n/g, "\n");

/** How far into `editText` a position is. */
const editOffset = (document: vscode.TextDocument, position: vscode.Position): number =>
  editText(document, new vscode.Range(new vscode.Position(0, 0), position)).length;

/** Writes an edit document's text back into its block. False when the block is gone. */
async function writeBackSession(
  document: vscode.TextDocument,
  session: EditSession,
): Promise<boolean> {
  const org = await vscode.workspace.openTextDocument(session.org);
  const doc = babelDocument(org);
  const block = blockOfSession(doc, session);
  if (block === undefined) {
    reportError("The block being edited is no longer where it was; its text was not written back.");
    return false;
  }
  const change = writeBack(doc, block, editText(document));
  const { start, end } = bodyRange(doc.src, block);
  if (doc.src.text.slice(start, end) === change.text) return true;
  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    org.uri,
    new vscode.Range(org.positionAt(change.start), org.positionAt(change.end)),
    change.text,
  );
  return vscode.workspace.applyEdit(edit);
}

/**
 * `org-edit-special` on a source, example or export block: opens its code
 * in an editor of its language. Saving that editor writes the code back and
 * saves the Org file, as `org-edit-src-save` does.
 */
async function editSpecial(editor: vscode.TextEditor): Promise<boolean> {
  const { document } = editor;
  const doc = babelDocument(document);
  const cursor = document.offsetAt(editor.selection.active);
  const block = editableBlockAt(doc.src, doc.tree, cursor);
  if (block === null) return false;
  const language = editLanguage(block);
  const known = await vscode.languages.getLanguages();
  const mapped = language === null ? "plaintext" : (LANGUAGE_IDS[language] ?? language);
  const languageId = known.includes(mapped) ? mapped : "plaintext";
  const extension = EXTENSIONS[languageId] ?? (language ?? "txt").replace(/[^\w+-]/g, "");
  const file = `${temporary.file("org-src-")}.${extension}`;
  const contents = editContents(doc, block);
  fs.writeFileSync(file, contents);
  const opened = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  const edit = await vscode.languages.setTextDocumentLanguage(opened, languageId);
  sessions.set(edit.uri.toString(), {
    org: document.uri,
    anchor: block.postAffiliated,
    closing: false,
  });
  const { anchor, active } = editSelection(doc, block, {
    anchor: document.offsetAt(editor.selection.anchor),
    active: cursor,
  });
  const shown = await vscode.window.showTextDocument(edit, vscode.ViewColumn.Beside);
  shown.selection = new vscode.Selection(edit.positionAt(anchor), edit.positionAt(active));
  shown.revealRange(shown.selection);
  updateEditingContext(shown);
  return true;
}

const forgetSession = (document: vscode.TextDocument): void => {
  sessions.delete(document.uri.toString());
  fs.rmSync(document.uri.fsPath, { force: true });
  updateEditingContext(vscode.window.activeTextEditor);
};

/** Shows the session's Org document with the cursor where `cursorIn` says, if the block is still there. */
const showOrgDocument = async (
  session: EditSession,
  cursorIn: (doc: BabelDocument, block: EditableBlock) => number,
): Promise<void> => {
  const org = await vscode.workspace.openTextDocument(session.org);
  const visible = vscode.window.visibleTextEditors.find((editor) => editor.document === org);
  const shown = await vscode.window.showTextDocument(org, visible?.viewColumn);
  const doc = babelDocument(org);
  const block = blockOfSession(doc, session);
  if (block === undefined) return;
  const cursor = org.positionAt(cursorIn(doc, block));
  shown.selection = new vscode.Selection(cursor, cursor);
  shown.revealRange(shown.selection);
};

/**
 * `org-edit-src-exit`: writes the code back into its block, closes the edit
 * document and puts the cursor where it was in the code.
 */
async function editSrcExit(): Promise<boolean> {
  const editor = vscode.window.activeTextEditor;
  const session = editor && sessions.get(editor.document.uri.toString());
  if (!editor || !session) return false;
  if (!(await writeBackSession(editor.document, session))) return false;
  const contents = editText(editor.document);
  const cursor = editOffset(editor.document, editor.selection.active);
  session.closing = true;
  await editor.document.save();
  await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
  forgetSession(editor.document);
  await showOrgDocument(session, (doc, block) => blockOffset(doc, block, contents, cursor));
  return true;
}

/**
 * `org-edit-src-abort`: closes the edit document and leaves the block as it
 * was, with the cursor at the start of its body.
 */
async function editSrcAbort(): Promise<boolean> {
  const editor = vscode.window.activeTextEditor;
  const session = editor && sessions.get(editor.document.uri.toString());
  if (!editor || !session) return false;
  session.closing = true;
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  forgetSession(editor.document);
  await showOrgDocument(session, (doc, block) => bodyRange(doc.src, block).start);
  return true;
}

/** `org-edit-src-save`: saving the edit document writes it back and saves the Org file. */
const saveSession = async (document: vscode.TextDocument): Promise<void> => {
  const session = sessions.get(document.uri.toString());
  if (session === undefined || session.closing) return;
  if (!(await writeBackSession(document, session))) return;
  const org = await vscode.workspace.openTextDocument(session.org);
  if (!org.isUntitled) await org.save();
};

type EditorCommand = (editor: vscode.TextEditor, argument?: string) => Promise<unknown>;

const inActiveEditor =
  (command: EditorCommand) =>
  async (argument?: unknown): Promise<unknown> => {
    const editor = vscode.window.activeTextEditor;
    return editor
      ? command(editor, typeof argument === "string" ? argument : undefined)
      : false;
  };

/** Registers the source block commands: run, tangle, edit, insert, split, remove results. */
export function registerBabel(context: vscode.ExtensionContext): void {
  const commands: [string, (argument?: unknown) => Promise<unknown>][] = [
    ["org.babelExecuteSrcBlock", inActiveEditor(executeSrcBlockAtCursor)],
    ["org.babelExecuteBuffer", inActiveEditor(executeBuffer)],
    ["org.babelExecuteSubtree", inActiveEditor(executeSubtree)],
    [
      "org.babelRemoveResult",
      inActiveEditor((editor) => runCoreCommand(editor, removeResultAtPoint)),
    ],
    ["org.babelTangle", inActiveEditor(tangleDocument)],
    ["org.babelDemarcateBlock", inActiveEditor(demarcate)],
    ["org.insertStructureTemplate", inActiveEditor(insertTemplate)],
    ["org.editSpecial", inActiveEditor(editSpecial)],
    ["org.editSrcExit", editSrcExit],
    ["org.editSrcAbort", editSrcAbort],
  ];
  context.subscriptions.push(
    ...commands.map(([id, handler]) => vscode.commands.registerCommand(id, handler)),
    vscode.workspace.onDidChangeTextDocument(followEdits),
    vscode.workspace.onDidSaveTextDocument(saveSession),
    vscode.window.onDidChangeActiveTextEditor(updateEditingContext),
    { dispose: () => channel?.dispose() },
    { dispose: () => temporary.dispose() },
  );
}
