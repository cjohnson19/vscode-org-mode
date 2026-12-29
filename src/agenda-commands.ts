import * as path from "path";
import * as vscode from "vscode";
import {
  AGENDA_SCHEME,
  AgendaBuffer,
  ViewRequest,
  activeAgendaEditor,
  createAgendaBuffer,
  onDay,
  onToday,
} from "./agenda-view";
import {
  DateParser,
  EntryActions,
  EntryTarget,
  PlanKind,
  defaultEntryActions,
  parseIsoDate,
  plannedStamp,
  replanned,
  runningClockHeadline,
} from "./core/agenda/actions";
import { Span, shiftSpan, spanName, spanStart } from "./core/agenda/calendar";
import {
  headlineOfItem,
  nextItemLine,
  viewDays,
} from "./core/agenda/locate";
import {
  CustomCommand,
  agendaOptions,
  customCommands,
  defaultSpan,
  spanOf,
} from "./core/agenda/options";
import { agendaStart } from "./core/agenda/render";
import { AgendaItem } from "./core/agenda/types";
import { TextChange } from "./core/edit";
import { Headline } from "./core/element-types";
import {
  LocalDateTime,
  Timestamp,
  dayNumber,
  formatDate,
  formatTime,
  formatTimestamp,
  localDateTime,
  timestampOf,
} from "./core/timestamp";
import { editorConfig } from "./org-document";
import {
  OrgFile,
  agendaFileUris,
  agendaFiles,
  editFile,
  expandHome,
  orgFile,
} from "./org-workspace";

/** What the rest of the extension can put in place of the agenda's own entry edits. */
export interface AgendaHooks {
  /** Replacements for single remote actions, such as a TODO change that logs. */
  actions?: Partial<EntryActions>;
  /** Reads what is typed at a date prompt; the default takes ISO dates only. */
  readDate?: DateParser;
}

type Edit = TextChange[] | null | undefined;

const MESSAGE_TIME = 5000;

const say = (text: string): void => {
  vscode.window.setStatusBarMessage(text, MESSAGE_TIME);
};

const now = (): LocalDateTime => localDateTime(new Date());

const isoOf = (stamp: Timestamp): string =>
  formatDate(stamp.date).slice(0, 10) +
  (stamp.time ? ` ${formatTime(stamp.time)}` : "");

const tagsOf = (input: string): string[] =>
  input.split(/[:\s,]+/).filter((tag) => tag !== "");

const requestOf = (command: CustomCommand): ViewRequest =>
  command.type === "agenda"
    ? {
        type: "agenda",
        span: command.span ?? defaultSpan(editorConfig()),
        start: null,
      }
    : command.type === "todo"
      ? { type: "todo", keywords: command.match || null }
      : {
          type: "tags",
          match: command.match,
          todoOnly: command.type === "tags-todo",
        };

interface Dispatch extends vscode.QuickPickItem {
  key: string;
  run: () => unknown;
}

const samePath = (entry: string, file: string): boolean =>
  path.resolve(expandHome(entry)) === file;

const agendaFileEntries = (): string[] =>
  editorConfig().get<string[]>("agendaFiles", ["**/*.org"]);

const setAgendaFileEntries = (entries: string[]): Thenable<void> =>
  vscode.workspace
    .getConfiguration("org")
    .update(
      "agendaFiles",
      entries,
      vscode.workspace.workspaceFolders?.length
        ? vscode.ConfigurationTarget.Workspace
        : vscode.ConfigurationTarget.Global,
    );

/** The path of the Org file in the active editor, for the agenda file commands. */
const currentOrgFile = (): string | undefined => {
  const document = vscode.window.activeTextEditor?.document;
  if (document?.languageId === "org" && document.uri.scheme === "file") {
    return document.uri.fsPath;
  }
  say("Not in a saved Org file");
  return undefined;
};

