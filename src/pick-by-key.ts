import * as vscode from "vscode";

export interface KeyedItem<T> extends vscode.QuickPickItem {
  key: string | null;
  /** Another key that chooses the item; the list does not mention it. */
  alias?: string;
  value: T;
}

/**
 * A pick list whose items can also be chosen by typing their one-character
 * key, the way Org's fast selection works.
 */
export const pickByKey = <T>(title: string, items: KeyedItem<T>[]): Promise<T | undefined> =>
  new Promise((resolve) => {
    const pick = vscode.window.createQuickPick<KeyedItem<T>>();
    const finish = (value: T | undefined) => {
      resolve(value);
      pick.dispose();
    };
    pick.title = title;
    pick.items = items.map((item) => ({
      ...item,
      description: [item.key === " " ? "SPC" : item.key, item.description]
        .filter(Boolean)
        .join("  "),
    }));
    pick.onDidChangeValue((typed) => {
      const hit = items.find((item) => item.key === typed || item.alias === typed);
      if (hit) finish(hit.value);
    });
    pick.onDidAccept(() => finish(pick.selectedItems[0]?.value));
    pick.onDidHide(() => finish(undefined));
    pick.show();
  });
