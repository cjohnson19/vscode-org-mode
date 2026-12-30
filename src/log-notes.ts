import * as vscode from "vscode";
import { documentContext } from "./clock-state";
import { TextChange, shiftLineStart } from "./core/edit";
import { LogNote, notePrompt, storeNote } from "./core/log-note";
import { editFile } from "./org-workspace";

/** A note being written: where it goes and the log line it belongs to. */
interface NoteSession {
  uri: vscode.Uri;
  note: LogNote;
}

/** The notes whose editors are open, by the URI of the editor's document. */
const sessions = new Map<string, NoteSession>();

const NOTE_ACTIVE = "org.noteActive";

const say = (text: string, time = 5000): void => {
  vscode.window.setStatusBarMessage(text, time);
};

const sessionOf = (editor: vscode.TextEditor | undefined): NoteSession | undefined =>
  editor && sessions.get(editor.document.uri.toString());

const markNoteEditor = (editor: vscode.TextEditor | undefined): Thenable<unknown> =>
  vscode.commands.executeCommand(
    "setContext",
    NOTE_ACTIVE,
    sessionOf(editor) !== undefined,
  );

/**
 * `org-add-log-note': opens an editor of its own for the note that `note`
 * waits for. Finishing it writes the log line in the file at `uri`, and
 * abandoning it writes none; what the command itself changed stays either way.
 */
export async function askForNote(uri: vscode.Uri, note: LogNote): Promise<void> {
  const document = await vscode.workspace.openTextDocument({
    language: "org",
    content: notePrompt(note),
  });
  sessions.set(document.uri.toString(), { uri, note });
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  const end = document.lineAt(document.lineCount - 1).range.end;
  editor.selection = new vscode.Selection(end, end);
  await markNoteEditor(editor);
  say('Note: "Org: Finish Note" stores it, "Org: Abort Note" drops it', 10000);
}

async function closeNote(editor: vscode.TextEditor): Promise<void> {
  sessions.delete(editor.document.uri.toString());
  await vscode.window.showTextDocument(editor.document, editor.viewColumn);
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  await markNoteEditor(vscode.window.activeTextEditor);
}

/** C-c C-c in a note's editor: stores the note and closes the editor. False in any other editor. */
export async function finishNote(editor: vscode.TextEditor): Promise<boolean> {
  const session = sessionOf(editor);
  if (session === undefined) return false;
  const target = await Promise.resolve(
    vscode.workspace.openTextDocument(session.uri),
  ).catch(() => undefined);
  // Opening the file may have taken a while, in which it may have been edited.
  const { note } = sessionOf(editor) ?? session;
  const stored =
    target && storeNote(documentContext(target), note, editor.document.getText());
  if (stored === undefined || !(await editFile(session.uri, stored.changes))) {
    vscode.window.showErrorMessage(
      "The note was not stored: its entry is gone or the file cannot be edited",
    );
    return true;
  }
  await closeNote(editor);
  if (stored.message) say(stored.message);
  return true;
}

/** C-c C-k in a note's editor: closes it and stores nothing. */
async function abortNote(editor: vscode.TextEditor): Promise<boolean> {
  if (sessionOf(editor) === undefined) return false;
  await closeNote(editor);
  say("Note not stored");
  return true;
}

const followEdits = ({
  document,
  contentChanges,
}: vscode.TextDocumentChangeEvent): void => {
  const uri = document.uri.toString();
  const changes = contentChanges.map(
    (change): TextChange => ({
      start: change.rangeOffset,
      end: change.rangeOffset + change.rangeLength,
      text: change.text,
    }),
  );
  sessions.forEach((session, key) => {
    if (session.uri.toString() !== uri) return;
    const { note } = session;
    const at = shiftLineStart(changes, note.at);
    sessions.set(key, { ...session, note: { ...note, at } });
  });
};

const followRenames = ({ files }: vscode.FileRenameEvent): void =>
  sessions.forEach((session, key) => {
    const renamed = files.find(
      ({ oldUri }) => oldUri.toString() === session.uri.toString(),
    );
    if (renamed) sessions.set(key, { ...session, uri: renamed.newUri });
  });

export function registerLogNotes(context: vscode.ExtensionContext): void {
  const inNote = (command: (editor: vscode.TextEditor) => Promise<boolean>) => async () => {
    const editor = vscode.window.activeTextEditor;
    const done = editor !== undefined && (await command(editor));
    if (!done) say("This is not a note editor");
    return done;
  };
  context.subscriptions.push(
    vscode.commands.registerCommand("org.noteFinish", inNote(finishNote)),
    vscode.commands.registerCommand("org.noteAbort", inNote(abortNote)),
    vscode.window.onDidChangeActiveTextEditor(markNoteEditor),
    vscode.workspace.onDidChangeTextDocument(followEdits),
    vscode.workspace.onDidRenameFiles(followRenames),
    vscode.workspace.onDidCloseTextDocument((document) =>
      sessions.delete(document.uri.toString()),
    ),
  );
}
