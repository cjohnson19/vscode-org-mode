import * as vscode from "vscode";
import { commandContext } from "./core-command";
import { CommandContext } from "./core/edit";
import { propertyValues, usedPropertyKeys } from "./core/properties";
import { PreferFuture, describeReadDate, readDate } from "./core/read-date";
import { TextRange } from "./core/refile";
import { hiddenRuns } from "./core/sparse-folds";
import {
  SparseResult,
  afterDateTree,
  beforeDateTree,
  dateRangeTree,
  deadlineTree,
  matchFrom,
  matchTree,
  occur,
  propertyTree,
  todoKeywordTree,
  todoTree,
} from "./core/sparse-tree";
import { LocalDateTime } from "./core/timestamp";
import { KeyHandler } from "./org-keys";
import { pickByKey } from "./pick-by-key";
import { setSparseRuns } from "./sparse-view";
import { askForDate } from "./time-commands";
import { fold } from "./visibility";

/** The matches highlighted in each document, by its URI. */
const highlighted = new Map<string, TextRange[]>();

const highlight = vscode.window.createTextEditorDecorationType({
  backgroundColor: new vscode.ThemeColor("editor.findMatchHighlightBackground"),
  overviewRulerColor: new vscode.ThemeColor("editorOverviewRuler.findMatchForeground"),
  overviewRulerLane: vscode.OverviewRulerLane.Center,
});

const matchesIn = (document: vscode.TextDocument): TextRange[] =>
  highlighted.get(document.uri.toString()) ?? [];

const draw = (editor: vscode.TextEditor): void => {
  const { document } = editor;
  editor.setDecorations(
    highlight,
    matchesIn(document).map(
      ({ start, end }) =>
        new vscode.Range(document.positionAt(start), document.positionAt(end)),
    ),
  );
};

/** Highlights show in every editor on the file, and their keys work while there are any. */
const refresh = (): void => {
  vscode.window.visibleTextEditors.forEach(draw);
  const active = vscode.window.activeTextEditor;
  void vscode.commands.executeCommand(
    "setContext",
    "org.sparseTreeActive",
    active !== undefined && matchesIn(active.document).length > 0,
  );
};

const say = (message: string): void => {
  vscode.window.setStatusBarMessage(message, 5000);
};

async function show(editor: vscode.TextEditor, result: SparseResult): Promise<boolean> {
  if ("error" in result) {
    say(result.error);
    return false;
  }
  const { document } = editor;
  const runs = hiddenRuns(result.hidden);
  highlighted.set(document.uri.toString(), result.matches);
  await vscode.commands.executeCommand("editor.unfoldAll");
  setSparseRuns(document, runs);
  await fold(runs.map(({ start }) => start));
  refresh();
  say(result.message);
  return true;
}

const clearHighlights = (document: vscode.TextDocument): boolean => {
  const had = highlighted.delete(document.uri.toString());
  if (had) refresh();
  return had;
};

/** C-c C-c takes the highlights of a sparse tree away before it does anything else. */
export const removeHighlightsWithCtrlC: KeyHandler = (editor) => {
  if (matchesIn(editor.document).length === 0) return false;
  clearHighlights(editor.document);
  say("Temporary highlights/overlays removed from current buffer");
  return true;
};

const goToMatch = (editor: vscode.TextEditor, count: number): boolean => {
  const { document, selection } = editor;
  const target = matchFrom(
    matchesIn(document),
    document.offsetAt(selection.active),
    count,
  );
  if (target === undefined) {
    say("No more matches");
    return false;
  }
  const position = document.positionAt(target);
  editor.selection = new vscode.Selection(position, position);
  editor.revealRange(
    new vscode.Range(position, position),
    vscode.TextEditorRevealType.InCenterIfOutsideViewport,
  );
  return true;
};

const askText = async (
  title: string,
  given: unknown,
): Promise<string | undefined> =>
  typeof given === "string" ? given : vscode.window.showInputBox({ title });

const readTyped = (ctx: CommandContext, typed: string) =>
  readDate(typed, ctx.now, {
    preferFuture: ctx.config.get<PreferFuture>("readDatePreferFuture", true),
    forceCompatibleDates: ctx.config.get("readDateForceCompatibleDates", true),
  });

const askDate = async (
  ctx: CommandContext,
  title: string,
  given: unknown,
): Promise<LocalDateTime | undefined> => {
  const typed =
    typeof given === "string"
      ? given
      : await askForDate(title, "", (answer) => describeReadDate(readTyped(ctx, answer)));
  if (typed === undefined) return undefined;
  const { date, time } = readTyped(ctx, typed);
  return { ...date, ...(time ?? { hour: 0, minute: 0 }) };
};

/**
 * Asks for what a kind of sparse tree needs and builds it; undefined when a
 * prompt is dismissed. `read` gives the document as it is when called, so a
 * tree is built from what the file holds once the prompts are answered.
 */
