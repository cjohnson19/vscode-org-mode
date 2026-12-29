import { randomUUID } from "crypto";
import * as os from "os";
import * as vscode from "vscode";
import { applyResult, commandContext } from "./core-command";
import { CommandContext, createContext } from "./core/edit";
import { Headline } from "./core/element-types";
import { propertyValue } from "./core/entry";
import {
  StoredLink,
  UseId,
  defaultDescription,
  insertLink,
  linkAt,
  linkForInsertion,
  linksToStore,
  makeLink,
} from "./core/stored-links";
import { flattenElements } from "./core/traverse";
import { editorConfig } from "./org-document";
import { OrgFile, agendaFiles, orgFile } from "./org-workspace";

/**
 * The links stored for insertion, most recent first. Like `org-stored-links`
 * they last for the session.
 */
const session: { links: StoredLink[] } = { links: [] };

export const storedLinks = (): StoredLink[] => session.links;

const keepLinks = (links: StoredLink[]): void => {
  session.links = links;
};

/** A path as Org writes it in links, with the home directory as `~`. */
export const abbreviatePath = (fsPath: string): string => {
  const home = os.homedir();
  return fsPath === home || fsPath.startsWith(`${home}/`)
    ? `~${fsPath.slice(home.length)}`
    : fsPath;
};

/** What the editor shows, for the commands that also work outside Org files. */
export const editorContext = (editor: vscode.TextEditor): CommandContext => {
  const { document, selection } = editor;
  if (document.languageId === "org") return commandContext(editor);
  return createContext(document.getText(), {
    cursor: document.offsetAt(selection.active),
    selection: {
      start: document.offsetAt(selection.start),
      end: document.offsetAt(selection.end),
    },
  });
};

/**
 * The links Org would store for the cursor, and the ID it may give the
 * entry. Without `mayCreateId` an entry is never changed to be linked to.
 */
export const linksAtCursor = (editor: vscode.TextEditor, mayCreateId = true) => {
  const { document } = editor;
  const useId = editorConfig(document.uri).get<UseId>("storeLinkUseId", "useExisting");
  return linksToStore(
    editorContext(editor),
    {
      path: abbreviatePath(document.uri.fsPath),
      isOrg: document.languageId === "org",
    },
    useId === "create" && !mayCreateId ? "useExisting" : useId,
    randomUUID(),
  );
};

const hasFile = (document: vscode.TextDocument): boolean =>
  document.uri.scheme === "file";

async function storeLink(): Promise<StoredLink | undefined> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !hasFile(editor.document)) {
    vscode.window.showInformationMessage(
      "No method for storing a link from this buffer",
    );
    return undefined;
  }
  const { links, changes } = linksAtCursor(editor);
  if (changes.length > 0) await applyResult(editor, { changes });
  const known = storedLinks();
  const fresh = links.filter(
    (link) => !known.some((stored) => stored.link === link.link),
  );
  if (fresh.length === 0) {
    vscode.window.setStatusBarMessage("This link has already been stored", 5000);
    return links[0];
  }
  keepLinks([...fresh, ...known]);
  vscode.window.setStatusBarMessage(
    `Stored: ${fresh[0].description ?? fresh[0].link}`,
    5000,
  );
  return fresh[0];
}

interface LinkItem extends vscode.QuickPickItem {
  stored?: StoredLink;
  pickFile?: boolean;
}

interface LinkChoice {
  link: string;
  stored?: StoredLink;
}

/** Asks for a link: a stored one, a file, or whatever is typed. */
const chooseLink = (
  stored: StoredLink[],
  initial: string,
): Promise<LinkChoice | undefined> =>
  new Promise((resolve) => {
    const picker = vscode.window.createQuickPick<LinkItem>();
    picker.placeholder = "Link: pick a stored link or a file, or type one";
    picker.matchOnDescription = true;
    picker.value = initial;
    picker.items = [
      ...stored.map((link) => ({
        label: link.description ?? link.link,
        description: link.description === null ? undefined : link.link,
        stored: link,
      })),
      { label: "$(file) File…", pickFile: true, alwaysShow: true },
    ];
    const state = { accepted: false };
    picker.onDidAccept(async () => {
      const [item] = picker.selectedItems;
      const typed = picker.value.trim();
      state.accepted = true;
      picker.hide();
      if (item?.stored) {
        resolve({ link: item.stored.link, stored: item.stored });
      } else if (item?.pickFile && typed === "") {
        const [file] = (await vscode.window.showOpenDialog({ canSelectMany: false })) ?? [];
        resolve(file ? { link: `file:${file.fsPath}` } : undefined);
      } else {
        resolve(typed === "" ? undefined : { link: typed });
      }
    });
    picker.onDidHide(() => {
      if (!state.accepted) resolve(undefined);
      picker.dispose();
    });
    picker.show();
  });

