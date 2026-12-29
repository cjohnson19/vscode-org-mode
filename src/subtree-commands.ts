import * as vscode from "vscode";
import { applyResult, commandContext } from "./core-command";
import { insertDrawer } from "./core/drawers";
import { CommandContext, EditResult } from "./core/edit";
import { onItemLine } from "./core/list-commands";
import { usedPropertyKeys } from "./core/properties";
import { EntrySortKey, ListSortKey, SortOptions, sortEntries, sortList } from "./core/sort";
import { PastePlace, markSubtree, pasteSubtree, takeSubtrees } from "./core/subtree-clipboard";
import { TableSortKey, sortTable } from "./core/table-sort";
import { tableAt } from "./core/table-state";
import { toggleHeading, toggleItem } from "./core/toggle";
import { pickByKey } from "./pick-by-key";
import { closedFolds } from "./visibility";

const numberOf = (given: unknown): number | undefined =>
  typeof given === "number" ? given : undefined;

const take = async (
  editor: vscode.TextEditor,
  count: number | undefined,
  cut: boolean,
): Promise<boolean> => {
  const { text, result } = takeSubtrees(commandContext(editor), count, cut);
  if (text !== undefined) await vscode.env.clipboard.writeText(text);
  return (await applyResult(editor, result)) && text !== undefined;
};

const isPlace = (given: unknown): given is PastePlace =>
  typeof given === "number" || given === "sibling" || given === "child";

const paste = async (editor: vscode.TextEditor, place: unknown): Promise<boolean> => {
  const text = await vscode.env.clipboard.readText();
  const folds = await closedFolds(editor, editor.selection.active.line);
  const result = pasteSubtree(
    commandContext(editor),
    text,
    isPlace(place) ? place : undefined,
    folds,
  );
  return result !== undefined && applyResult(editor, result);
};

const ENTRY_KEYS: Record<EntrySortKey, string> = {
  a: "Alphabetically",
  n: "Numerically",
  p: "By priority",
  r: "By property",
  o: "By TODO state",
  t: "By time",
  s: "By scheduled date",
  d: "By deadline",
  c: "By creation date",
  k: "By clocked time",
};

const LIST_KEYS: Record<ListSortKey, string> = {
  a: "Alphabetically",
  n: "Numerically",
  t: "By time",
  x: "By checkbox",
};

const TABLE_KEYS: Record<TableSortKey, string> = {
  a: "Alphabetically",
  n: "Numerically",
  t: "By time",
};

/** Asks for a sort key as Org does: its letter, or the capital letter for the reverse order. */
const pickSort = <Key extends string>(
  title: string,
  keys: Record<Key, string>,
): Promise<SortOptions<Key> | undefined> => {
  const items = (Object.entries(keys) as [Key, string][]).map(([key, label]) => ({
    key: key as string,
    label,
    value: { key } as SortOptions<Key>,
  }));
  return pickByKey(title, [
    ...items,
    ...items.map(({ key, label, value }) => ({
      key: key.toUpperCase(),
      label: `${label}, reversed`,
      value: { ...value, reverse: true },
    })),
  ]);
};

const withProperty = async (
  ctx: CommandContext,
  options: SortOptions<EntrySortKey> | undefined,
): Promise<SortOptions<EntrySortKey> | undefined> => {
  if (options?.key !== "r" || options.property !== undefined) return options;
  const property = await vscode.window.showQuickPick(usedPropertyKeys(ctx), {
    title: "Property",
  });
  return property === undefined ? undefined : { ...options, property };
};

const givenSort = <Key extends string>(
  given: unknown,
  keys: Record<Key, string>,
): SortOptions<Key> | undefined => {
  const options = given as SortOptions<Key> | undefined;
  return options?.key !== undefined && options.key in keys ? options : undefined;
};

/** `org-sort`: the rows in a table, the list when the cursor's line starts an item, entries anywhere else. */
const sort = async (editor: vscode.TextEditor, given: unknown): Promise<boolean> => {
  const ctx = commandContext(editor);
  const sortHere = async (): Promise<EditResult | undefined> => {
    const { start } = ctx.selection;
    if (tableAt({ ...ctx, cursor: start }) !== undefined) {
      const options =
        givenSort(given, TABLE_KEYS) ?? (await pickSort("Sort table", TABLE_KEYS));
      return options && sortTable(commandContext(editor), options);
    }
    if (onItemLine(ctx)) {
      const options = givenSort(given, LIST_KEYS) ?? (await pickSort("Sort list", LIST_KEYS));
      return options && sortList(commandContext(editor), options);
    }
    const options = await withProperty(
      ctx,
      givenSort(given, ENTRY_KEYS) ?? (await pickSort("Sort entries", ENTRY_KEYS)),
    );
    return options && sortEntries(commandContext(editor), options);
  };
  const result = await sortHere();
  return result !== undefined && applyResult(editor, result);
};

const drawer = async (editor: vscode.TextEditor, given: unknown): Promise<boolean> => {
  const name =
    typeof given === "string" ? given : await vscode.window.showInputBox({ title: "Drawer" });
  if (name === undefined) return false;
  const result = insertDrawer(commandContext(editor), name);
  return result !== undefined && applyResult(editor, result);
};

const toHeading = async (editor: vscode.TextEditor, stars: unknown): Promise<boolean> => {
  const result = toggleHeading(commandContext(editor), numberOf(stars));
  return result !== undefined && applyResult(editor, result);
};

type EditorCommand = (editor: vscode.TextEditor, given: unknown) => Promise<boolean>;

/**
 * What Org takes as a prefix argument or asks for can be given as an argument
 * instead: how many subtrees to take or how far up to mark, the level to
 * paste at, the sort key, the drawer's name, the stars of a new heading,
 * whether lines become a single item.
 */
const COMMANDS: Record<string, EditorCommand> = {
  "org.markSubtree": (editor, up) =>
    applyResult(editor, markSubtree(commandContext(editor), numberOf(up))),
  "org.copySubtree": (editor, count) => take(editor, numberOf(count), false),
  "org.cutSubtree": (editor, count) => take(editor, numberOf(count), true),
  "org.pasteSubtree": paste,
  "org.sort": sort,
  "org.toggleHeading": toHeading,
  "org.toggleItem": (editor, single) =>
    applyResult(editor, toggleItem(commandContext(editor), single === true)),
  "org.insertDrawer": drawer,
};

/** Registers the commands on whole subtrees, sorting, drawers and what turns lines into headings and items. */
export function registerSubtrees(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    ...Object.entries(COMMANDS).map(([id, command]) =>
      vscode.commands.registerCommand(id, async (given?: unknown) => {
        const editor = vscode.window.activeTextEditor;
        return editor ? command(editor, given) : false;
      }),
    ),
  );
}
