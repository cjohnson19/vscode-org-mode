import * as assert from "assert";
import * as vscode from "vscode";
import { CONTEXT_KEYS } from "../src/org-context";

type Action = (
  editor: vscode.TextEditor,
  document: vscode.TextDocument,
) => Promise<void>;

async function inOrgEditor(content: string, action: Action) {
  const document = await vscode.workspace.openTextDocument({ language: "org", content });
  await vscode.window.showTextDocument(document);
  await action(vscode.window.activeTextEditor!, document);
}

function move(editor: vscode.TextEditor, line: number, column: number) {
  const position = new vscode.Position(line, column);
  editor.selection = new vscode.Selection(position, position);
}

const run = (command: string) => vscode.commands.executeCommand<boolean>(command);

const cursor = ({ selection }: vscode.TextEditor): [number, number] => [
  selection.active.line,
  selection.active.character,
];

interface Manifest {
  contributes: {
    commands: { command: string }[];
    keybindings: { command: string; when?: string }[];
  };
}

suite("Org keys", function () {
  this.timeout(10000);

  test("every declared command is registered and every key runs a declared command", async () => {
    const extension = vscode.extensions.getExtension("vscode-org-mode.org-mode")!;
    const { contributes } = extension.packageJSON as Manifest;
    await extension.activate();
    const registered = new Set(await vscode.commands.getCommands(true));
    const declared = contributes.commands.map(({ command }) => command);
    assert.deepStrictEqual(
      declared.filter((command) => !registered.has(command)),
      [],
    );
    assert.deepStrictEqual(
      contributes.keybindings
        .map(({ command }) => command)
        .filter((command) => !declared.includes(command)),
      [],
    );
  });

  test("keys wait only for cursor contexts that are kept up to date", () => {
    const { contributes } = vscode.extensions.getExtension("vscode-org-mode.org-mode")!
      .packageJSON as Manifest;
    const named = contributes.keybindings.flatMap(
      ({ when }) => when?.match(/\borg\.at[A-Z]\w*/g) ?? [],
    );
    assert.ok(named.length > 0);
    assert.deepStrictEqual(
      named.filter((key) => !CONTEXT_KEYS.includes(key)),
      [],
    );
  });

  test("M-RET adds an item in a list and a heading elsewhere", () =>
    inOrgEditor("* A\n- one", async (editor, document) => {
      move(editor, 1, 5);
      await run("org.metaReturn");
      assert.strictEqual(document.getText(), "* A\n- one\n- ");
      move(editor, 0, 3);
      await run("org.metaReturn");
      assert.strictEqual(document.getText(), "* A\n* \n- one\n- ");
    }));

  test("M-S-RET adds a checkbox item and keeps the count", () =>
    inOrgEditor("* A [0/1]\n- [ ] one", async (editor, document) => {
      move(editor, 1, 9);
      await run("org.shiftMetaReturn");
      assert.strictEqual(document.getText(), "* A [0/2]\n- [ ] one\n- [ ] ");
    }));

  test("M-RIGHT demotes a heading, indents an item and moves a table column", () =>
    inOrgEditor("* A\n** B\n- one\n- two\n\n| a | b |", async (editor, document) => {
      move(editor, 1, 4);
      await run("org.metaRight");
      move(editor, 3, 3);
      await run("org.metaRight");
      move(editor, 5, 2);
      await run("org.metaRight");
      assert.strictEqual(document.getText(), "* A\n*** B\n- one\n  - two\n\n| b | a |");
    }));

  test("M-LEFT in a paragraph moves by a word", () =>
    inOrgEditor("some words here", async (editor, document) => {
      move(editor, 0, 15);
      assert.strictEqual(await run("org.metaLeft"), false);
      assert.deepStrictEqual(cursor(editor), [0, 11]);
      assert.strictEqual(document.getText(), "some words here");
    }));

  test("M-UP moves a subtree, and a line where there is neither heading nor item", () =>
    inOrgEditor("* A\n* B\nfirst\nsecond", async (editor, document) => {
      move(editor, 3, 2);
      await run("org.metaUp");
      assert.strictEqual(document.getText(), "* A\n* B\nsecond\nfirst");
      move(editor, 1, 2);
      await run("org.metaUp");
      assert.strictEqual(document.getText(), "* B\nsecond\nfirst\n* A\n");
    }));

  test("S-RIGHT changes a TODO state or a date, and selects elsewhere", () =>
    inOrgEditor("* TODO A\n<2026-12-28 Mon>\nplain", async (editor, document) => {
      move(editor, 0, 8);
      await run("org.shiftRight");
      move(editor, 1, 10);
      await run("org.shiftRight");
      assert.strictEqual(document.getText(), "* DONE A\n<2026-12-29 Tue>\nplain");
      move(editor, 2, 1);
      assert.strictEqual(await run("org.shiftRight"), false);
      assert.strictEqual(document.getText(editor.selection), "l");
    }));

  test("S-UP raises a priority, twice in a row past the highest", () =>
    inOrgEditor("* [#B] A", async (editor, document) => {
      move(editor, 0, 8);
      await run("org.shiftUp");
      assert.strictEqual(document.getText(), "* [#A] A");
      await run("org.shiftUp");
      assert.strictEqual(document.getText(), "* A");
    }));

  test("S-UP on a list item selects unless shift selection is turned off", () =>
    inOrgEditor("- one\n- two", async (editor) => {
      const settings = vscode.workspace.getConfiguration("org");
      move(editor, 1, 3);
      assert.strictEqual(await run("org.shiftUp"), false);
      assert.strictEqual(editor.selection.isEmpty, false);
      await settings.update("supportShiftSelect", false, vscode.ConfigurationTarget.Global);
      try {
        move(editor, 1, 3);
        assert.strictEqual(await run("org.shiftUp"), true);
        assert.deepStrictEqual(cursor(editor), [0, 0]);
      } finally {
        await settings.update("supportShiftSelect", undefined, vscode.ConfigurationTarget.Global);
      }
    }));

  test("TAB and S-TAB move between table fields, RET to the next row", () =>
    inOrgEditor("| a | b |\n| ccc | d |", async (editor, document) => {
      move(editor, 0, 2);
      await run("org.tab");
      assert.strictEqual(document.getText(), "| a   | b |\n| ccc | d |");
      assert.deepStrictEqual(cursor(editor), [0, 8]);
      await run("org.shiftTab");
      assert.deepStrictEqual(cursor(editor), [0, 2]);
      await run("org.return");
      assert.deepStrictEqual(cursor(editor), [1, 2]);
    }));

  test("TAB in plain text is an ordinary tab, RET an ordinary newline", () =>
    inOrgEditor("text", async (editor, document) => {
      move(editor, 0, 4);
      assert.strictEqual(await run("org.return"), false);
      assert.strictEqual(document.getText(), "text\n");
      assert.strictEqual(await run("org.tab"), false);
      assert.match(document.getText(), /^text\n[ \t]+$/);
    }));

  test("C-c C-c toggles a checkbox, aligns a table and fixes a date", () =>
    inOrgEditor(
      "* A [0/1]\n- [ ] one\n\n| a | b |\n| ccc | d |\n\n<2026-12-28 Tue>",
      async (editor, document) => {
        move(editor, 1, 8);
        await run("org.ctrlCCtrlC");
        move(editor, 4, 3);
        await run("org.ctrlCCtrlC");
        move(editor, 6, 5);
        await run("org.ctrlCCtrlC");
        assert.strictEqual(
          document.getText(),
          "* A [1/1]\n- [X] one\n\n| a   | b |\n| ccc | d |\n\n<2026-12-28 Mon>",
        );
      },
    ));

  test("C-c C-c in plain text does nothing", () =>
    inOrgEditor("plain", async (editor, document) => {
      move(editor, 0, 2);
      assert.strictEqual(await run("org.ctrlCCtrlC"), false);
      assert.strictEqual(document.getText(), "plain");
    }));
});
