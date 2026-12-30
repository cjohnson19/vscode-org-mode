import * as vscode from "vscode";
import {
  EntryVisibility,
  StartupView,
  blockFolds,
  contentsFolds,
  drawerFolds,
  levelFolds,
  startupVisibility,
  subtreeCycle,
  visibilityProperties,
} from "./core/visibility";
import { FoldRange, foldingRanges } from "./core/folding";
import { editorConfig, parsedDocument } from "./org-document";
import { releaseSparseRuns } from "./sparse-view";

type CycleState = "folded" | "children" | "subtree" | "overview" | "contents" | "all";

// Org decides the next state from the last command and the state it left.
// The editor does not report commands, so "the last command was this one"
// is taken to mean that neither the text nor the cursor changed since.
let lastCycle: { at: string; state: CycleState } | undefined;

const place = (editor: vscode.TextEditor, scope: string): string =>
  [
    editor.document.uri.toString(),
    editor.document.version,
    scope,
    editor.selection.active.line,
    editor.selection.active.character,
  ].join("|");

const remember = (editor: vscode.TextEditor, scope: string, state: CycleState, message: string) => {
  lastCycle = { at: place(editor, scope), state };
  vscode.window.setStatusBarMessage(message, 2000);
};

const previousState = (editor: vscode.TextEditor, scope: string): CycleState | undefined =>
  lastCycle?.at === place(editor, scope) ? lastCycle.state : undefined;

/** Closes the folds that start at `lines`. */
export const fold = async (lines: number[]): Promise<void> => {
  if (lines.length > 0) {
    await vscode.commands.executeCommand("editor.fold", { selectionLines: lines, levels: 1 });
  }
};

const unfold = (lines: number[], levels = 1) =>
  vscode.commands.executeCommand("editor.unfold", { selectionLines: lines, levels });

const WHOLE_SUBTREE = 1000;

const rangesChanged = (editor: vscode.TextEditor): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      subscription.dispose();
      clearTimeout(timer);
      resolve();
    };
    const subscription = vscode.window.onDidChangeTextEditorVisibleRanges((event) => {
      if (event.textEditor === editor) done();
    });
    const timer = setTimeout(done, 200);
  });

const isVisible = (editor: vscode.TextEditor, line: number): boolean =>
  editor.visibleRanges.some((range) => range.start.line <= line && line <= range.end.line);

/**
 * Whether the fold that starts at `line` is closed. The editor only reports
 * the lines on screen, so a line at the bottom edge is scrolled into the
 * middle first to see what follows it.
 */
async function isFolded(editor: vscode.TextEditor, line: number): Promise<boolean> {
  if (line + 1 >= editor.document.lineCount) return false;
  const lastOnScreen = Math.max(...editor.visibleRanges.map((range) => range.end.line));
  if (!isVisible(editor, line) || line >= lastOnScreen) {
    const position = new vscode.Position(line, 0);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
    await rangesChanged(editor);
  }
  return isVisible(editor, line) && !isVisible(editor, line + 1);
}

/**
 * The folds that are closed, as far as the editor tells: those between the
 * lines on screen, and the one at `line` when nothing shows below it.
 */
export async function closedFolds(editor: vscode.TextEditor, line: number): Promise<FoldRange[]> {
  const folded = await isFolded(editor, line);
  const shown = editor.visibleRanges;
  const between = shown.slice(1).map((range, index) => ({
    start: shown[index].end.line,
    end: range.start.line - 1,
  }));
  const toEnd = folded && between.every(({ start }) => start !== line);
  return toEnd ? [...between, { start: line, end: editor.document.lineCount - 1 }] : between;
}

/** TAB on a heading: FOLDED, then CHILDREN, then SUBTREE, as `org-cycle` goes. */
async function cycleSubtree(editor: vscode.TextEditor, line: number): Promise<boolean> {
  const { src, tree } = parsedDocument(editor.document);
  const target = subtreeCycle(src, tree, line);
  if (target === null) return false;
  const scope = `subtree:${line}`;
  const folded = !target.empty && (await isFolded(editor, line));
  await releaseSparseRuns(editor.document, line, lastLineOf(editor, line));
  if (target.empty) {
    vscode.window.setStatusBarMessage("EMPTY ENTRY", 2000);
  } else if (folded) {
    await unfold([line]);
    await fold([...target.children, ...target.entryDrawers]);
    remember(
      editor,
      scope,
      target.hasChildren ? "children" : "subtree",
      target.hasChildren ? "CHILDREN" : "SUBTREE (NO CHILDREN)",
    );
  } else if (previousState(editor, scope) === "children") {
    await unfold([line], WHOLE_SUBTREE);
    await fold(target.drawers);
    remember(editor, scope, "subtree", "SUBTREE");
  } else {
    await fold([line]);
    remember(editor, scope, "folded", "FOLDED");
  }
  return true;
}

