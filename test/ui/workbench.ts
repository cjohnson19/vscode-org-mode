import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ElectronApplication, Page, _electron as electron } from "playwright-core";
import { MARK, POINT, unmark } from "../core/support/oracle";
import { presses } from "./keys";

const REPO = path.resolve(__dirname, "../../..");
const PROBE = path.join(REPO, "test", "ui", "probe");

const READY_TIMEOUT = 60000;
const WAIT_TIMEOUT = 3000;
const CLOSE_TIMEOUT = 10000;
const OPEN_ATTEMPTS = 3;
const MAIN_ATTEMPTS = 5;
const MAIN_RETRY_PAUSE = 200;

export interface EditorState {
  editor: boolean;
  /** The document's URI. */
  file: string;
  language: string;
  text: string;
  cursor: number;
  anchor: number;
  /** The first and last line of each stretch that is not folded away. */
  visible: [number, number][];
}

/** What VS Code's own keybinding resolver did with a chord. */
export interface Resolution {
  /** Every chord pressed so far, as VS Code names them. */
  chords: string;
  /** The command the chord ran, when it completed a binding. */
  command: string | undefined;
}

export interface Workbench {
  /** The folder VS Code has open, which the files of `open` go into. */
  readonly workspace: string;
  /**
   * Shows `marked` (‸ is the cursor, ⁁ the other end of a selection) in a
   * new file named after `name`, with nothing else open, every earlier edit
   * thrown away and the file of the call before removed. Without a ‸ the
   * file is left as VS Code opens it: the cursor at the start, and what VS
   * Code believed of the selection in the file before still believed.
   */
  open(marked: string, name?: string): Promise<EditorState>;
  /** Presses a key written in VS Code's syntax and says what its last chord did. */
  press(key: string): Promise<Resolution>;
  type(text: string): Promise<void>;
  /** Types into the prompt a command put up, once it shows. */
  answer(text: string): Promise<void>;
  state(): Promise<EditorState>;
  /** Waits for the editor to be as `done` wants. The state it had last comes back either way. */
  until(done: (state: EditorState) => boolean, timeout?: number): Promise<EditorState>;
  /** Waits for a command to be done with the editor: until two readings of it in a row agree. */
  rest(): Promise<EditorState>;
  command(id: string, ...args: unknown[]): Promise<unknown>;
  /** Changes user settings by their full names. `null` puts the default back. */
  configure(settings: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `action` on each item, one after the other. */
export const inTurn = <T>(items: T[], action: (item: T) => Promise<unknown>): Promise<unknown> =>
  items.reduce<Promise<unknown>>((done, item) => done.then(() => action(item)), Promise.resolve());

/** Whether `work` got done within `ms`. */
const within = (work: Promise<unknown>, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    const finish = (done: boolean) => () => {
      clearTimeout(timer);
      resolve(done);
    };
    work.then(finish(true), finish(false));
  });

const poll = async <T>(
  read: () => Promise<T> | T,
  done: (value: T) => boolean,
  deadline: number,
): Promise<T> => {
  const value = await read();
  if (done(value) || Date.now() > deadline) return value;
  await sleep(10);
  return poll(read, done, deadline);
};

export const sameState = (one: EditorState, other: EditorState): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

/** The editor's text with the cursor and any selection marked the way `open` reads them. */
export const shown = ({ text, cursor, anchor }: EditorState): string => {
  const pointed = text.slice(0, cursor) + POINT + text.slice(cursor);
  if (anchor === cursor) return pointed;
  const at = anchor < cursor ? anchor : anchor + POINT.length;
  return pointed.slice(0, at) + MARK + pointed.slice(at);
};

const userSettings = (workspace: string): Record<string, unknown> => ({
  "chat.disableAIFeatures": true,
  "workbench.startupEditor": "none",
  "window.restoreWindows": "none",
  "telemetry.telemetryLevel": "off",
  "update.mode": "none",
  "extensions.autoUpdate": false,
  "extensions.autoCheckUpdates": false,
  "security.workspace.trust.enabled": false,
  "git.enabled": false,
  // With these, VS Code never asks about unsaved files and puts up no dialog
  // of the system's, which no key sent to the window could close.
  "files.hotExit": "onExitAndWindowClose",
  "window.dialogStyle": "custom",
  "files.simpleDialog.enable": true,
  "org.directory": workspace,
  "org.defaultNotesFile": path.join(workspace, "notes.org"),
});

async function executable(): Promise<string> {
  const found = await downloadAndUnzipVSCode({
    version: process.env.VSCODE_VERSION ?? "stable",
    cachePath: path.join(REPO, ".vscode-test"),
  });
  // Newer macOS builds name the binary Code where this @vscode/test-electron expects Electron.
  const binary = [found, path.join(path.dirname(found), "Code")].find((file) =>
    fs.existsSync(file),
  );
  if (binary === undefined) throw new Error(`There is no VS Code binary at ${found}`);
  return binary;
}

/** Follows VS Code's keybinding log (Developer: Toggle Keyboard Shortcuts Troubleshooting). */
function keyLog(): { read(line: string): void; resolutions: Resolution[] } {
  const resolutions: Resolution[] = [];
  const pending: { chords?: string } = {};
  const read = (line: string): void => {
    const entry = /\[KeybindingService\]: (.*)$/.exec(line)?.[1];
    if (entry === undefined) return;
    const resolving = /^\| Resolving (.*)$/.exec(entry)?.[1];
    if (resolving !== undefined) {
      pending.chords = resolving;
    } else if (entry.startsWith("\\ ") && pending.chords !== undefined) {
      resolutions.push({
        chords: pending.chords,
        command: /, matched (.+?), when: /.exec(entry)?.[1],
      });
      pending.chords = undefined;
    }
  };
  return { read, resolutions };
}

async function connect(
  app: ElectronApplication,
  page: Page,
  root: string,
  workspace: string,
  port: number,
): Promise<Workbench> {
  const log = keyLog();
  page.on("console", (message) => log.read(message.text()));
  const overlays = page.locator(".quick-input-widget:visible, .monaco-dialog-box:visible");
  const overlaid = async (): Promise<boolean> => (await overlays.count()) > 0;

  const call = async <T>(route: string, payload: unknown = {}): Promise<T> => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const answer = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(`${route}: ${answer.error}`);
    return answer;
  };

