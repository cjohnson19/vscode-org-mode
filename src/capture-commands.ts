import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import {
  CaptureError,
  CaptureTarget,
  CaptureType,
  DEFAULT_TEMPLATES,
  placeCapture,
} from "./core/capture";
import {
  DateParser,
  PromptAnswer,
  TemplatePrompt,
  TemplateValues,
  expandTemplate,
  fillPrompts,
  parseIsoDate,
  takeCursor,
  templatePrompts,
} from "./core/capture-template";
import { minimalChange } from "./core/edit";
import { DEFAULT_TAGS_COLUMN } from "./core/entry";
import { makeLink } from "./core/stored-links";
import { LocalDateTime, localDateTime } from "./core/timestamp";
import { todoKeywordsOf } from "./core/todo-keywords";
import { findEntryById, linksAtCursor, registerLinkCommands } from "./link-commands";
import { registerLinkDisplay } from "./link-display";
import { editorConfig, parseText } from "./org-document";
import { editFile } from "./org-workspace";
import { ensureFile, registerRefile } from "./refile-commands";

/** An entry of the `org.captureTemplates` setting. */
export interface CaptureTemplate {
  /** What is typed to pick the template. */
  key: string;
  description?: string;
  /** What the template makes; an entry when left out. */
  type?: CaptureType;
  target?: {
    type?: CaptureTarget["type"];
    /** Absolute, or relative to `org.directory`; `org.defaultNotesFile` when empty. */
    file?: string;
    headline?: string;
    olp?: string[];
    regexp?: string;
    id?: string;
  };
  template?: string;
  prepend?: boolean;
  /** File the capture at once, without showing it for editing. */
  immediateFinish?: boolean;
  emptyLines?: number;
  emptyLinesBefore?: number;
  emptyLinesAfter?: number;
}

/** What Org offers when no template is configured. */
const DEFAULT_TEMPLATE: CaptureTemplate = {
  key: "t",
  description: "Task",
  type: "entry",
  target: { type: "file+headline", file: "", headline: "Tasks" },
  template: "* TODO %?\n  %u\n  %a",
};

const seams: { parseDate: DateParser } = { parseDate: parseIsoDate };

/** Replaces the ISO-only reader of the dates typed at `%^t`-style prompts. */
export function setCaptureDateParser(parseDate: DateParser): void {
  seams.parseDate = parseDate;
}

/** The templates of the capture editors that are open, by document. */
const sessions = new Map<string, CaptureTemplate>();

const CAPTURE_ACTIVE = "org.captureActive";

const configuredTemplates = (): CaptureTemplate[] => {
  const templates = editorConfig().get<CaptureTemplate[]>("captureTemplates", []);
  return templates.length > 0 ? templates : [DEFAULT_TEMPLATE];
};

async function chooseTemplate(key?: string): Promise<CaptureTemplate | undefined> {
  const templates = configuredTemplates();
  if (key !== undefined) {
    const named = templates.find((template) => template.key === key);
    if (!named) {
      vscode.window.showErrorMessage(`No capture template referred to by "${key}" keys`);
    }
    return named;
  }
  const picked = await vscode.window.showQuickPick(
    templates.map((template) => ({
      label: template.key,
      description: template.description,
      template,
    })),
    { placeHolder: "Select a capture template", matchOnDescription: true },
  );
  return picked?.template;
}

/** What the template's escapes stand for, taken from the editor capture starts in. */
async function sourceValues(now: LocalDateTime): Promise<TemplateValues> {
  const clipboard = await vscode.env.clipboard.readText();
  const values = { now, clipboard, userName: os.userInfo().username };
  const editor = vscode.window.activeTextEditor;
  if (!editor) return values;
  const { document, selection } = editor;
  const initial = document.getText(selection);
  if (document.uri.scheme !== "file") return { ...values, initial };
  const [here] = linksAtCursor(editor, false).links.slice(-1);
  return {
    ...values,
    initial,
    file: document.uri.fsPath,
    annotation: makeLink(here.link, here.description),
    linkProperties: { link: here.link, description: here.description ?? "" },
  };
}

const unique = (values: string[]): string[] => [...new Set(values)];

