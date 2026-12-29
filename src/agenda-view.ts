import * as path from "path";
import * as vscode from "vscode";
import { Span } from "./core/agenda/calendar";
import { dateLine, itemKey, lineOfItem } from "./core/agenda/locate";
import { agendaOptions } from "./core/agenda/options";
import {
  agendaList,
  tagsView,
  todoList,
  viewText,
} from "./core/agenda/render";
import { AgendaFile, AgendaView } from "./core/agenda/types";
import { LocalDateTime, dayNumber, localDateTime } from "./core/timestamp";
import { editorConfig } from "./org-document";
import { OrgFile, agendaFiles } from "./org-workspace";

export const AGENDA_LANGUAGE = "org-agenda";
export const AGENDA_SCHEME = "org-agenda";
/** The one agenda document, named as its tab shows it. */
export const AGENDA_URI = vscode.Uri.from({
  scheme: AGENDA_SCHEME,
  path: "Org Agenda",
});

export type ViewRequest =
  | { type: "agenda"; span: Span; start: number | null }
  | { type: "todo"; keywords: string | null }
  | { type: "tags"; match: string; todoOnly: boolean };

/** Picks the line the cursor goes to in a rebuilt view; null leaves it with its item. */
export type Place = (view: AgendaView, today: number) => number | null;

/** On the line that opens `day`, else on today's, else at the top. */
export const onDay =
  (day: number | null): Place =>
  (view, today) =>
    Math.max(
      [day, today]
        .map((wanted) => (wanted === null ? -1 : dateLine(view, wanted)))
        .find((line) => line !== -1) ?? 0,
      0,
    );

export const onToday: Place = onDay(null);

export interface AgendaBuffer extends vscode.Disposable {
  provider: vscode.TextDocumentContentProvider;
  /** What the buffer shows; null before the first view. */
  request(): ViewRequest | null;
  view(): AgendaView;
  /** Builds the view for `request` and brings the agenda to the front. */
  show(request: ViewRequest, place?: Place): Promise<vscode.TextEditor>;
  /** Rebuilds the view from the files as they are now. */
  refresh(place?: Place): Promise<void>;
}

const isAgenda = (document: vscode.TextDocument): boolean =>
  document.uri.toString() === AGENDA_URI.toString();

const agendaEditors = (): vscode.TextEditor[] =>
  vscode.window.visibleTextEditors.filter((editor) => isAgenda(editor.document));

const agendaFile = (file: OrgFile): AgendaFile => ({
  id: file.uri.toString(),
  name: path.posix.basename(file.uri.path, path.posix.extname(file.uri.path)),
  src: file.src,
  tree: file.tree,
  settings: file.settings,
});

const build = async (
  request: ViewRequest,
  now: LocalDateTime,
): Promise<AgendaView> => {
  const files = (await agendaFiles()).map(agendaFile);
  const options = agendaOptions(editorConfig());
  return request.type === "agenda"
    ? agendaList(
        files,
        {
          span: request.span,
          now,
          ...(request.start === null ? {} : { start: request.start }),
        },
        options,
      )
    : request.type === "todo"
      ? todoList(files, request.keywords, options)
      : tagsView(
          files,
          { match: request.match, todoOnly: request.todoOnly, now },
          options,
        );
};

const moveTo = (
  editor: vscode.TextEditor,
  line: number,
  character: number,
): void => {
  const target = Math.max(Math.min(line, editor.document.lineCount - 1), 0);
  const position = new vscode.Position(
    target,
    Math.min(character, editor.document.lineAt(target).text.length),
  );
  editor.selection = new vscode.Selection(position, position);
  editor.revealRange(
    new vscode.Range(position, position),
    vscode.TextEditorRevealType.InCenterIfOutsideViewport,
  );
};

/** Where each line's TODO keyword is, for the lines whose state is `done` or not. */
const keywordRanges = (view: AgendaView, done: boolean): vscode.Range[] =>
  view.lines.flatMap((line, index) => {
    const headline = line.item?.entry.headline;
    const keyword = headline?.todoKeyword;
    if (!keyword || line.textStart === undefined) return [];
    const dots = /^\.*/.exec(line.item?.text ?? "")?.[0].length ?? 0;
    const start = line.textStart + dots;
    return (headline?.todoType === "done") === done &&
      `${line.text.slice(start)} `.startsWith(`${keyword} `)
      ? [new vscode.Range(index, start, index, start + keyword.length)]
      : [];
  });

const AUTO_REFRESH_DELAY = 300;
const UPDATE_TIMEOUT = 3000;

