import * as vscode from "vscode";
import { commandContext } from "./core-command";
import {
  CLOCK_RANGES,
  ClockRangeName,
  clockDisplay,
  clockTotalSuffix,
} from "./core/clock-display";

const MESSAGE_TIME = 5000;

interface ShownTotals {
  uri: string;
  /** What is shown behind each heading that has clocked time, by line. */
  lines: { line: number; text: string }[];
}

let shown: ShownTotals | undefined;

/** The clock totals on display, for as long as their file is not edited. */
export const shownClockTotals = (): ShownTotals | undefined => shown;

const isRange = (value: unknown): value is ClockRangeName =>
  CLOCK_RANGES.includes(value as ClockRangeName);

export function registerClockTotals(context: vscode.ExtensionContext): void {
  const decoration = vscode.window.createTextEditorDecorationType({
    after: { color: new vscode.ThemeColor("editorCodeLens.foreground") },
  });
  const editorsOf = (uri: string): vscode.TextEditor[] =>
    vscode.window.visibleTextEditors.filter(
      (editor) => editor.document.uri.toString() === uri,
    );
  /** `org-clock-remove-overlays'. */
  const remove = (): void => {
    if (shown === undefined) return;
    editorsOf(shown.uri).forEach((editor) => editor.setDecorations(decoration, []));
    shown = undefined;
  };
  /**
   * C-c C-x C-d, `org-clock-display': shows behind each heading the time
   * clocked under it. `range` names the time to count, as a prefix argument
   * does in Org; left out it is that of `org.clockDisplayDefaultRange`.
   */
  const display = (range?: unknown): boolean => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return false;
    remove();
    const { document } = editor;
    const { totals, message } = clockDisplay(
      commandContext(editor),
      isRange(range) ? range : undefined,
    );
    const lines = totals.map(({ headline, minutes }) => {
      const line = document.lineAt(document.positionAt(headline.begin));
      return { line: line.lineNumber, text: clockTotalSuffix(line.text, minutes) };
    });
    editor.setDecorations(
      decoration,
      lines.map(({ line, text }) => ({
        range: document.lineAt(line).range,
        renderOptions: { after: { contentText: text.replace(/ /g, "\u00a0") } },
      })),
    );
    shown = { uri: document.uri.toString(), lines };
    vscode.window.setStatusBarMessage(message, MESSAGE_TIME);
    return true;
  };
  context.subscriptions.push(
    decoration,
    vscode.commands.registerCommand("org.clockDisplay", display),
    vscode.commands.registerCommand("org.clockRemoveOverlays", remove),
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (contentChanges.length > 0 && document.uri.toString() === shown?.uri) remove();
    }),
  );
}