type TreeKind = (
  read: () => CommandContext,
  ...given: unknown[]
) => Promise<SparseResult | undefined>;

const regexpTree: TreeKind = async (read, given) => {
  const regexp = await askText("Regexp", given);
  return regexp === undefined ? undefined : occur(read(), regexp);
};

const keywordTree: TreeKind = async (read, given) => {
  const keyword =
    typeof given === "string"
      ? given
      : (
          await vscode.window.showQuickPick(
            read().settings.todo.all.map((label) => ({ label })),
            { title: "Keywords", canPickMany: true },
          )
        )
          ?.map(({ label }) => label)
          .join("|");
  return keyword ? todoKeywordTree(read(), keyword) : undefined;
};

const tagsTree: TreeKind = async (read, given) => {
  const match =
    typeof given === "string"
      ? given
      : await vscode.window.showInputBox({
          title: "Match",
          placeHolder: '+work-boss+PRIORITY="A"/!NEXT',
        });
  return match === undefined ? undefined : matchTree(read(), match);
};

const valueTree: TreeKind = async (read, givenKey, givenValue) => {
  const key =
    typeof givenKey === "string"
      ? givenKey
      : await vscode.window.showQuickPick(usedPropertyKeys(read()), { title: "Property" });
  if (key === undefined) return undefined;
  const value =
    typeof givenValue === "string"
      ? givenValue
      : await vscode.window.showQuickPick(propertyValues(read(), key), {
          title: `Value of ${key}`,
        });
  return value === undefined ? undefined : propertyTree(read(), key, value);
};

const beforeTree: TreeKind = async (read, given) => {
  const date = await askDate(read(), "Before date", given);
  return date && beforeDateTree(read(), date);
};

const afterTree: TreeKind = async (read, given) => {
  const date = await askDate(read(), "After date", given);
  return date && afterDateTree(read(), date);
};

const rangeTree: TreeKind = async (read, givenFrom, givenTo) => {
  const from = await askDate(read(), "Range starts", givenFrom);
  const to = from && (await askDate(read(), "Range end", givenTo));
  return from && to && dateRangeTree(read(), from, to);
};

const openTree: TreeKind = async (read) => todoTree(read());
const dueTree: TreeKind = async (read, days) =>
  typeof days === "number" ? deadlineTree(read(), days) : deadlineTree(read());

const KINDS: { key: string; alias?: string; label: string; tree: TreeKind }[] = [
  { key: "r", alias: "/", label: "Regexp", tree: regexpTree },
  { key: "t", label: "TODO entries", tree: openTree },
  { key: "T", label: "TODO keyword", tree: keywordTree },
  { key: "m", label: "Tags, property and TODO match", tree: tagsTree },
  { key: "p", label: "Property value", tree: valueTree },
  { key: "d", label: "Deadlines", tree: dueTree },
  { key: "b", label: "Dates before", tree: beforeTree },
  { key: "a", label: "Dates after", tree: afterTree },
  { key: "D", label: "Dates in a range", tree: rangeTree },
];

const build = async (
  editor: vscode.TextEditor,
  tree: TreeKind | undefined,
  given: unknown[],
): Promise<boolean> => {
  const result = await tree?.(() => commandContext(editor), ...given);
  return result === undefined ? false : show(editor, result);
};

type EditorCommand = (editor: vscode.TextEditor, ...given: unknown[]) => unknown;

/** The answers to a command's prompts can be passed as arguments, after the key for `org.sparseTree`. */
const COMMANDS: Record<string, EditorCommand> = {
  "org.sparseTree": async (editor, key, ...given) => {
    const tree =
      typeof key === "string"
        ? KINDS.find((kind) => kind.key === key || kind.alias === key)?.tree
        : await pickByKey(
            "Sparse tree",
            KINDS.map((kind) => ({ ...kind, value: kind.tree })),
          );
    return build(editor, tree, given);
  },
  "org.occur": (editor, ...given) => build(editor, regexpTree, given),
  "org.showTodoTree": (editor) => build(editor, openTree, []),
  "org.matchSparseTree": (editor, ...given) => build(editor, tagsTree, given),
  "org.occurNextMatch": (editor) => goToMatch(editor, 1),
  "org.occurPreviousMatch": (editor) => goToMatch(editor, -1),
  "org.removeOccurHighlights": (editor) => clearHighlights(editor.document),
};

export function registerSparseTree(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    highlight,
    ...Object.entries(COMMANDS).map(([id, command]) =>
      vscode.commands.registerCommand(id, (...given: unknown[]) => {
        const editor = vscode.window.activeTextEditor;
        return editor?.document.languageId === "org" ? command(editor, ...given) : false;
      }),
    ),
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (contentChanges.length > 0) clearHighlights(document);
    }),
    vscode.workspace.onDidCloseTextDocument(clearHighlights),
    vscode.window.onDidChangeActiveTextEditor(refresh),
    vscode.window.onDidChangeVisibleTextEditors(refresh),
  );
}