const ask = (
  prompt: TemplatePrompt,
  now: LocalDateTime,
  clipboard: string,
): Thenable<PromptAnswer | undefined> => {
  const input = (label: string, value?: string): Thenable<string | undefined> =>
    vscode.window.showInputBox({ prompt: label, value });
  switch (prompt.kind) {
    case "tags":
      return input("Tags, separated by colons or spaces").then((typed) =>
        typed?.split(/[\s:,]+/).filter(Boolean),
      );
    case "date":
      return vscode.window
        .showInputBox({
          prompt: prompt.prompt ?? "Date",
          placeHolder: "A date, with a time if wanted; empty for now",
          validateInput: (typed) =>
            seams.parseDate(typed, now) === null ? "Not a date" : undefined,
        })
        .then((typed) =>
          typed === undefined ? undefined : (seams.parseDate(typed, now) ?? undefined),
        );
    case "clipboard":
      return input(prompt.prompt ?? "Clipboard", clipboard);
    case "property":
      return input(`${prompt.prompt ?? "Property"} value`);
    case "string":
      return prompt.completions.length > 0
        ? vscode.window.showQuickPick(
            unique([prompt.defaultValue ?? "", ...prompt.completions].filter(Boolean)),
            { placeHolder: prompt.prompt ?? "Enter string" },
          )
        : input(prompt.prompt ?? "Enter string", prompt.defaultValue ?? undefined);
  }
};

/** The answers to every prompt, in order; undefined once one is dismissed. */
const askAll = (
  prompts: TemplatePrompt[],
  now: LocalDateTime,
  clipboard: string,
): Promise<PromptAnswer[] | undefined> =>
  prompts.reduce<Promise<PromptAnswer[] | undefined>>(async (earlier, prompt) => {
    const answers = await earlier;
    if (answers === undefined) return undefined;
    const answer = await ask(prompt, now, clipboard);
    return answer === undefined ? undefined : [...answers, answer];
  }, Promise.resolve([]));

const expandPath = (file: string): string => {
  const [folder] = vscode.workspace.workspaceFolders ?? [];
  const inWorkspace = file.replace(/\$\{workspaceFolder\}/g, folder?.uri.fsPath ?? "");
  return inWorkspace === "~" || inWorkspace.startsWith("~/")
    ? path.join(os.homedir(), inWorkspace.slice(1))
    : inWorkspace;
};

/** The file a template names: absolute, or in `org.directory`; the default notes file when it names none. */
const notesFile = (file: string | undefined): vscode.Uri => {
  const config = editorConfig();
  const named =
    file && file.trim() !== ""
      ? file
      : config.get("defaultNotesFile", "~/org/notes.org");
  return vscode.Uri.file(
    path.resolve(expandPath(config.get("directory", "~/org")), expandPath(named)),
  );
};

const required = <T>(value: T | undefined, name: string): T => {
  if (value === undefined) {
    throw new CaptureError(`The template's target needs "${name}"`);
  }
  return value;
};

const coreTarget = (target: CaptureTemplate["target"] = {}): CaptureTarget => {
  switch (target.type ?? "file") {
    case "file":
      return { type: "file" };
    case "file+headline":
      return { type: "file+headline", headline: required(target.headline, "headline") };
    case "file+olp":
      return { type: "file+olp", olp: required(target.olp, "olp") };
    case "file+regexp":
      return { type: "file+regexp", regexp: required(target.regexp, "regexp") };
    case "id":
      return { type: "id", id: required(target.id, "id") };
    default:
      throw new CaptureError(`Unknown target type "${target.type}"`);
  }
};

async function targetFile(
  template: CaptureTemplate,
  target: CaptureTarget,
): Promise<vscode.Uri> {
  if (target.type !== "id") return notesFile(template.target?.file);
  const entry = await findEntryById(target.id);
  if (!entry) throw new CaptureError(`Cannot find target ID "${target.id}"`);
  return entry.uri;
}

