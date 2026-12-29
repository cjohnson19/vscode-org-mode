import * as assert from "assert";
import * as vscode from "vscode";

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

const run = (command: string, ...args: unknown[]) =>
  vscode.commands.executeCommand(command, ...args);

async function steps(command: string, expected: string[], document: vscode.TextDocument) {
  for (const text of expected) {
    await run(command);
    assert.strictEqual(document.getText(), text);
  }
}

suite("Tasks", () => {
  test("org.todo cycles the entry from its body", () =>
    inOrgEditor("* Task\nbody", async (editor, document) => {
      move(editor, 1, 2);
      await steps(
        "org.todo",
        ["* TODO Task\nbody", "* DONE Task\nbody", "* Task\nbody"],
        document,
      );
    }));

  test("org.todo follows the file's #+TODO keywords", () =>
    inOrgEditor("#+TODO: OPEN WAIT | FIXED\n* Bug", async (editor, document) => {
      move(editor, 1, 0);
      const head = "#+TODO: OPEN WAIT | FIXED\n";
      await steps(
        "org.todo",
        [`${head}* OPEN Bug`, `${head}* WAIT Bug`, `${head}* FIXED Bug`, `${head}* Bug`],
        document,
      );
    }));

  test("org.todo changes every heading in the selection", () =>
    inOrgEditor("* A\n** TODO B\n* C", async (editor, document) => {
      editor.selection = new vscode.Selection(0, 0, 2, 0);
      await run("org.todo");
      assert.strictEqual(document.getText(), "* TODO A\n** DONE B\n* C");
    }));

  test("org.todo sets a state given as an argument", () =>
    inOrgEditor("#+TODO: TODO(t) NEXT(n) | DONE(d)\n* Task", async (editor, document) => {
      move(editor, 1, 0);
      await run("org.todo", "NEXT");
      assert.strictEqual(document.lineAt(1).text, "* NEXT Task");
      await run("org.todo", "");
      assert.strictEqual(document.lineAt(1).text, "* Task");
    }));

  test("org.todo records CLOSED under #+STARTUP: logdone", () =>
    inOrgEditor("#+STARTUP: logdone\n* TODO Task", async (editor, document) => {
      move(editor, 1, 0);
      await run("org.todo");
      assert.strictEqual(document.lineAt(1).text, "* DONE Task");
      assert.match(
        document.lineAt(2).text,
        /^CLOSED: \[\d{4}-\d{2}-\d{2} \w{3} \d{2}:\d{2}\]$/,
      );
      await run("org.todo", "TODO");
      assert.strictEqual(document.getText(), "#+STARTUP: logdone\n* TODO Task");
    }));

  test("org.todo keeps the parent's statistics cookie in step", () =>
    inOrgEditor("* Project [0/2]\n** TODO a\n** TODO b", async (editor, document) => {
      move(editor, 1, 0);
      await run("org.todo");
      assert.strictEqual(document.getText(), "* Project [1/2]\n** DONE a\n** TODO b");
    }));

  test("org.incrementContext walks the file's keywords on a heading", () =>
    inOrgEditor("#+TODO: OPEN | FIXED WONTFIX\n* Bug", async (editor, document) => {
      move(editor, 1, 3);
      const head = "#+TODO: OPEN | FIXED WONTFIX\n";
      await steps(
        "org.incrementContext",
        [`${head}* OPEN Bug`, `${head}* FIXED Bug`, `${head}* WONTFIX Bug`, `${head}* Bug`],
        document,
      );
      await steps(
        "org.decrementContext",
        [`${head}* WONTFIX Bug`, `${head}* FIXED Bug`],
        document,
      );
    }));

  test("org.priorityUp starts at the default and wraps when repeated", () =>
    inOrgEditor("* TODO Task", async (_, document) => {
      await steps(
        "org.priorityUp",
        ["* TODO [#B] Task", "* TODO [#A] Task", "* TODO Task", "* TODO [#C] Task"],
        document,
      );
    }));

  test("org.priorityDown honors #+PRIORITIES", () =>
    inOrgEditor("#+PRIORITIES: 1 5 3\n* Task", async (editor, document) => {
      move(editor, 1, 0);
      await steps(
        "org.priorityDown",
        ["#+PRIORITIES: 1 5 3\n* [#3] Task", "#+PRIORITIES: 1 5 3\n* [#4] Task"],
        document,
      );
    }));

  test("org.priority sets and removes a priority given as an argument", () =>
    inOrgEditor("* TODO Task", async (_, document) => {
      await run("org.priority", "a");
      assert.strictEqual(document.getText(), "* TODO [#A] Task");
      await run("org.priority", " ");
      assert.strictEqual(document.getText(), "* TODO Task");
    }));

  test("org.toggleCheckbox updates parents and cookies", () =>
    inOrgEditor(
      "* Tasks [0/1]\n- [ ] parent [0/2]\n  - [ ] a\n  - [ ] b",
      async (editor, document) => {
        move(editor, 2, 8);
        await run("org.toggleCheckbox");
        assert.strictEqual(
          document.getText(),
          "* Tasks [0/1]\n- [-] parent [1/2]\n  - [X] a\n  - [ ] b",
        );
        move(editor, 3, 8);
        await run("org.toggleCheckbox");
        assert.strictEqual(
          document.getText(),
          "* Tasks [1/1]\n- [X] parent [2/2]\n  - [X] a\n  - [X] b",
        );
      },
    ));

  test("org.toggleCheckboxPresence adds boxes to the selected items", () =>
    inOrgEditor("- a\n- b\n", async (editor, document) => {
      editor.selection = new vscode.Selection(0, 0, 2, 0);
      await run("org.toggleCheckboxPresence");
      assert.strictEqual(document.getText(), "- [ ] a\n- [ ] b\n");
      await run("org.setCheckboxPartial");
      assert.strictEqual(document.getText(), "- [-] a\n- [-] b\n");
    }));

  test("org.updateStatistics refreshes the cookie at the cursor", () =>
    inOrgEditor("* Project [/] [%]\n** DONE a\n** TODO b", async (_, document) => {
      await run("org.updateStatistics");
      assert.strictEqual(document.lineAt(0).text, "* Project [1/2] [50%]");
    }));

  test("org.updateAllStatistics refreshes every cookie", () =>
    inOrgEditor("* A [/]\n- [X] a\n* B [/]\n** DONE b", async (_, document) => {
      await run("org.updateAllStatistics");
      assert.strictEqual(document.getText(), "* A [1/1]\n- [X] a\n* B [1/1]\n** DONE b");
    }));

  test("org.setTags sets the tags of the entry from its body", () =>
    inOrgEditor("* Task\nbody", async (editor, document) => {
      move(editor, 1, 0);
      await run("org.setTags", ["work", "urgent"]);
      assert.strictEqual(document.lineAt(0).text, `* Task${" ".repeat(58)}:work:urgent:`);
      await run("org.setTags", []);
      assert.strictEqual(document.lineAt(0).text, "* Task");
    }));

  test("tags complete from #+TAGS and the tags in use", () =>
    inOrgEditor("#+TAGS: work home\n* A :errand:\n* B :", async (_, document) => {
      const list = await vscode.commands.executeCommand<vscode.CompletionList>(
        "vscode.executeCompletionItemProvider",
        document.uri,
        new vscode.Position(2, 5),
        ":",
      );
      const labels = list.items.map(({ label }) => label);
      ["work", "home", "errand"].forEach((tag) => assert.ok(labels.includes(tag), tag));
    }));

  test("org.setProperty and org.deleteProperty edit the drawer", () =>
    inOrgEditor("* Task\nbody", async (editor, document) => {
      move(editor, 1, 0);
      await run("org.setProperty", "Effort", "1:00");
      assert.strictEqual(
        document.getText(),
        "* Task\n:PROPERTIES:\n:Effort:   1:00\n:END:\nbody",
      );
      await run("org.setProperty", "Owner", "me");
      await run("org.deleteProperty", "Effort");
      assert.strictEqual(
        document.getText(),
        "* Task\n:PROPERTIES:\n:Owner:    me\n:END:\nbody",
      );
      await run("org.deletePropertyGlobally", "Owner");
      assert.strictEqual(document.getText(), "* Task\nbody");
    }));
});