  const state = (): Promise<EditorState> => call<EditorState>("/state");

  const until = async (
    done: (state: EditorState) => boolean,
    timeout = WAIT_TIMEOUT,
  ): Promise<EditorState> => {
    const last = await poll(state, done, Date.now() + timeout);
    await call("/settle");
    return last;
  };

  const rest = async (last?: EditorState): Promise<EditorState> => {
    const next = await until(() => true);
    return last !== undefined && sameState(next, last) ? next : rest(next);
  };

  const files = { opened: 0, last: "" };

  // A command of the test before may still be at work: it can put a prompt
  // up after everything was closed, where the keys would go to the prompt,
  // write to its file late, or close an editor late. So each call gets a file
  // of its own, and starts over until that is in front with nothing over it.
  const openClear = async (
    name: string,
    marked: string,
    attempts: number,
  ): Promise<EditorState> => {
    const { text, cursor, selection } = unmark(marked);
    await call("/settle");
    if (await overlaid()) await page.keyboard.press("Escape");
    await call("/reset");
    fs.rmSync(files.last, { force: true });
    files.opened += 1;
    const { name: stem, ext } = path.parse(name);
    files.last = path.join(workspace, `${stem}-${files.opened}${ext}`);
    fs.writeFileSync(files.last, text);
    const placed = marked.includes(POINT)
      ? { cursor, anchor: selection.start === cursor ? selection.end : selection.start }
      : {};
    const opened = await call<EditorState>("/open", { file: files.last, text, ...placed });
    if ((await state()).file === opened.file && !(await overlaid())) return opened;
    if (attempts === 1) throw new Error(`${files.last} does not stay in front`);
    return openClear(name, marked, attempts - 1);
  };

  const press = async (key: string): Promise<Resolution> => {
    await call("/settle");
    const chords = presses(key);
    const expected = log.resolutions.length + chords.length;
    await inTurn(chords, (chord) => page.keyboard.press(chord));
    const seen = await poll(
      () => log.resolutions.length,
      (count) => count >= expected,
      Date.now() + WAIT_TIMEOUT,
    );
    if (seen < expected) throw new Error(`VS Code did not say what it did with ${key}`);
    return log.resolutions[expected - 1];
  };

  const close = async (): Promise<void> => {
    await call("/reset").catch(() => undefined);
    if (!(await within(app.close(), CLOSE_TIMEOUT))) app.process().kill("SIGKILL");
    fs.rmSync(root, { recursive: true, force: true });
  };