/** Files `content` where the template says. False, with the reason shown, when it cannot. */
async function fileCapture(template: CaptureTemplate, content: string): Promise<boolean> {
  try {
    const target = coreTarget(template.target);
    const uri = await targetFile(template, target);
    await ensureFile(uri);
    const existing = (await vscode.workspace.openTextDocument(uri)).getText();
    const config = editorConfig(uri);
    const updated = placeCapture(
      existing,
      target,
      template.type ?? "entry",
      content,
      todoKeywordsOf(parseText(existing, config).settings.todo),
      {
        prepend: template.prepend,
        emptyLines: template.emptyLines,
        emptyLinesBefore: template.emptyLinesBefore,
        emptyLinesAfter: template.emptyLinesAfter,
        tagsColumn: config.get("tagsColumn", DEFAULT_TAGS_COLUMN),
      },
    );
    const filed = await editFile(uri, [minimalChange(0, existing, updated)]);
    if (filed) {
      vscode.window.setStatusBarMessage(`Captured to ${path.basename(uri.fsPath)}`, 5000);
    }
    return filed;
  } catch (error) {
    if (!(error instanceof CaptureError)) throw error;
    vscode.window.showErrorMessage(`Capture: ${error.message}`);
    return false;
  }
}

const markCaptureEditor = (editor: vscode.TextEditor | undefined): Thenable<unknown> =>
  vscode.commands.executeCommand(
    "setContext",
    CAPTURE_ACTIVE,
    editor !== undefined && sessions.has(editor.document.uri.toString()),
  );

/** Shows the filled template in an editor of its own, to be finalized or aborted. */
async function openCaptureEditor(
  template: CaptureTemplate,
  text: string,
  cursor: number | null,
): Promise<void> {
  const document = await vscode.workspace.openTextDocument({
    language: "org",
    content: text,
  });
  sessions.set(document.uri.toString(), template);
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  const position = document.positionAt(cursor ?? 0);
  editor.selection = new vscode.Selection(position, position);
  await markCaptureEditor(editor);
  vscode.window.setStatusBarMessage(
    'Capture: "Org: Finalize Capture" files it, "Org: Abort Capture" drops it',
    10000,
  );
}

/**
 * `org-capture`: picks a template (or takes the one with `key`), fills it in,
 * and files it at once or opens it for editing first. Works from any editor,
 * and with none open.
 */
async function capture(key?: string): Promise<boolean> {
  const template = await chooseTemplate(typeof key === "string" ? key : undefined);
  if (!template) return false;
  const now = localDateTime(new Date());
  const values = await sourceValues(now);
  const expanded = expandTemplate(
    template.template ?? DEFAULT_TEMPLATES[template.type ?? "entry"],
    values,
  );
  const answers = await askAll(templatePrompts(expanded), now, values.clipboard ?? "");
  if (answers === undefined) return false;
  const filled = fillPrompts(
    expanded,
    answers,
    editorConfig().get("tagsColumn", DEFAULT_TAGS_COLUMN),
  );
  const { text, cursor } = takeCursor(filled);
  if (template.immediateFinish) return fileCapture(template, text);
  await openCaptureEditor(template, text, cursor);
  return true;
}

const activeCapture = (): vscode.TextEditor | undefined => {
  const editor = vscode.window.activeTextEditor;
  if (editor && sessions.has(editor.document.uri.toString())) return editor;
  vscode.window.showInformationMessage("This is not a capture editor");
  return undefined;
};

async function closeCapture(editor: vscode.TextEditor): Promise<void> {
  sessions.delete(editor.document.uri.toString());
  await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  await markCaptureEditor(vscode.window.activeTextEditor);
}

/** `org-capture-finalize`: files what the capture editor holds and closes it. */
async function finalize(): Promise<boolean> {
  const editor = activeCapture();
  const template = editor && sessions.get(editor.document.uri.toString());
  if (!editor || !template) return false;
  if (!(await fileCapture(template, editor.document.getText()))) return false;
  await closeCapture(editor);
  return true;
}

/** `org-capture-kill`: closes the capture editor and files nothing. */
async function abort(): Promise<boolean> {
  const editor = activeCapture();
  if (!editor) return false;
  await closeCapture(editor);
  vscode.window.setStatusBarMessage("Capture aborted", 5000);
  return true;
}

/** Registers capture, refile, archive, and the link commands and display. */
export function registerCaptureRefileLinks(context: vscode.ExtensionContext): void {
  registerLinkCommands(context);
  registerLinkDisplay(context);
  registerRefile(context);
  context.subscriptions.push(
    vscode.commands.registerCommand("org.capture", capture),
    vscode.commands.registerCommand("org.captureFinalize", finalize),
    vscode.commands.registerCommand("org.captureAbort", abort),
    vscode.window.onDidChangeActiveTextEditor(markCaptureEditor),
    vscode.workspace.onDidCloseTextDocument((document) =>
      sessions.delete(document.uri.toString()),
    ),
  );
}
