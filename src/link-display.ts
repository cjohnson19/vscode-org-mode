import * as vscode from "vscode";
import { LinkParts, bracketLinks } from "./core/stored-links";
import { editorConfig } from "./org-document";

const configured = (): boolean => editorConfig().get<boolean>("descriptiveLinks", true);

// Decorations cannot remove text from the layout through the API; a
// `display: none` carried in the text-decoration value does, and is what
// other extensions that conceal markup rely on.
const HIDDEN: vscode.DecorationRenderOptions = {
  textDecoration: "none; display: none;",
};

const SHOWN: vscode.DecorationRenderOptions = {
  color: new vscode.ThemeColor("textLink.foreground"),
  textDecoration: "underline",
};

/** The links to show by description: all but those a cursor or selection touches. */
export const concealedLinks = (
  editor: vscode.TextEditor,
  descriptive: boolean,
): LinkParts[] => {
  const { document } = editor;
  if (!descriptive || document.languageId !== "org") return [];
  const selections = editor.selections.map((selection) => ({
    start: document.offsetAt(selection.start),
    end: document.offsetAt(selection.end),
  }));
  return bracketLinks(document.getText()).filter(
    (link) =>
      !selections.some(
        (selection) => selection.start <= link.end && link.start <= selection.end,
      ),
  );
};

/**
 * Org's descriptive links: `[[target][description]]` shows as its
 * description, and a link without one as its target. The link the cursor is
 * on shows in full, so that it can be edited.
 */
export function registerLinkDisplay(context: vscode.ExtensionContext): void {
  const hidden = vscode.window.createTextEditorDecorationType(HIDDEN);
  const shown = vscode.window.createTextEditorDecorationType(SHOWN);
  const state = { descriptive: configured() };

  const update = (editor: vscode.TextEditor): void => {
    const { document } = editor;
    const range = (start: number, end: number): vscode.Range =>
      new vscode.Range(document.positionAt(start), document.positionAt(end));
    const links = concealedLinks(editor, state.descriptive);
    editor.setDecorations(
      hidden,
      links.flatMap((link) => [
        range(link.start, link.shownStart),
        range(link.shownEnd, link.end),
      ]),
    );
    editor.setDecorations(
      shown,
      links.map((link) => range(link.shownStart, link.shownEnd)),
    );
  };
  const updateAll = (): void => vscode.window.visibleTextEditors.forEach(update);

  context.subscriptions.push(
    hidden,
    shown,
    vscode.window.onDidChangeVisibleTextEditors(updateAll),
    vscode.window.onDidChangeTextEditorSelection((event) => update(event.textEditor)),
    vscode.workspace.onDidChangeTextDocument((event) =>
      vscode.window.visibleTextEditors
        .filter((editor) => editor.document === event.document)
        .forEach(update),
    ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("org.descriptiveLinks")) return;
      state.descriptive = configured();
      updateAll();
    }),
    vscode.commands.registerCommand("org.toggleLinkDisplay", () => {
      state.descriptive = !state.descriptive;
      updateAll();
      vscode.window.setStatusBarMessage(
        `Links are displayed ${state.descriptive ? "descriptively" : "literally"}`,
        5000,
      );
      return state.descriptive;
    }),
  );
  updateAll();
}
