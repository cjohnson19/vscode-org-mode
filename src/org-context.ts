import * as vscode from "vscode";
import { CursorFlag, cursorFlags } from "./core/context";
import { commandContext } from "./core-command";

const FLAGS: CursorFlag[] = [
  "heading",
  "table",
  "tableFormula",
  "item",
  "itemLine",
  "itemBullet",
  "checkbox",
  "timestamp",
  "block",
  "srcBlock",
  "srcBody",
  "drawer",
  "property",
  "planning",
  "clock",
  "keyword",
  "link",
  "footnote",
  "foldable",
];

/** `heading` becomes the context key `org.atHeading`, for keybinding when-clauses. */
export const contextKey = (flag: CursorFlag): string =>
  `org.at${flag[0].toUpperCase()}${flag.slice(1)}`;

/** Every context key kept up to date here, for checking the keybindings against. */
export const CONTEXT_KEYS = FLAGS.map(contextKey);

/** The cursor's flags in `editor`; none outside Org files. */
export const editorFlags = (editor: vscode.TextEditor | undefined): CursorFlag[] =>
  editor?.document.languageId === "org" ? cursorFlags(commandContext(editor)) : [];

/**
 * Keeps one context key per cursor flag up to date, so that keys such as TAB
 * and the shifted arrows are only taken over where Org gives them a meaning.
 */
export function registerContextKeys(context: vscode.ExtensionContext): void {
  const current = new Set<CursorFlag>();
  const update = () => {
    const flags = editorFlags(vscode.window.activeTextEditor);
    FLAGS.filter((flag) => current.has(flag) !== flags.includes(flag)).forEach((flag) => {
      const on = flags.includes(flag);
      if (on) current.add(flag);
      else current.delete(flag);
      void vscode.commands.executeCommand("setContext", contextKey(flag), on);
    });
  };
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(update),
    vscode.window.onDidChangeTextEditorSelection((event) => {
      if (event.textEditor === vscode.window.activeTextEditor) update();
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document === vscode.window.activeTextEditor?.document) update();
    }),
  );
  update();
}
