import * as vscode from "vscode";
import { applyResult, commandContext, registerCoreCommand } from "./core-command";
import {
  PlanningDateKind,
  TimestampOptions,
  insertTimestamp,
  planningPrompt,
  promptPreview,
  removePlanningDate,
  setPlanningDate,
  timestampDown,
  timestampDownDay,
  timestampPrompt,
  timestampUp,
  timestampUpDay,
  toggleTimestampType,
} from "./core/timestamp-commands";

/** What a keybinding or another command can pass to skip the prompt. */
interface DateArgs {
  /** The answer to the date prompt, as it would be typed there. */
  input?: string;
  /** Write a time even when the answer has none, as C-u does. */
  withTime?: boolean;
}

/**
 * Org's date prompt as an input box: the line under it shows how the answer
 * so far is read. Undefined when the box is dismissed.
 */
export function askForDate(
  title: string,
  initialInput: string,
  preview: (answer: string) => string,
): Promise<string | undefined> {
  const box = vscode.window.createInputBox();
  box.title = title;
  box.value = initialInput;
  box.placeholder = "+1d, fri, 2/15 10:00, 11am-1pm; empty takes the default";
  box.prompt = preview(initialInput);
  return new Promise((resolve) => {
    box.onDidChangeValue((answer) => {
      box.prompt = preview(answer);
    });
    box.onDidAccept(() => {
      resolve(box.value);
      box.hide();
    });
    box.onDidHide(() => {
      resolve(undefined);
      box.dispose();
    });
    box.show();
  });
}

interface Place {
  uri: string;
  version: number;
  offset: number;
}

const placeOf = ({ document, selection }: vscode.TextEditor): Place => ({
  uri: document.uri.toString(),
  version: document.version,
  offset: document.offsetAt(selection.active),
});

const samePlace = (a: Place, b: Place): boolean =>
  a.uri === b.uri && a.version === b.version && a.offset === b.offset;

/**
 * Where the last timestamp command left the cursor. Running one again from
 * there, with nothing done in between, makes a range, as Org does when the
 * command is repeated.
 */
let lastStamp: Place | undefined;

interface StampCommand {
  title: string;
  inactive: boolean;
  /** Take the current time and do not prompt, as C-u C-u does. */
  current: boolean;
}

async function stamp(command: StampCommand, args: DateArgs = {}): Promise<boolean> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return false;
  const options: TimestampOptions = {
    inactive: command.inactive,
    withTime: args.withTime,
    current: command.current,
    range: lastStamp !== undefined && samePlace(lastStamp, placeOf(editor)),
  };
  const ctx = commandContext(editor);
  const prompt = timestampPrompt(ctx);
  const answer = command.current
    ? ""
    : (args.input ??
      (await askForDate(command.title, prompt.initialInput, (typed) =>
        promptPreview(ctx, typed, prompt, options),
      )));
  if (answer === undefined) return false;
  const applied = await applyResult(
    editor,
    insertTimestamp(commandContext(editor), answer, options),
  );
  lastStamp = applied ? placeOf(editor) : undefined;
  return applied;
}

async function plan(
  kind: PlanningDateKind,
  title: string,
  args: DateArgs = {},
): Promise<boolean> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return false;
  const ctx = commandContext(editor);
  const prompt = planningPrompt(ctx, kind);
  if (prompt === undefined) {
    vscode.window.setStatusBarMessage("Before the first heading", 5000);
    return false;
  }
  const answer =
    args.input ??
    (await askForDate(title, prompt.initialInput, (typed) =>
      promptPreview(ctx, typed, prompt),
    ));
  if (answer === undefined) return false;
  const result = setPlanningDate(commandContext(editor), kind, answer);
  return result === undefined ? false : applyResult(editor, result);
}

const STAMP_COMMANDS: Record<string, StampCommand> = {
  "org.timestamp": { title: "Timestamp", inactive: false, current: false },
  "org.timestampInactive": { title: "Inactive timestamp", inactive: true, current: false },
  "org.timestampNow": { title: "Timestamp", inactive: false, current: true },
  "org.timestampInactiveNow": { title: "Inactive timestamp", inactive: true, current: true },
};

export function registerTime(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    ...Object.keys(STAMP_COMMANDS).map((id) =>
      vscode.commands.registerCommand(id, (args?: DateArgs) => stamp(STAMP_COMMANDS[id], args)),
    ),
    vscode.commands.registerCommand("org.schedule", (args?: DateArgs) =>
      plan("SCHEDULED", "Schedule", args),
    ),
    vscode.commands.registerCommand("org.deadline", (args?: DateArgs) =>
      plan("DEADLINE", "Deadline", args),
    ),
  );
  registerCoreCommand(context, "org.removeSchedule", (ctx) =>
    removePlanningDate(ctx, "SCHEDULED"),
  );
  registerCoreCommand(context, "org.removeDeadline", (ctx) =>
    removePlanningDate(ctx, "DEADLINE"),
  );
  registerCoreCommand(context, "org.timestampUp", timestampUp);
  registerCoreCommand(context, "org.timestampDown", timestampDown);
  registerCoreCommand(context, "org.timestampUpDay", timestampUpDay);
  registerCoreCommand(context, "org.timestampDownDay", timestampDownDay);
  registerCoreCommand(context, "org.toggleTimestampType", toggleTimestampType);
}