const currentPath = (document: vscode.TextDocument): string | null =>
  hasFile(document) ? document.uri.fsPath : null;

const forget = (used: StoredLink): void =>
  keepLinks(storedLinks().filter((link) => link.link !== used.link));

/**
 * `org-insert-link`: asks for a link and a description and inserts them, in
 * place of the link under the cursor when there is one. With `link` given,
 * nothing is asked.
 */
async function insertLinkCommand(
  link?: string,
  description?: string,
): Promise<boolean> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return false;
  const ctx = commandContext(editor);
  const adapt = (target: string): string =>
    linkForInsertion(target, currentPath(editor.document), os.homedir());
  if (link !== undefined) {
    return applyResult(editor, insertLink(ctx, adapt(link), description));
  }
  const choice = await chooseLink(storedLinks(), linkAt(ctx)?.link ?? "");
  if (choice === undefined) return false;
  const shown = await vscode.window.showInputBox({
    prompt: "Description",
    value: defaultDescription(ctx) ?? choice.stored?.description ?? "",
  });
  if (shown === undefined) return false;
  if (choice.stored) forget(choice.stored);
  return applyResult(editor, insertLink(ctx, adapt(choice.link), shown));
}

/** `org-insert-last-stored-link`: the newest stored link on a line of its own. */
async function insertLastStoredLink(): Promise<boolean> {
  const editor = vscode.window.activeTextEditor;
  const [last] = storedLinks();
  if (!editor) return false;
  if (last === undefined) {
    vscode.window.showInformationMessage("No link stored");
    return false;
  }
  const { cursor } = commandContext(editor);
  const text = `${makeLink(
    linkForInsertion(last.link, currentPath(editor.document), os.homedir()),
    last.description,
  )}\n`;
  forget(last);
  return applyResult(editor, {
    changes: [{ start: cursor, end: cursor, text }],
    cursor: cursor + text.length,
  });
}

export interface EntryLocation {
  uri: vscode.Uri;
  /** Where the entry's heading starts; 0 when the ID is the file's own. */
  offset: number;
}

const entryWithId = (file: OrgFile, id: string): EntryLocation | undefined => {
  if (propertyValue(file.tree, "ID") === id) return { uri: file.uri, offset: 0 };
  const entry = flattenElements(file.tree).find(
    (element): element is Headline =>
      element.type === "headline" && propertyValue(element, "ID") === id,
  );
  return entry && { uri: file.uri, offset: entry.begin };
};

/**
 * Where the entry with ID property `id` is: in `preferred`, another open Org
 * file, or one of the agenda files. Org keeps a database of every ID it has
 * seen; this looks only in those files.
 */
export async function findEntryById(
  id: string,
  preferred?: vscode.TextDocument,
): Promise<EntryLocation | undefined> {
  const open = [
    ...(preferred ? [preferred] : []),
    ...vscode.workspace.textDocuments.filter(
      (document) => document.languageId === "org" && document !== preferred,
    ),
  ];
  const openFiles = await Promise.all(open.map((document) => orgFile(document.uri)));
  return (
    openFiles.map((file) => entryWithId(file, id)).find(Boolean) ??
    (await agendaFiles()).map((file) => entryWithId(file, id)).find(Boolean)
  );
}

export function registerLinkCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("org.storeLink", storeLink),
    vscode.commands.registerCommand(
      "org.insertLink",
      (link?: string, description?: string) =>
        insertLinkCommand(typeof link === "string" ? link : undefined, description),
    ),
    vscode.commands.registerCommand("org.insertLastStoredLink", insertLastStoredLink),
  );
}