/** `org-agenda-file-to-front`. */
const fileToFront = async (): Promise<void> => {
  const file = currentOrgFile();
  if (file === undefined) return;
  const entries = agendaFileEntries();
  const rest = entries.filter(
    (entry) => !samePath(entry, file) && !samePath(entry.replace(/^!/, ""), file),
  );
  const listed = entries.some((entry) => samePath(entry, file));
  await setAgendaFileEntries([file, ...rest]);
  say(
    listed
      ? "File moved to front of agenda file list"
      : "File added to front of agenda file list",
  );
};

/**
 * `org-remove-file`. A file that a pattern or a directory in the list still
 * brings in is taken out with a `!` entry.
 */
const removeFile = async (): Promise<void> => {
  const file = currentOrgFile();
  if (file === undefined) return;
  const isListed = async (): Promise<boolean> =>
    (await agendaFileUris()).some((uri) => uri.fsPath === file);
  if (!(await isListed())) {
    say(`File was not in list: ${file}`);
    return;
  }
  const rest = agendaFileEntries().filter((entry) => !samePath(entry, file));
  await setAgendaFileEntries(rest);
  if (await isListed()) await setAgendaFileEntries([...rest, `!${file}`]);
  say(`Removed from Org Agenda list: ${file}`);
};

/** `org-cycle-agenda-files`. */
const cycleAgendaFiles = async (): Promise<void> => {
  const uris = await agendaFileUris();
  if (uris.length === 0) {
    say("No agenda files");
    return;
  }
  const current = vscode.window.activeTextEditor?.document.uri.toString();
  const index = uris.findIndex((uri) => uri.toString() === current);
  await vscode.window.showTextDocument(
    await vscode.workspace.openTextDocument(uris[(index + 1) % uris.length]),
  );
};

