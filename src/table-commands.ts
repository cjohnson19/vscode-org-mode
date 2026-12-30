import * as vscode from "vscode";
import {
  applyResult,
  commandContext,
  registerCoreCommand,
  runCoreCommand,
} from "./core-command";
import { CoreCommand } from "./core/edit";
import {
  alignTable,
  deleteTableColumn,
  insertTableColumn,
  insertTableRow,
  insertTableRule,
  killTableRow,
  moveTableColumnLeft,
  moveTableColumnRight,
  moveTableRowDown,
  moveTableRowUp,
  nextTableField,
  nextTableRow,
  previousTableField,
  rotateTableMarks,
  tableRuleAndMove,
} from "./core/table-commands";
import {
  TableSeparator,
  convertRegionToTable,
  createTable,
  isTableSize,
} from "./core/table-create";
import {
  iterateBufferTables,
  iterateTable,
  recalculateBufferTables,
  recalculateTable,
  recalculateTableLine,
} from "./core/table-recalc";
import { sumTable } from "./core/table-sum";
import { editorConfig } from "./org-document";

const COMMANDS: [string, CoreCommand][] = [
  ["org.tableAlign", alignTable],
  ["org.tableNextField", nextTableField],
  ["org.tablePreviousField", previousTableField],
  ["org.tableNextRow", nextTableRow],
  ["org.tableInsertColumn", insertTableColumn],
  ["org.tableDeleteColumn", deleteTableColumn],
  ["org.tableMoveColumnLeft", moveTableColumnLeft],
  ["org.tableMoveColumnRight", moveTableColumnRight],
  ["org.tableInsertRow", insertTableRow],
  ["org.tableKillRow", killTableRow],
  ["org.tableMoveRowUp", moveTableRowUp],
  ["org.tableMoveRowDown", moveTableRowDown],
  ["org.tableInsertHline", insertTableRule],
  ["org.tableHlineAndMove", tableRuleAndMove],
  ["org.tableRecalculateLine", recalculateTableLine],
  ["org.tableRecalculate", recalculateTable],
  ["org.tableIterate", iterateTable],
  ["org.tableRecalculateBufferTables", recalculateBufferTables],
  ["org.tableIterateBufferTables", iterateBufferTables],
  ["org.tableRotateRecalcMarks", rotateTableMarks],
];

interface SeparatorItem extends vscode.QuickPickItem {
  separator?: TableSeparator;
}

const SEPARATORS: SeparatorItem[] = [
  {
    label: "Automatic",
    description: "tabs when every line has one, else commas, else spaces",
    separator: "auto",
  },
  { label: "Commas", description: "read the lines as CSV", separator: "comma" },
  { label: "Tabs", separator: "tab" },
  { label: "Spaces", separator: { spaces: 1 } },
  { label: "Two or more spaces", separator: { spaces: 2 } },
  { label: "Regular expression…" },
];

const isRegExp = (source: string): boolean => {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
};

/** A separator given as a command argument, as a keybinding's `args` would. */
const separatorOf = (value: unknown): TableSeparator | undefined => {
  if (value === "auto" || value === "comma" || value === "tab") return value;
  if (typeof value !== "object" || value === null) return undefined;
  const { spaces, regexp } = value as { spaces?: unknown; regexp?: unknown };
  if (typeof spaces === "number") return { spaces };
  return typeof regexp === "string" && isRegExp(regexp) ? { regexp } : undefined;
};

async function pickSeparator(): Promise<TableSeparator | undefined> {
  const item = await vscode.window.showQuickPick(SEPARATORS, {
    placeHolder: "Split the selected lines into fields at",
  });
  if (item === undefined || item.separator !== undefined) return item?.separator;
  const regexp = await vscode.window.showInputBox({
    prompt: "Regular expression that separates the fields",
    validateInput: (value) =>
      value !== "" && isRegExp(value) ? undefined : "Not a regular expression",
  });
  return regexp === undefined ? undefined : { regexp };
}

async function convertRegion(
  editor: vscode.TextEditor,
  argument?: unknown,
): Promise<boolean> {
  if (editor.selection.isEmpty) {
    vscode.window.setStatusBarMessage("Select the lines to turn into a table", 5000);
    return false;
  }
  const separator = separatorOf(argument) ?? (await pickSeparator());
  return separator === undefined
    ? false
    : runCoreCommand(editor, (ctx) => convertRegionToTable(ctx, separator));
}

async function askSize(editor: vscode.TextEditor): Promise<string | undefined> {
  return vscode.window.showInputBox({
    prompt: "Table size, Columns x Rows",
    value: editorConfig(editor.document.uri).get("tableDefaultSize", "5x2"),
    validateInput: (value) =>
      isTableSize(value) ? undefined : "Give the size as Columns x Rows, like 5x2",
  });
}

/** Org's C-c |: a table out of the selection when there is one, else a new empty table. */
async function createOrConvert(
  editor: vscode.TextEditor,
  argument?: unknown,
): Promise<boolean> {
  if (!editor.selection.isEmpty) {
    return runCoreCommand(editor, (ctx) => convertRegionToTable(ctx));
  }
  const size = typeof argument === "string" ? argument : await askSize(editor);
  return size === undefined
    ? false
    : runCoreCommand(editor, (ctx) => createTable(ctx, size));
}

type EditorCommand = (
  editor: vscode.TextEditor,
  argument?: unknown,
) => Promise<boolean>;

const registerEditorCommand = (
  context: vscode.ExtensionContext,
  id: string,
  command: EditorCommand,
): void => {
  context.subscriptions.push(
    vscode.commands.registerCommand(id, async (argument?: unknown) => {
      const editor = vscode.window.activeTextEditor;
      return editor ? command(editor, argument) : false;
    }),
  );
};

/** C-c +: tells the total and copies it, as Org puts it in the kill ring. */
async function sum(editor: vscode.TextEditor): Promise<boolean> {
  const result = sumTable(commandContext(editor));
  if (result === undefined) return false;
  if (result.total !== undefined) await vscode.env.clipboard.writeText(result.total);
  return applyResult(editor, result);
}

export function registerTables(context: vscode.ExtensionContext): void {
  COMMANDS.forEach(([id, command]) => registerCoreCommand(context, id, command));
  registerEditorCommand(context, "org.tableCreate", createOrConvert);
  registerEditorCommand(context, "org.tableConvertRegion", convertRegion);
  registerEditorCommand(context, "org.tableSum", sum);
}
