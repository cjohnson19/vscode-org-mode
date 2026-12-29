import * as vscode from "vscode";
import { clockOffset, reportClock } from "./clock-state";
import {
  CommandContext,
  CoreCommand,
  EditResult,
  TextChange,
  shiftOffset,
} from "./core/edit";
import { localDateTime } from "./core/timestamp";
import { askForNote } from "./log-notes";
import { editorConfig, parsedDocument } from "./org-document";

/** What a core command gets to see of the editor. */
export function commandContext(editor: vscode.TextEditor): CommandContext {
  const { document, selection } = editor;
  const parsed = parsedDocument(document);
  return {
    ...parsed,
    clock: clockOffset(document.uri, parsed.src),
    config: editorConfig(document.uri),
    cursor: document.offsetAt(selection.active),
    selection: {
      start: document.offsetAt(selection.start),
      end: document.offsetAt(selection.end),
    },
    now: localDateTime(new Date()),
  };
}

const rangeOf = (document: vscode.TextDocument, change: TextChange): vscode.Range =>
  new vscode.Range(document.positionAt(change.start), document.positionAt(change.end));

/** Makes a core command's changes in the editor, puts the cursor where it asks, and opens an editor for a note it waits for. */
export async function applyResult(
  editor: vscode.TextEditor,
  result: EditResult,
): Promise<boolean> {
  const { document } = editor;
  const before = {
    anchor: document.offsetAt(editor.selection.anchor),
    active: document.offsetAt(editor.selection.active),
  };
  const applied =
    result.changes.length === 0 ||
    (await editor.edit((builder) =>
      result.changes.forEach((change) =>
        builder.replace(rangeOf(document, change), change.text),
      ),
    ));
  if (!applied) return false;
  const active = result.cursor ?? shiftOffset(result.changes, before.active);
  const anchor =
    result.cursor === undefined
      ? shiftOffset(result.changes, before.anchor)
      : (result.anchor ?? active);
  editor.selection = new vscode.Selection(
    document.positionAt(anchor),
    document.positionAt(active),
  );
  editor.revealRange(editor.selection);
  if (result.clock !== undefined) reportClock(document, result.clock);
  if (result.message) vscode.window.setStatusBarMessage(result.message, 5000);
  if (result.note) await askForNote(document.uri, result.note);
  return true;
}

/** Runs `command` at the cursor. False when it does not apply there. */
export async function runCoreCommand(
  editor: vscode.TextEditor,
  command: CoreCommand,
): Promise<boolean> {
  const result = command(commandContext(editor));
  return result === undefined ? false : applyResult(editor, result);
}

/** Registers `command` under `id`, to run in the active editor. */
export function registerCoreCommand(
  context: vscode.ExtensionContext,
  id: string,
  command: CoreCommand,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(id, async () => {
      const editor = vscode.window.activeTextEditor;
      return editor ? runCoreCommand(editor, command) : false;
    }),
  );
}