const agendaCommands = (
  buffer: AgendaBuffer,
  actions: EntryActions,
  readDate: DateParser,
): Record<string, (argument?: unknown) => unknown> => {
  const showAgenda = (argument?: unknown): Promise<vscode.TextEditor> => {
    const given = (argument ?? {}) as { span?: unknown; start?: unknown };
    const start =
      typeof given.start === "string" ? readDate(given.start, now()) : null;
    return buffer.show(
      {
        type: "agenda",
        span: spanOf(given.span, defaultSpan(editorConfig())),
        start: start ? dayNumber(start.date) : null,
      },
      start ? onDay(dayNumber(start.date)) : onToday,
    );
  };

  const showTodoList = async (argument?: unknown): Promise<void> => {
    await buffer.show({
      type: "todo",
      keywords: typeof argument === "string" && argument !== "" ? argument : null,
    });
  };

  const askTodoList = async (): Promise<void> => {
    const keywords = await vscode.window.showInputBox({
      prompt: "Keyword (or KWD1|KWD2|...)",
    });
    if (keywords !== undefined) await showTodoList(keywords);
  };

  const showMatch =
    (todoOnly: boolean) =>
    async (argument?: unknown): Promise<void> => {
      const match =
        typeof argument === "string"
          ? argument
          : await vscode.window.showInputBox({
              prompt: "Match: tags, properties and TODO states",
              placeHolder: '+work-boss+PRIORITY="A"/NEXT',
            });
      if (match !== undefined) {
        await buffer.show({ type: "tags", match, todoOnly });
      }
    };

  /** `org-agenda`: a view starts as soon as its key is typed. */
  const dispatch = (): void => {
    const entries: Dispatch[] = [
      { key: "a", label: "a", description: "Agenda for current week or day", run: showAgenda },
      { key: "t", label: "t", description: "List of all TODO entries", run: showTodoList },
      { key: "T", label: "T", description: "Entries with special TODO kwd", run: askTodoList },
      { key: "m", label: "m", description: "Match a TAGS/PROP/TODO query", run: showMatch(false) },
      { key: "M", label: "M", description: "Like m, but only TODO entries", run: showMatch(true) },
      ...customCommands(editorConfig()).map((command) => ({
        key: command.key,
        label: command.key,
        description: command.description,
        run: () => buffer.show(requestOf(command)),
      })),
    ];
    const pick = vscode.window.createQuickPick<Dispatch>();
    const run = (entry: Dispatch): void => {
      pick.hide();
      void entry.run();
    };
    pick.items = entries;
    pick.placeholder = "Press the key of an agenda command";
    pick.onDidChangeValue((value) => {
      const hit = [...entries].reverse().find((entry) => entry.key === value);
      const longer = entries.some(
        (entry) => entry.key !== value && entry.key.startsWith(value),
      );
      if (hit && !longer) run(hit);
    });
    pick.onDidAccept(() => {
      const [selected] = pick.selectedItems;
      if (selected) run(selected);
    });
    pick.onDidHide(() => pick.dispose());
    pick.show();
  };

  const currentItem = (): AgendaItem | undefined => {
    const editor = activeAgendaEditor();
    const item = editor
      ? buffer.view().lines[editor.selection.active.line]?.item
      : undefined;
    if (!item) say("Command not allowed in this line");
    return item;
  };

  /** The request of a day-by-day view, which the date commands need. */
  const agendaRequest = ():
    | Extract<ViewRequest, { type: "agenda" }>
    | undefined => {
    const request = activeAgendaEditor() ? buffer.request() : null;
    if (request?.type === "agenda") return request;
    if (request) say(`Not allowed in '${request.type}'-type agenda buffer`);
    return undefined;
  };

  const visit = (beside: boolean, keepFocus: boolean) => async (): Promise<void> => {
    const item = currentItem();
    if (!item) return;
    const document = await vscode.workspace.openTextDocument(
      vscode.Uri.parse(item.file),
    );
    const position = document.positionAt(item.pos);
    await vscode.window.showTextDocument(document, {
      viewColumn: beside ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
      preserveFocus: keepFocus,
      preview: keepFocus,
      selection: new vscode.Range(position, position),
    });
  };

  /**
   * Changes the entry behind the current line in its file, then rebuilds the
   * view with the cursor still on that entry.
   */
  const remote = async (
    edit: (target: EntryTarget, item: AgendaItem) => Edit | Promise<Edit>,
    notApplicable = "Command not allowed in this line",
  ): Promise<boolean> => {
    const item = currentItem();
    if (!item) return false;
    const uri = vscode.Uri.parse(item.file);
    const { src, tree, settings } = await orgFile(uri);
    const headline = headlineOfItem(src, tree, item);
    if (headline === null) {
      await buffer.refresh();
      say("The agenda was out of date and has been rebuilt");
      return false;
    }
    const changes = await edit({ src, tree, settings, headline }, item);
    if (changes === null) say(notApplicable);
    if (!changes) return false;
    await editFile(uri, changes);
    await buffer.refresh();
    return true;
  };

  const planEntry = (kind: PlanKind) => (argument?: unknown) =>
    remote(async (target) => {
      const current = plannedStamp(target.headline, kind);
      const input =
        typeof argument === "string"
          ? argument
          : await vscode.window.showInputBox({
              prompt: `${kind === "SCHEDULED" ? "Schedule" : "Deadline"}: YYYY-MM-DD, with HH:MM for a time; empty removes the date`,
              value: isoOf(current ?? timestampOf(now())),
              validateInput: (text) =>
                text.trim() === "" || readDate(text, now())
                  ? undefined
                  : "Not a date",
            });
      if (input === undefined) return undefined;
      if (input.trim() === "") return actions.plan(target, kind, null);
      const date = readDate(input, now());
      if (date === null) say(`Not a date: ${input}`);
      return date === null
        ? undefined
        : actions.plan(target, kind, replanned(current, date));
    });

  const setTags = (argument?: unknown) =>
    remote(async (target) => {
      const { tags } = target.headline;
      const input =
        typeof argument === "string"
          ? argument
          : await vscode.window.showInputBox({
              prompt: "Tags",
              value: tags.length > 0 ? `:${tags.join(":")}:` : "",
            });
      return input === undefined ? undefined : actions.tags(target, tagsOf(input));
    });

  const shiftDate = (days: number) => async (): Promise<void> => {
    if (!agendaRequest()) return;
    await remote(
      (target, item) => actions.shiftDate(target, item.pos, days, now()),
      "Cannot find time stamp",
    );
  };

  /** The clock that runs in one of the agenda files, standing in for the one clock Org has. */
  const runningClock = async (): Promise<
    { file: OrgFile; headline: Headline } | undefined
  > =>
    (await agendaFiles()).flatMap((file) => {
      const headline = runningClockHeadline(file.src, file.tree);
      return headline ? [{ file, headline }] : [];
    })[0];

  const stopRunningClock = async (): Promise<boolean> => {
    const running = await runningClock();
    const changes = running
      ? actions.clockOut({ ...running.file, headline: running.headline }, now())
      : null;
    return running && changes ? editFile(running.file.uri, changes) : false;
  };

  const clockIn = async (): Promise<void> => {
    const item = currentItem();
    if (!item) return;
    const running = await runningClock();
    if (
      running?.file.uri.toString() === item.file &&
      headlineOfItem(running.file.src, running.file.tree, item) === running.headline
    ) {
      say(`Clock continues in "${running.headline.rawValue}"`);
      return;
    }
    await stopRunningClock();
    const started = await remote((target) => actions.clockIn(target, now()));
    if (started) {
      say(
        `Clock starts at ${formatTimestamp(timestampOf(now(), { active: false, time: now() }))}`,
      );
    }
  };

  const clockOut = async (): Promise<void> => {
    const stopped = await stopRunningClock();
    say(stopped ? "Clock stopped" : "No active clock");
    if (stopped) await buffer.refresh();
  };

  const startOf = (request: Extract<ViewRequest, { type: "agenda" }>): number =>
    viewDays(buffer.view())?.first ??
    agendaStart(
      {
        span: request.span,
        now: now(),
        ...(request.start === null ? {} : { start: request.start }),
      },
      agendaOptions(editorConfig()),
    );

  const cursorDay = (): number | null => {
    const editor = activeAgendaEditor();
    return (
      (editor && buffer.view().lines[editor.selection.active.line]?.day) ?? null
    );
  };

  /** `org-agenda-later`: the cursor stays on the same day of the span. */
  const later = (count: number) => async (): Promise<void> => {
    const request = agendaRequest();
    if (!request) return;
    const start = startOf(request);
    const day = cursorDay();
    const moved = shiftSpan(start, request.span, count);
    await buffer.show(
      { ...request, start: moved },
      onDay(day === null ? null : moved + day - start),
    );
  };

  /** `org-agenda-change-time-span`, around the day the cursor is on. */
  const changeSpan = (span: Span) => async (): Promise<void> => {
    const request = agendaRequest();
    if (!request) return;
    if (request.span === span) {
      say(`Viewing span is already "${span}"`);
      return;
    }
    const { startOnWeekday } = agendaOptions(editorConfig());
    const start = spanStart(cursorDay() ?? startOf(request), span, startOnWeekday);
    await buffer.show({ ...request, span, start });
    say(`Switched to ${spanName(span).toLowerCase()} view`);
  };

  const gotoToday = async (): Promise<void> => {
    const request = agendaRequest();
    if (!request) return;
    const today = dayNumber(now());
    const days = viewDays(buffer.view());
    const shown = days !== null && days.first <= today && today <= days.last;
    const { startOnWeekday } = agendaOptions(editorConfig());
    await buffer.show(
      shown
        ? request
        : { ...request, start: spanStart(today, request.span, startOnWeekday) },
    );
  };

  const gotoDate = async (argument?: unknown): Promise<void> => {
    const request = agendaRequest();
    if (!request) return;
    const input =
      typeof argument === "string"
        ? argument
        : await vscode.window.showInputBox({
            prompt: "Go to date: YYYY-MM-DD",
            validateInput: (text) => (readDate(text, now()) ? undefined : "Not a date"),
          });
    const date = input === undefined ? null : readDate(input, now());
    if (date === null) return;
    const day = dayNumber(date.date);
    await buffer.show({ ...request, start: day }, onDay(day));
  };

  const moveToItem = (direction: 1 | -1) => (): void => {
    const editor = activeAgendaEditor();
    if (!editor) return;
    const line = nextItemLine(buffer.view(), editor.selection.active.line, direction);
    if (line === -1) {
      say(direction === 1 ? "No next item" : "No previous item");
      return;
    }
    const position = new vscode.Position(line, editor.selection.active.character);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position));
  };

  return {
    "org.agenda": dispatch,
    "org.agendaList": showAgenda,
    "org.todoList": showTodoList,
    "org.tagsView": showMatch(false),
    "org.tagsViewTodoOnly": showMatch(true),
    "org.agendaFileToFront": fileToFront,
    "org.removeFile": removeFile,
    "org.cycleAgendaFiles": cycleAgendaFiles,
    "org.agendaRedo": () => buffer.refresh(),
    "org.agendaQuit": () =>
      activeAgendaEditor() &&
      vscode.commands.executeCommand("workbench.action.closeActiveEditor"),
    "org.agendaNextLine": () => vscode.commands.executeCommand("cursorDown"),
    "org.agendaPreviousLine": () => vscode.commands.executeCommand("cursorUp"),
    "org.agendaNextItem": moveToItem(1),
    "org.agendaPreviousItem": moveToItem(-1),
    "org.agendaSwitchTo": visit(false, false),
    "org.agendaGoto": visit(true, false),
    "org.agendaShow": visit(true, true),
    "org.agendaTodo": () => remote((target) => actions.todo(target, now())),
    "org.agendaPriorityUp": () =>
      remote((target) => actions.priority(target, "up")),
    "org.agendaPriorityDown": () =>
      remote((target) => actions.priority(target, "down")),
    "org.agendaSetTags": setTags,
    "org.agendaDateLater": shiftDate(1),
    "org.agendaDateEarlier": shiftDate(-1),
    "org.agendaSchedule": planEntry("SCHEDULED"),
    "org.agendaDeadline": planEntry("DEADLINE"),
    "org.agendaClockIn": clockIn,
    "org.agendaClockOut": clockOut,
    "org.agendaLater": later(1),
    "org.agendaEarlier": later(-1),
    "org.agendaDayView": changeSpan("day"),
    "org.agendaWeekView": changeSpan("week"),
    "org.agendaFortnightView": changeSpan("fortnight"),
    "org.agendaMonthView": changeSpan("month"),
    "org.agendaYearView": changeSpan("year"),
    "org.agendaGotoToday": gotoToday,
    "org.agendaGotoDate": gotoDate,
  };
};

/**
 * Registers the agenda: its document, the views and every command that works
 * in them. `hooks` swaps in the extension's fuller entry edits.
 */
export function registerAgenda(
  context: vscode.ExtensionContext,
  hooks: AgendaHooks = {},
): void {
  const buffer = createAgendaBuffer();
  const commands = agendaCommands(
    buffer,
    { ...defaultEntryActions, ...hooks.actions },
    hooks.readDate ?? parseIsoDate,
  );
  context.subscriptions.push(
    buffer,
    vscode.workspace.registerTextDocumentContentProvider(
      AGENDA_SCHEME,
      buffer.provider,
    ),
    ...Object.keys(commands).map((id) =>
      vscode.commands.registerCommand(id, commands[id]),
    ),
  );
}