/**
 * `org-cycle` at the cursor: rotates a heading's subtree, or opens and closes
 * the drawer, block or list item that starts on the line. False anywhere else.
 */
export async function cycle(editor: vscode.TextEditor): Promise<boolean> {
  const line = editor.selection.active.line;
  if (await cycleSubtree(editor, line)) return true;
  const { src, tree } = parsedDocument(editor.document);
  if (!foldingRanges(src, tree).some(({ start }) => start === line)) return false;
  await vscode.commands.executeCommand("editor.toggleFold", { selectionLines: [line] });
  return true;
}

/** S-TAB: OVERVIEW, then CONTENTS, then SHOW ALL, as `org-cycle-global` goes. */
export async function globalCycle(editor: vscode.TextEditor): Promise<void> {
  const { src, tree } = parsedDocument(editor.document);
  const previous = previousState(editor, "global");
  await releaseSparseRuns(editor.document);
  if (previous === "overview") {
    await vscode.commands.executeCommand("editor.unfoldAll");
    await fold(contentsFolds(src, tree));
    remember(editor, "global", "contents", "CONTENTS");
  } else if (previous === "contents") {
    await vscode.commands.executeCommand("editor.unfoldAll");
    await fold(drawerFolds(src, tree));
    remember(editor, "global", "all", "SHOW ALL");
  } else {
    await vscode.commands.executeCommand("editor.foldAll");
    remember(editor, "global", "overview", "OVERVIEW");
  }
}

const LEVELS: Partial<Record<StartupView, number>> = {
  show2levels: 2,
  show3levels: 3,
  show4levels: 4,
  show5levels: 5,
};

const lastLineOf = (editor: vscode.TextEditor, line: number): number => {
  const { src, tree } = parsedDocument(editor.document);
  return foldingRanges(src, tree).find(({ start }) => start === line)?.end ?? line;
};

async function applyEntryVisibility(
  editor: vscode.TextEditor,
  line: number,
  visibility: EntryVisibility,
): Promise<void> {
  const { src, tree } = parsedDocument(editor.document);
  const target = subtreeCycle(src, tree, line);
  if (target === null || target.empty) return;
  if (visibility === "folded") return fold([line]);
  await unfold([line], visibility === "children" ? 1 : WHOLE_SUBTREE);
  if (visibility === "children") return fold([...target.children, ...target.entryDrawers]);
  const within = (lines: number[]) =>
    lines.filter((candidate) => candidate > line && candidate <= lastLineOf(editor, line));
  return fold(visibility === "content" ? within(contentsFolds(src, tree)) : target.drawers);
}

/**
 * Folds a file the way `#+STARTUP:` or `org.startupFolded` asks, then applies
 * VISIBILITY properties. As in Org, `showeverything` leaves everything alone.
 */
export async function setStartupVisibility(editor: vscode.TextEditor): Promise<void> {
  const { src, tree, settings } = parsedDocument(editor.document);
  const fallback = editorConfig(editor.document.uri).get<StartupView>(
    "startupFolded",
    "showeverything",
  );
  const { view, hideBlocks, hideDrawers } = startupVisibility(settings.startup, fallback);
  await releaseSparseRuns(editor.document);
  if (view === "showeverything") return;
  if (view === "overview") {
    await vscode.commands.executeCommand("editor.foldAll");
  } else {
    await vscode.commands.executeCommand("editor.unfoldAll");
    await fold(
      view === "content"
        ? contentsFolds(src, tree)
        : view === "showall"
          ? []
          : levelFolds(src, tree, LEVELS[view] ?? 1),
    );
    if (hideBlocks) await fold(blockFolds(src, tree));
    if (hideDrawers) await fold(drawerFolds(src, tree));
  }
  await visibilityProperties(src, tree).reduce(
    (done, { line, visibility }) =>
      done.then(() => applyEntryVisibility(editor, line, visibility)),
    Promise.resolve(),
  );
}

export function registerVisibility(context: vscode.ExtensionContext): void {
  const seen = new WeakSet<vscode.TextDocument>();
  const onFirstShow = (editor: vscode.TextEditor | undefined) => {
    if (editor?.document.languageId !== "org" || seen.has(editor.document)) return;
    seen.add(editor.document);
    void setStartupVisibility(editor);
  };
  const withEditor = <T>(action: (editor: vscode.TextEditor) => T) => () => {
    const editor = vscode.window.activeTextEditor;
    return editor ? action(editor) : undefined;
  };
  context.subscriptions.push(
    vscode.commands.registerCommand("org.cycle", withEditor(cycle)),
    vscode.commands.registerCommand("org.globalCycle", withEditor(globalCycle)),
    vscode.commands.registerCommand("org.setStartupVisibility", withEditor(setStartupVisibility)),
    vscode.window.onDidChangeActiveTextEditor(onFirstShow),
  );
  onFirstShow(vscode.window.activeTextEditor);
}
