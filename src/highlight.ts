import * as vscode from "vscode";
import { Span, todoHighlights } from "./core/highlight";
import { editorConfig, parsedDocument } from "./org-document";

/** The ranges to decorate in a document, by what they are. */
export interface TodoDecorations {
  todo: vscode.Range[];
  done: vscode.Range[];
  doneHeadline: vscode.Range[];
  /** Keywords with a color of their own in `org.todoKeywordColors`, by color. */
  custom: Map<string, vscode.Range[]>;
}

const rangeOf = (document: vscode.TextDocument, { start, end }: Span): vscode.Range =>
  new vscode.Range(document.positionAt(start), document.positionAt(end));

export function todoDecorations(document: vscode.TextDocument): TodoDecorations {
  const config = editorConfig(document.uri);
  const colors = config.get<Record<string, string>>("todoKeywordColors", {});
  const { src, tree } = parsedDocument(document);
  const { keywords, doneHeadlines } = todoHighlights(src, tree);
  const plain = keywords.filter(({ keyword }) => !(keyword in colors));
  const ranges = (type: "todo" | "done"): vscode.Range[] =>
    plain.filter((keyword) => keyword.type === type).map((span) => rangeOf(document, span));
  return {
    todo: ranges("todo"),
    done: ranges("done"),
    doneHeadline: config.get("fontifyDoneHeadline", true)
      ? doneHeadlines.map((span) => rangeOf(document, span))
      : [],
    custom: keywords
      .filter(({ keyword }) => keyword in colors)
      .reduce((byColor, span) => {
        const color = colors[span.keyword];
        return byColor.set(color, [...(byColor.get(color) ?? []), rangeOf(document, span)]);
      }, new Map<string, vscode.Range[]>()),
  };
}

const keywordStyle = (color: string | vscode.ThemeColor): vscode.TextEditorDecorationType =>
  vscode.window.createTextEditorDecorationType({ color, fontWeight: "bold" });

/**
 * Colors TODO keywords with decorations. The grammar cannot do it: which
 * words are keywords depends on settings and on each file's `#+TODO:` lines.
 */
export function registerHighlight(context: vscode.ExtensionContext): void {
  const todo = keywordStyle(new vscode.ThemeColor("org.todoKeywordForeground"));
  const done = keywordStyle(new vscode.ThemeColor("org.doneKeywordForeground"));
  const doneHeadline = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor("org.doneHeadlineForeground"),
  });
  const custom = new Map<string, vscode.TextEditorDecorationType>();
  const customStyle = (color: string): vscode.TextEditorDecorationType => {
    const style = custom.get(color) ?? keywordStyle(color);
    custom.set(color, style);
    return style;
  };

  const update = (editor: vscode.TextEditor): void => {
    if (editor.document.languageId !== "org") return;
    const decorations = todoDecorations(editor.document);
    editor.setDecorations(todo, decorations.todo);
    editor.setDecorations(done, decorations.done);
    editor.setDecorations(doneHeadline, decorations.doneHeadline);
    custom.forEach((style, color) =>
      editor.setDecorations(style, decorations.custom.get(color) ?? []),
    );
    decorations.custom.forEach((ranges, color) =>
      editor.setDecorations(customStyle(color), ranges),
    );
  };
  const updateShowing = (document: vscode.TextDocument): void =>
    vscode.window.visibleTextEditors
      .filter((editor) => editor.document === document)
      .forEach(update);

  vscode.window.visibleTextEditors.forEach(update);
  context.subscriptions.push(
    todo,
    done,
    doneHeadline,
    { dispose: () => custom.forEach((style) => style.dispose()) },
    vscode.window.onDidChangeVisibleTextEditors((editors) => editors.forEach(update)),
    vscode.workspace.onDidChangeTextDocument((event) => updateShowing(event.document)),
    vscode.workspace.onDidOpenTextDocument(updateShowing),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("org")) {
        vscode.window.visibleTextEditors.forEach(update);
      }
    }),
  );
}
