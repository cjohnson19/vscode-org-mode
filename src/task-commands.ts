import * as vscode from "vscode";
import { applyResult, commandContext, registerCoreCommand } from "./core-command";
import { CheckboxMode, toggleCheckbox } from "./core/checkboxes";
import { CommandContext, CoreCommand, EditResult } from "./core/edit";
import { addNote } from "./core/log-note";
import { PriorityAction, priority, priorityChoices } from "./core/priority";
import {
  deleteEntryProperty,
  deletePropertyGlobally,
  entryProperty,
  entryPropertyKeys,
  inPropertyDrawer,
  propertyKeys,
  propertyValues,
  setEntryProperty,
  usedPropertyKeys,
} from "./core/properties";
import { repeatable } from "./core/repeat";
import { entryAtCursor, ownerAtCursor } from "./core/selection";
import { updateStatistics } from "./core/statistics";
import { parseTags, setTags, tagCandidates, tagsAtCursor } from "./core/tags";
import { TodoAction, TodoOptions, hasFastKeys, todo, todoChoices } from "./core/todo";
import { parsedDocument } from "./org-document";
import { pickByKey } from "./pick-by-key";

type Handler = (editor: vscode.TextEditor, ...args: unknown[]) => Promise<unknown>;

const register = (
  context: vscode.ExtensionContext,
  id: string,
  handler: Handler,
): void => {
  context.subscriptions.push(
    vscode.commands.registerCommand(id, async (...args: unknown[]) => {
      const editor = vscode.window.activeTextEditor;
      return editor ? handler(editor, ...args) : false;
    }),
  );
};

/** Runs a core command and tells the user when it has nothing to act on. */
const run = async (
  editor: vscode.TextEditor,
  command: CoreCommand,
  missing: string,
): Promise<boolean> => {
  const result = command(commandContext(editor));
  if (result === undefined) {
    vscode.window.setStatusBarMessage(missing, 5000);
    return false;
  }
  return applyResult(editor, result);
};

const NO_ENTRY = "Not in an entry: there is no heading above the cursor";

const pickTodoState = (ctx: CommandContext): Promise<TodoAction | undefined> =>
  pickByKey<TodoAction>("TODO state", [
    ...todoChoices(ctx).map(({ keyword, fastKey, done }) => ({
      label: keyword,
      description: done ? "done" : undefined,
      key: fastKey,
      value: { keyword },
    })),
    { label: "No state", key: " ", value: "none" as const },
  ]);

/**
 * C-c C-t. A state passed as an argument is set directly; otherwise the
 * command cycles, or asks when the file's keywords declare selection keys.
 */
const changeTodo =
  (alwaysAsk: boolean, options: TodoOptions = {}): Handler =>
  async (editor, state) => {
    const ctx = commandContext(editor);
    const asks =
      alwaysAsk ||
      (hasFastKeys(ctx) && ctx.config.get("useFastTodoSelection", true));
    const action: TodoAction | undefined =
      typeof state === "string"
        ? { keyword: state }
        : asks
          ? await pickTodoState(ctx)
          : "cycle";
    if (action === undefined) return false;
    return run(
      editor,
      repeatable("org.todo", (current, repeated) => todo(current, action, { ...options, repeated })),
      NO_ENTRY,
    );
  };

const pickPriority = (ctx: CommandContext): Promise<PriorityAction | undefined> =>
  pickByKey<PriorityAction>("Priority", [
    ...priorityChoices(ctx).map((value) => ({
      label: `[#${value}]`,
      key: value.length === 1 ? value.toLowerCase() : null,
      alias: value,
      value: { value },
    })),
    { label: "Remove priority", key: " ", value: "remove" as const },
  ]);

/** C-c , with a prompt, or directly with a priority passed as an argument. */
const changePriority: Handler = async (editor, value) => {
  const action =
    typeof value === "string"
      ? value === "" || value === " "
        ? ("remove" as const)
        : { value }
      : await pickPriority(commandContext(editor));
  return action === undefined
    ? false
    : run(editor, (ctx) => priority(ctx, action), NO_ENTRY);
};

const NEW_TAGS: vscode.QuickPickItem = { label: "$(add) New tags…" };

