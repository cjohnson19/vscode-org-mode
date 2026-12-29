import * as vscode from "vscode";
import { FoldRange } from "./core/folding";
import { runsAfterEdit } from "./core/sparse-folds";

// A sparse tree hides lines that no single element spans: the body of a
// heading whose subheadings stay, say. The editor only folds ranges its
// folding provider offers, so while a sparse tree is up the provider offers
// the hidden runs kept here, in place of the ranges they would cross.

const changed = new vscode.EventEmitter<void>();

/** Fires when the folding ranges have to be asked for again. */
export const onDidChangeSparseView = changed.event;

const views = new Map<string, FoldRange[]>();

const keyOf = (document: vscode.TextDocument): string => document.uri.toString();

/** The runs of lines a sparse tree hides in `document`; none without a sparse tree. */
export const sparseRuns = (document: vscode.TextDocument): FoldRange[] =>
  views.get(keyOf(document)) ?? [];

export const setSparseRuns = (document: vscode.TextDocument, runs: FoldRange[]): void => {
  if (runs.length > 0) views.set(keyOf(document), runs);
  else views.delete(keyOf(document));
  changed.fire();
};

/**
 * Opens the sparse tree's folds from line `from` to `to` and puts the
 * ordinary folding ranges back there, so that cycling can take over.
 */
export async function releaseSparseRuns(
  document: vscode.TextDocument,
  from = 0,
  to = Infinity,
): Promise<void> {
  const runs = sparseRuns(document);
  const inside = ({ start }: FoldRange): boolean => from <= start && start <= to;
  const released = runs.filter(inside).map(({ start }) => start);
  if (released.length === 0) return;
  await vscode.commands.executeCommand("editor.unfold", { selectionLines: released, levels: 1 });
  setSparseRuns(
    document,
    runs.filter((run) => !inside(run)),
  );
}

export function registerSparseView(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    changed,
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      const runs = sparseRuns(document);
      if (runs.length === 0 || contentChanges.length === 0) return;
      const moved = contentChanges.reduce((current, { range, text }) => {
        const first = range.start.line;
        const last = range.end.line;
        return runsAfterEdit(current, {
          first,
          last,
          added: text.split("\n").length - 1 - (last - first),
        });
      }, runs);
      setSparseRuns(document, moved);
    }),
    vscode.workspace.onDidCloseTextDocument((document) => views.delete(keyOf(document))),
  );
}
