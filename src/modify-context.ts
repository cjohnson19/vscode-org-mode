import * as vscode from "vscode";
import { runCoreCommand } from "./core-command";
import { CoreCommand, firstOf } from "./core/edit";
import { timestampDownDay, timestampUpDay } from "./core/timestamp-commands";
import { todoLeft, todoRight } from "./core/todo";

/** Org's S-RIGHT: the timestamp at the cursor a day later, else the heading's next TODO state. */
export const incrementContext: CoreCommand = firstOf(
  (ctx) => timestampUpDay(ctx),
  todoRight,
);

/** Org's S-LEFT: a day earlier, or the previous TODO state. */
export const decrementContext: CoreCommand = firstOf(
  (ctx) => timestampDownDay(ctx),
  todoLeft,
);

export function registerModifyContext(context: vscode.ExtensionContext): void {
  const register = (id: string, command: CoreCommand) =>
    context.subscriptions.push(
      vscode.commands.registerCommand(id, async () => {
        const editor = vscode.window.activeTextEditor;
        if (editor && !(await runCoreCommand(editor, command))) {
          vscode.window.showErrorMessage("No context to modify");
        }
      }),
    );
  register("org.incrementContext", incrementContext);
  register("org.decrementContext", decrementContext);
}