/** Asks for the tags of the entry at the cursor; undefined when the prompt is dismissed. */
const askTags = async (ctx: CommandContext): Promise<string[] | undefined> => {
  const current = tagsAtCursor(ctx);
  const known = tagCandidates(ctx);
  const typeTags = () =>
    vscode.window.showInputBox({
      title: "Tags",
      prompt: "Separate tags with colons or spaces",
      value: known.length === 0 ? current.join(":") : "",
    });
  if (known.length === 0) {
    const typed = await typeTags();
    return typed === undefined ? undefined : parseTags(typed);
  }
  const picked = await vscode.window.showQuickPick(
    [
      ...known.map((label) => ({ label, picked: current.includes(label) })),
      NEW_TAGS,
    ],
    { canPickMany: true, title: "Tags" },
  );
  if (picked === undefined) return undefined;
  const chosen = picked.filter((item) => item !== NEW_TAGS).map(({ label }) => label);
  if (!picked.includes(NEW_TAGS)) return chosen;
  const typed = await typeTags();
  return typed === undefined ? undefined : parseTags([...chosen, typed].join(":"));
};

/** C-c C-q, or directly with a list of tags passed as an argument. */
const changeTags: Handler = async (editor, given) => {
  const ctx = commandContext(editor);
  if (entryAtCursor(ctx) === null && ctx.selection.start === ctx.selection.end) {
    vscode.window.setStatusBarMessage(NO_ENTRY, 5000);
    return false;
  }
  const tags = Array.isArray(given) ? given.map(String) : await askTags(ctx);
  return tags === undefined
    ? false
    : run(editor, (current) => setTags(current, tags), NO_ENTRY);
};

/**
 * A pick list that also takes what was typed when it names none of the
 * items, since property names and values are free text. `typedFirst` makes
 * Enter take the typed text over an item that merely starts with it.
 */
const pickOrType = (
  title: string,
  choices: string[],
  typedFirst = false,
): Promise<string | undefined> =>
  new Promise((resolve) => {
    const pick = vscode.window.createQuickPick();
    const finish = (value: string | undefined) => {
      resolve(value);
      pick.dispose();
    };
    const known = choices.map((label) => ({ label }));
    pick.title = title;
    pick.items = known;
    pick.onDidChangeValue((value) => {
      const typed = value.trim();
      const added =
        typed === "" || choices.includes(typed)
          ? []
          : [{ label: typed, description: "new" }];
      pick.items = typedFirst ? [...added, ...known] : [...known, ...added];
    });
    pick.onDidAccept(() => finish(pick.selectedItems[0]?.label ?? pick.value.trim()));
    pick.onDidHide(() => finish(undefined));
    pick.show();
  });

/** C-c C-x p, or directly with a name and value passed as arguments. */
const changeProperty: Handler = async (editor, givenKey, givenValue) => {
  const ctx = commandContext(editor);
  const key =
    typeof givenKey === "string"
      ? givenKey
      : await pickOrType("Property", propertyKeys(ctx));
  if (!key) return false;
  const current = entryProperty(ctx, ownerAtCursor(ctx), key);
  const value =
    typeof givenValue === "string"
      ? givenValue
      : await pickOrType(
          `${key} value${current ? ` [${current}]` : ""}`,
          propertyValues(ctx, key),
          true,
        );
  return value === undefined
    ? false
    : run(editor, (now) => setEntryProperty(now, key, value), NO_ENTRY);
};

const report = (message: string): false => {
  vscode.window.setStatusBarMessage(message, 5000);
  return false;
};

/** Deletes a property of the entry at the cursor, asking which when it has several. */
const removeProperty: Handler = async (editor, given) => {
  const keys = entryPropertyKeys(commandContext(editor));
  if (keys.length === 0) return report("No property to delete in this entry");
  const key =
    typeof given === "string"
      ? given
      : keys.length === 1
        ? keys[0]
        : await vscode.window.showQuickPick(keys, { title: "Delete property" });
  return key === undefined
    ? false
    : run(editor, (ctx) => deleteEntryProperty(ctx, key), NO_ENTRY);
};

const removePropertyGlobally: Handler = async (editor, given) => {
  const key =
    typeof given === "string"
      ? given
      : await vscode.window.showQuickPick(usedPropertyKeys(commandContext(editor)), {
          title: "Delete property from every entry",
        });
  return key === undefined
    ? false
    : run(editor, (ctx) => deletePropertyGlobally(ctx, key), NO_ENTRY);
};

