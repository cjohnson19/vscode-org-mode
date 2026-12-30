import * as vscode from "vscode";
import { runCoreCommand } from "./core-command";
import { CursorFlag } from "./core/context";
import { CoreCommand } from "./core/edit";
import * as keys from "./core/keys";
import {
  nextTableField,
  previousTableField,
  returnInTable,
} from "./core/table-commands";
import { recalculateTableLine } from "./core/table-recalc";
import { ctrlCMinus, ctrlCStar } from "./core/toggle";
import { editorFlags } from "./org-context";
import { propertyActionAtDrawer, setTagsAtHeading } from "./task-commands";
import { cycle, globalCycle } from "./visibility";

// Org gives a handful of keys a meaning that depends on what the cursor is
// on. Each command here is one of those keys: it tries the contexts in Org's
// order and, where Org falls back to the key's ordinary meaning, runs the
// editor's own command for it. The parts that only change text are in
// core/keys.ts; this adds the ones that fold, prompt or run something.

/** Does something at the cursor and says whether it applied. */
export type KeyHandler = (editor: vscode.TextEditor) => Promise<boolean> | boolean;

const core =
  (command: CoreCommand): KeyHandler =>
  (editor) =>
    runCoreCommand(editor, command);

const firstHandled = (editor: vscode.TextEditor, handlers: KeyHandler[]): Promise<boolean> =>
  handlers.reduce<Promise<boolean>>(
    async (handled, handler) => (await handled) || handler(editor),
    Promise.resolve(false),
  );

const say = (message: string): void => {
  vscode.window.setStatusBarMessage(message, 3000);
};

const at =
  (flag: CursorFlag, handler: KeyHandler): KeyHandler =>
  (editor) =>
    editorFlags(editor).includes(flag) ? handler(editor) : false;

const updateClock: KeyHandler = async () => {
  await vscode.commands.executeCommand("org.updateclock");
  return true;
};

/**
 * C-c C-c on a `#+KEYWORD:` line makes Org read the file's settings again.
 * They are read on every change here, so there is nothing to do but say so.
 */
const refreshSetup: KeyHandler = () => {
  say("Local setup has been refreshed");
  return true;
};

const ctrlCCtrlCHandlers: KeyHandler[] = [];

/** `org-ctrl-c-ctrl-c-hook`: lets a feature claim C-c C-c before the built-in contexts. */
export const addCtrlCCtrlCHandler = (handler: KeyHandler): void => {
  ctrlCCtrlCHandlers.push(handler);
};

interface KeyCommand {
  id: string;
  handlers: KeyHandler[];
  /** The editor command the key runs where Org has no meaning for it. */
  fallback?: { command: string; args?: unknown };
  /** What to say when there is no fallback and nothing applied. */
  nothing?: string;
  /**
   * The key keeps the editor's meaning while text is selected: the fallback
   * runs. The editor is asked here, and `editorHasSelection` is left out of
   * the key's when clause, because VS Code works that out only when the
   * selection changes: a file that opens with the cursor at its start
   * inherits the answer of the file shown before it.
   */
  yieldsToSelection?: true;
}

const SPECIAL_CONTEXT =
  "This command is active in special context like tables, headlines or items";

const KEY_COMMANDS: KeyCommand[] = [
  {
    id: "org.tab",
    handlers: [core(nextTableField), cycle],
    fallback: { command: "tab" },
    yieldsToSelection: true,
  },
  {
    id: "org.shiftTab",
    handlers: [
      core(previousTableField),
      async (editor) => {
        await globalCycle(editor);
        return true;
      },
    ],
    fallback: { command: "outdent" },
    yieldsToSelection: true,
  },
  {
    id: "org.return",
    handlers: [core(returnInTable)],
    fallback: { command: "type", args: { text: "\n" } },
    yieldsToSelection: true,
  },
  { id: "org.metaReturn", handlers: [core(keys.metaReturn)] },
  { id: "org.shiftMetaReturn", handlers: [core(keys.shiftMetaReturn)] },
  {
    id: "org.metaLeft",
    handlers: [core(keys.metaLeft)],
    fallback: { command: "cursorWordLeft" },
  },
  {
    id: "org.metaRight",
    handlers: [core(keys.metaRight)],
    fallback: { command: "cursorWordEndRight" },
  },
  {
    id: "org.metaUp",
    handlers: [core(keys.metaUp)],
    fallback: { command: "editor.action.moveLinesUpAction" },
  },
  {
    id: "org.metaDown",
    handlers: [core(keys.metaDown)],
    fallback: { command: "editor.action.moveLinesDownAction" },
  },
  { id: "org.shiftMetaLeft", handlers: [core(keys.shiftMetaLeft)], nothing: SPECIAL_CONTEXT },
  { id: "org.shiftMetaRight", handlers: [core(keys.shiftMetaRight)], nothing: SPECIAL_CONTEXT },
  {
    id: "org.shiftMetaUp",
    handlers: [core(keys.shiftMetaUp)],
    fallback: { command: "editor.action.moveLinesUpAction" },
  },
  {
    id: "org.shiftMetaDown",
    handlers: [core(keys.shiftMetaDown)],
    fallback: { command: "editor.action.moveLinesDownAction" },
  },
  {
    id: "org.shiftUp",
    handlers: [core(keys.shiftUp)],
    fallback: { command: "cursorUpSelect" },
    yieldsToSelection: true,
  },
  {
    id: "org.shiftDown",
    handlers: [core(keys.shiftDown)],
    fallback: { command: "cursorDownSelect" },
    yieldsToSelection: true,
  },
  {
    id: "org.shiftLeft",
    handlers: [core(keys.shiftLeft)],
    fallback: { command: "cursorLeftSelect" },
    yieldsToSelection: true,
  },
  {
    id: "org.shiftRight",
    handlers: [core(keys.shiftRight)],
    fallback: { command: "cursorRightSelect" },
    yieldsToSelection: true,
  },
  {
    id: "org.ctrlCStar",
    handlers: [core(recalculateTableLine), core(ctrlCStar)],
    nothing: "C-c * can do nothing useful here",
  },
  {
    id: "org.ctrlCMinus",
    handlers: [core(ctrlCMinus)],
    nothing: "C-c - can do nothing useful here",
  },
  {
    id: "org.ctrlCCtrlC",
    handlers: [
      (editor) => firstHandled(editor, ctrlCCtrlCHandlers),
      core(keys.ctrlCCtrlCInText),
      at("clock", updateClock),
      propertyActionAtDrawer,
      core(keys.ctrlCCtrlCAtItem),
      setTagsAtHeading,
      at("keyword", refreshSetup),
    ],
    nothing: "C-c C-c can do nothing useful here",
  },
];

const hasSelection = (editor: vscode.TextEditor): boolean =>
  editor.selections.some((selection) => !selection.isEmpty);

async function run(command: KeyCommand): Promise<boolean> {
  const { handlers, fallback, nothing } = command;
  const editor = vscode.window.activeTextEditor;
  if (!editor) return false;
  const yields = command.yieldsToSelection === true && hasSelection(editor);
  if (!yields && (await firstHandled(editor, handlers))) return true;
  if (fallback) await vscode.commands.executeCommand(fallback.command, fallback.args);
  else if (nothing) say(nothing);
  return false;
}

export function registerOrgKeys(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    ...KEY_COMMANDS.map((command) =>
      vscode.commands.registerCommand(command.id, () => run(command)),
    ),
  );
}
