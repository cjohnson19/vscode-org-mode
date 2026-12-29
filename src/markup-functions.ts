import * as vscode from "vscode";
import { runCoreCommand } from "./core-command";
import { EMPHASIS_MARKERS, NO_EMPHASIS, emphasize } from "./core/emphasis";
import { pickByKey } from "./pick-by-key";

const NAMES: Record<string, string> = {
  "*": "Bold",
  "/": "Italic",
  _: "Underline",
  "=": "Verbatim",
  "~": "Code",
  "+": "Strike-through",
};

const pickMarker = (): Promise<string | undefined> =>
  pickByKey<string>("Emphasis marker", [
    ...EMPHASIS_MARKERS.map((marker) => ({ label: NAMES[marker], key: marker, value: marker })),
    { label: "Remove emphasis", key: NO_EMPHASIS, value: NO_EMPHASIS },
  ]);

/** `org-emphasize` with `marker`, or with the one picked when none is given. */
const emphasizeWith = (fixed?: string) => async (given?: unknown): Promise<boolean> => {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return false;
  const marker = fixed ?? (typeof given === "string" ? given : await pickMarker());
  return marker === undefined
    ? false
    : runCoreCommand(editor, (ctx) => emphasize(ctx, marker));
};

/** Makes the cursor's line fixed-width text by starting it with a colon. */
function literal(editor: vscode.TextEditor, edit: vscode.TextEditorEdit): void {
  edit.insert(new vscode.Position(editor.selection.active.line, 0), ": ");
}

const MARKER_COMMANDS: [string, string][] = [
  ["org.bold", "*"],
  ["org.italic", "/"],
  ["org.underline", "_"],
  ["org.verbose", "="],
  ["org.code", "~"],
  ["org.strikeThrough", "+"],
];

export function registerMarkup(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("org.emphasize", emphasizeWith()),
    ...MARKER_COMMANDS.map(([id, marker]) =>
      vscode.commands.registerCommand(id, emphasizeWith(marker)),
    ),
    vscode.commands.registerTextEditorCommand("org.literal", literal),
  );
}