/** Org's menu of property actions. */
const propertyAction: Handler = async () => {
  const command = await pickByKey<string>("Property action", [
    { label: "Set property", key: "s", value: "org.setProperty" },
    { label: "Delete property", key: "d", value: "org.deleteProperty" },
    { label: "Delete property globally", key: "D", value: "org.deletePropertyGlobally" },
  ]);
  return command === undefined ? false : vscode.commands.executeCommand(command);
};

const onHeadingLine = (editor: vscode.TextEditor): boolean =>
  /^\*+ /.test(editor.document.lineAt(editor.selection.active.line).text);

/** C-c C-c on a heading: asks for its tags. False when the cursor is not on a heading line. */
export const setTagsAtHeading = async (editor: vscode.TextEditor): Promise<boolean> =>
  onHeadingLine(editor) && (await changeTags(editor)) !== false;

/** C-c C-c in a property drawer: the property menu. False anywhere else. */
export const propertyActionAtDrawer = async (
  editor: vscode.TextEditor,
): Promise<boolean> =>
  inPropertyDrawer(commandContext(editor)) && (await propertyAction(editor)) !== false;

const checkbox =
  (mode: CheckboxMode): Handler =>
  (editor) =>
    run(
      editor,
      (ctx) => toggleCheckbox(ctx, mode),
      "Not at a list item or heading, and nothing is selected",
    );

const TAG_BEFORE_CURSOR = /(?:^|[ \t]):(?:[^ \t:]+:)*([^ \t:]*)$/;

/** Offers the file's tags while a tag is being typed at the end of a heading. */
const tagCompletion: vscode.CompletionItemProvider = {
  provideCompletionItems(document, position) {
    const line = document.lineAt(position.line).text;
    const typed = TAG_BEFORE_CURSOR.exec(line.slice(0, position.character));
    if (!/^\*+ /.test(line) || typed === null) return undefined;
    const range = new vscode.Range(
      position.translate(0, -typed[1].length),
      position,
    );
    const closed = line.charAt(position.character) === ":";
    return tagCandidates(parsedDocument(document)).map((tag) => {
      const item = new vscode.CompletionItem(tag, vscode.CompletionItemKind.Keyword);
      item.range = range;
      item.insertText = closed ? tag : `${tag}:`;
      return item;
    });
  },
};

const stepPriority = (id: string, action: "up" | "down"): CoreCommand =>
  repeatable(id, (ctx, repeated) => priority(ctx, action, { repeated }));

const fixed =
  (command: (ctx: CommandContext) => EditResult | undefined): Handler =>
  (editor) =>
    run(editor, command, NO_ENTRY);

export function registerTasks(context: vscode.ExtensionContext): void {
  register(context, "org.todo", changeTodo(false));
  register(context, "org.todoSelect", changeTodo(true));
  register(context, "org.todoWithNote", changeTodo(false, { note: true }));
  register(context, "org.todoCancelRepeater", changeTodo(false, { cancelRepeater: true }));
  register(context, "org.addNote", fixed(addNote));
  register(context, "org.todoNextSet", fixed((ctx) => todo(ctx, "nextset")));
  register(context, "org.todoPreviousSet", fixed((ctx) => todo(ctx, "previousset")));
  register(context, "org.priority", changePriority);
  register(context, "org.priorityUp", fixed(stepPriority("org.priorityUp", "up")));
  register(context, "org.priorityDown", fixed(stepPriority("org.priorityDown", "down")));
  register(context, "org.toggleCheckbox", checkbox("toggle"));
  register(context, "org.toggleCheckboxPresence", checkbox("presence"));
  register(context, "org.setCheckboxPartial", checkbox("partial"));
  registerCoreCommand(context, "org.updateStatistics", (ctx) => updateStatistics(ctx));
  registerCoreCommand(context, "org.updateAllStatistics", (ctx) =>
    updateStatistics(ctx, true),
  );
  register(context, "org.setTags", changeTags);
  register(context, "org.setProperty", changeProperty);
  register(context, "org.deleteProperty", removeProperty);
  register(context, "org.deletePropertyGlobally", removePropertyGlobally);
  register(context, "org.propertyAction", propertyAction);
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider("org", tagCompletion, ":"),
  );
}