  await call("/command", { id: "workbench.action.toggleKeybindingsLog" });
  await call("/command", { id: "workbench.action.closePanel" });

  return {
    workspace,
    open: (marked, name = "case.org") => openClear(name, marked, OPEN_ATTEMPTS),
    press,
    type: async (text) => {
      await call("/settle");
      await page.keyboard.type(text);
    },
    answer: async (text) => {
      await page.locator(".quick-input-widget").waitFor({ state: "visible", timeout: WAIT_TIMEOUT });
      await page.keyboard.type(text);
    },
    state,
    until,
    rest: () => rest(),
    command: async (id, ...args) =>
      (await call<{ result: unknown }>("/command", { id, args })).result,
    configure: async (settings) => {
      await call("/configure", { settings });
    },
    close,
  };
}

// An answer from VS Code's main process can get lost while that process is
// busy starting, so what is asked of it is asked again. All of it can be done twice.
const retried = async <T>(ask: () => Promise<T>, attempts: number): Promise<T> => {
  try {
    return await ask();
  } catch (error) {
    if (attempts === 1) throw error;
    await sleep(MAIN_RETRY_PAUSE);
    return retried(ask, attempts - 1);
  }
};

async function attach(
  app: ElectronApplication,
  root: string,
  workspace: string,
  portFile: string,
): Promise<Workbench> {
  const page = await app.firstWindow();
  const ready = await poll(
    () => fs.existsSync(portFile),
    (exists) => exists,
    Date.now() + READY_TIMEOUT,
  );
  if (!ready) throw new Error("VS Code did not load the probe extension");
  // No command may reach outside: a link or an exported file would open in the user's own programs.
  await retried(
    () =>
      app.evaluate(({ shell }) => {
        shell.openExternal = async () => undefined;
        shell.openPath = async () => "";
        shell.showItemInFolder = () => undefined;
      }),
    MAIN_ATTEMPTS,
  );
  if (!process.env.ORG_KEYS_SHOW) {
    await retried(
      () =>
        app.evaluate(({ app: electronApp, BrowserWindow }) => {
          BrowserWindow.getAllWindows().forEach((window) => window.hide());
          electronApp.hide?.();
        }),
      MAIN_ATTEMPTS,
    );
  }
  return connect(app, page, root, workspace, Number(fs.readFileSync(portFile, "utf8")));
}

/**
 * Starts a VS Code of its own with the extension loaded, to press keys in.
 * It shares nothing with the user's: its settings and the folder it opens
 * are new and removed again by `close`, and it keeps away from the keychain.
 *
 * The window is hidden unless ORG_KEYS_SHOW is set. Keys reach it all the
 * same, because Playwright sends them to the page and not through the screen.
 */
export async function launch(): Promise<Workbench> {
  // The real path, because macOS reaches its temporary folder through a link
  // and VS Code would name the files by the other end of it.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "org-keys-")));
  const userData = path.join(root, "user-data");
  const workspace = path.join(root, "workspace");
  const portFile = path.join(root, "probe-port");
  [path.join(userData, "User"), workspace].forEach((dir) =>
    fs.mkdirSync(dir, { recursive: true }),
  );
  fs.writeFileSync(
    path.join(userData, "User", "settings.json"),
    JSON.stringify(userSettings(workspace)),
  );
  // Set by a terminal inside an Electron program, it would start VS Code as plain Node.
  const env = Object.entries(process.env).reduce<Record<string, string>>(
    (kept, [name, value]) =>
      name === "ELECTRON_RUN_AS_NODE" || value === undefined ? kept : { ...kept, [name]: value },
    {},
  );
  const app = await electron.launch({
    executablePath: await executable(),
    args: [
      `--extensionDevelopmentPath=${REPO}`,
      `--extensionDevelopmentPath=${PROBE}`,
      `--user-data-dir=${userData}`,
      `--extensions-dir=${path.join(root, "extensions")}`,
      "--disable-workspace-trust",
      "--skip-welcome",
      "--skip-release-notes",
      "--disable-updates",
      // Keeps this VS Code out of the user's keychain.
      "--use-mock-keychain",
      "--use-inmemory-secretstorage",
      workspace,
    ],
    env: { ...env, ORG_KEYS_PROBE_PORT_FILE: portFile },
    timeout: READY_TIMEOUT,
  });
  try {
    return await attach(app, root, workspace, portFile);
  } catch (error) {
    app.process().kill("SIGKILL");
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
}