export function createAgendaBuffer(): AgendaBuffer {
  const changed = new vscode.EventEmitter<vscode.Uri>();
  const todoStyle = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor("charts.red"),
    fontWeight: "bold",
  });
  const doneStyle = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor("charts.green"),
    fontWeight: "bold",
  });
  const todayStyle = vscode.window.createTextEditorDecorationType({
    fontWeight: "bold",
    fontStyle: "italic",
  });
  const state = {
    request: null as ViewRequest | null,
    view: { lines: [] } as AgendaView,
    today: dayNumber(localDateTime(new Date())),
    stale: false,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    queue: Promise.resolve() as Promise<unknown>,
  };

  /** Runs `task` after the ones before it, so views are built one at a time. */
  const queued = <T>(task: () => Promise<T>): Promise<T> => {
    const result = state.queue.then(task, task);
    state.queue = result.catch(() => undefined);
    return result;
  };

  const decorate = (): void => {
    const todayLine =
      state.request?.type === "agenda" ? dateLine(state.view, state.today) : -1;
    agendaEditors().forEach((editor) => {
      editor.setDecorations(todoStyle, keywordRanges(state.view, false));
      editor.setDecorations(doneStyle, keywordRanges(state.view, true));
      editor.setDecorations(
        todayStyle,
        todayLine === -1 || todayLine >= editor.document.lineCount
          ? []
          : [editor.document.lineAt(todayLine).range],
      );
    });
  };

  const built = async (
    request: ViewRequest,
  ): Promise<{ view: AgendaView; today: number }> => {
    const now = localDateTime(new Date());
    return { view: await build(request, now), today: dayNumber(now) };
  };

  const adopt = (
    request: ViewRequest,
    next: { view: AgendaView; today: number },
  ): void => {
    state.view = next.view;
    state.today = next.today;
    state.request = request;
    state.stale = false;
  };

  /** Makes the open agenda document hold the current view, and waits until it does. */
  const sync = async (): Promise<void> => {
    const document = vscode.workspace.textDocuments.find(isAgenda);
    if (!document || document.getText() === viewText(state.view)) return;
    const updated = new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        listener.dispose();
        resolve();
      };
      const timer = setTimeout(finish, UPDATE_TIMEOUT);
      const listener = vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === document) finish();
      });
    });
    changed.fire(AGENDA_URI);
    await updated;
  };

  /**
   * Cursors are read once the new view is built, so that moving while the
   * files are being read is not undone.
   */
  const refresh = (place?: Place): Promise<void> =>
    queued(async () => {
      const { request } = state;
      if (request === null) return;
      const next = await built(request);
      const cursors = agendaEditors().map((editor) => ({
        editor,
        line: editor.selection.active.line,
        key: itemKey(state.view, editor.selection.active.line),
      }));
      adopt(request, next);
      await sync();
      cursors.forEach(({ editor, line, key }) =>
        moveTo(
          editor,
          place?.(state.view, state.today) ??
            (key ? lineOfItem(state.view, key) : line),
          editor.selection.active.character,
        ),
      );
      decorate();
    });

  const show = (
    request: ViewRequest,
    place: Place = onToday,
  ): Promise<vscode.TextEditor> =>
    queued(async () => {
      adopt(request, await built(request));
      const opened = await vscode.workspace.openTextDocument(AGENDA_URI);
      const document =
        opened.languageId === AGENDA_LANGUAGE
          ? opened
          : await vscode.languages.setTextDocumentLanguage(
              opened,
              AGENDA_LANGUAGE,
            );
      await sync();
      const editor = await vscode.window.showTextDocument(document, {
        preview: false,
      });
      moveTo(editor, place(state.view, state.today) ?? 0, 0);
      decorate();
      return editor;
    });

  const refreshSoon = (): void => {
    if (state.request === null) return;
    if (agendaEditors().length === 0) {
      state.stale = true;
      return;
    }
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => void refresh(), AUTO_REFRESH_DELAY);
  };

  const watcher = vscode.workspace.createFileSystemWatcher("**/*.org");
  const subscriptions: vscode.Disposable[] = [
    changed,
    todoStyle,
    doneStyle,
    todayStyle,
    watcher,
    watcher.onDidChange(refreshSoon),
    watcher.onDidCreate(refreshSoon),
    watcher.onDidDelete(refreshSoon),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === "org" && event.contentChanges.length > 0) {
        refreshSoon();
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("org")) refreshSoon();
    }),
    vscode.window.onDidChangeVisibleTextEditors(() => {
      if (state.stale && agendaEditors().length > 0) void refresh();
      else decorate();
    }),
  ];

  return {
    provider: {
      onDidChange: changed.event,
      provideTextDocumentContent: () => viewText(state.view),
    },
    request: () => state.request,
    view: () => state.view,
    show,
    refresh,
    dispose: () => {
      if (state.timer) clearTimeout(state.timer);
      subscriptions.forEach((subscription) => subscription.dispose());
    },
  };
}

export const activeAgendaEditor = (): vscode.TextEditor | undefined => {
  const editor = vscode.window.activeTextEditor;
  return editor && isAgenda(editor.document) ? editor : undefined;
};
