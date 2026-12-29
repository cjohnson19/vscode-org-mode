import * as assert from "assert";
import * as vscode from "vscode";
import { OracleCase, mark, oracleCases, unmark } from "./core/support/oracle";

/** One case recorded from Emacs for each registered command, run through the editor. */
const SAMPLES: [id: string, area: string, name: string][] = [
  ["org.insertHeading", "structure", "M-RET: * A to‸ split⏎* B⏎"],
  ["org.insertHeadingRespectContent", "structure", "C-RET: * A⏎** B⏎text‸⏎** C⏎* D⏎"],
  ["org.insertTodoHeading", "structure", "M-S-RET: * TODO A⏎* B⏎* C‸⏎"],
  ["org.insertTodoHeadingRespectContent", "structure", "C-S-RET: * A⏎bo‸dy text⏎* B⏎"],
  ["org.insertSubheading", "structure", "subheading: * A‸⏎* B⏎"],
  ["org.insertTodoSubheading", "structure", "todo subheading: * A‸⏎* B⏎"],
  ["org.doPromote", "structure", "promote: ** A⏎⁁*** B⏎**** C‸⏎** D⏎"],
  ["org.doDemote", "structure", "demote: ** A‸ :tag:⏎"],
  ["org.promoteSubtree", "structure", "promote subtree: ** A⏎bo‸dy⏎*** B⏎** C⏎"],
  ["org.demoteSubtree", "structure", "demote subtree: ** A⏎bo‸dy⏎*** B⏎** C⏎"],
  ["org.moveSubtreeUp", "structure", "move up: * A⏎body a⏎* B⏎bo‸dy b⏎* C⏎"],
  ["org.moveSubtreeDown", "structure", "move down: * A⏎** B‸⏎*** C⏎** D⏎* E⏎"],
  ["org.nextVisibleHeading", "structure", "next heading: intro⏎* A⏎** B⏎te‸xt⏎** C⏎* D⏎"],
  ["org.previousVisibleHeading", "structure", "previous heading: intro⏎* A⏎** B⏎te‸xt⏎** C⏎* D⏎"],
  ["org.forwardHeadingSameLevel", "structure", "forward same level: intro⏎* A⏎** B⏎te‸xt⏎** C⏎* D⏎"],
  ["org.backwardHeadingSameLevel", "structure", "backward same level: intro⏎* A⏎** B⏎text⏎** C‸⏎* D⏎"],
  ["org.outlineUpHeading", "structure", "up heading: intro⏎* A⏎** B⏎te‸xt⏎** C⏎* D⏎"],
  ["org.insertItem", "lists", "M-RET: 1. a‸⏎2. b⏎"],
  ["org.insertCheckboxItem", "lists", "M-S-RET: - [X] a‸⏎- [ ] b⏎"],
  ["org.moveItemUp", "lists", "M-UP: 1. a⏎2. b‸⏎3. c⏎"],
  ["org.moveItemDown", "lists", "M-DOWN: - a‸⏎  - a1⏎- b⏎  - b1⏎- c⏎"],
  ["org.indentItem", "lists", "M-RIGHT: - a⏎⁁- b⏎- c‸⏎- d⏎"],
  ["org.outdentItem", "lists", "M-LEFT: 1. a⏎2. b⏎   - c‸⏎3. d⏎"],
  ["org.indentItemTree", "lists", "M-S-RIGHT: - a⏎- b‸⏎  - c⏎- d⏎"],
  ["org.outdentItemTree", "lists", "M-S-LEFT: - a⏎  - b‸⏎    - c⏎"],
  ["org.nextItem", "lists", "S-DOWN: - a⏎  body‸⏎- b⏎"],
  ["org.previousItem", "lists", "S-UP: - a⏎- b‸⏎"],
  ["org.listRepair", "lists", "repair: 1. a⏎1. b‸⏎5. c⏎"],
];

const recorded = (area: string, name: string): OracleCase => {
  const found = oracleCases(area).find((entry) => entry.name === name);
  assert.ok(found, `no recorded case named ${name}`);
  return found;
};

async function openMarked(marked: string): Promise<vscode.TextEditor> {
  const { text, cursor, selection } = unmark(marked);
  const document = await vscode.workspace.openTextDocument({ language: "org", content: text });
  const editor = await vscode.window.showTextDocument(document);
  const anchor = cursor === selection.start ? selection.end : selection.start;
  editor.selection = new vscode.Selection(
    document.positionAt(anchor),
    document.positionAt(cursor),
  );
  return editor;
}

const marked = (editor: vscode.TextEditor): string =>
  mark(editor.document.getText(), editor.document.offsetAt(editor.selection.active));

const setting = (key: string, value: unknown): Thenable<void> =>
  vscode.workspace
    .getConfiguration("org")
    .update(key, value, vscode.ConfigurationTarget.Global);

suite("structure and list commands", () => {
  SAMPLES.forEach(([id, area, name]) =>
    test(`${id} does what Emacs does`, async () => {
      const { input, output } = recorded(area, name);
      const editor = await openMarked(input);
      assert.strictEqual(await vscode.commands.executeCommand(id), true);
      assert.strictEqual(marked(editor), output);
    }),
  );

  test("a command that does not apply leaves the text alone", async () => {
    const editor = await openMarked("plain‸ text\n");
    assert.strictEqual(await vscode.commands.executeCommand("org.moveItemUp"), false);
    assert.strictEqual(marked(editor), "plain‸ text\n");
  });

  test("demoting the headings in a selection keeps them selected", async () => {
    const editor = await openMarked("* A\n⁁** B\n*** C‸\n* D\n");
    await vscode.commands.executeCommand("org.doDemote");
    assert.strictEqual(editor.document.getText(), "* A\n*** B\n**** C\n* D\n");
    assert.strictEqual(editor.document.getText(editor.selection), "*** B\n**** C");
  });

  test("indenting the items in a selection keeps them selected", async () => {
    const editor = await openMarked("- a\n⁁- b\n- c‸\n");
    await vscode.commands.executeCommand("org.indentItem");
    assert.strictEqual(editor.document.getText(), "- a\n  - b\n  - c\n");
    assert.strictEqual(editor.document.getText(editor.selection), "  - b\n  - c");
  });

  test("a document with CRLF line ends keeps them", async () => {
    const editor = await openMarked("* A\r\n1. a‸\r\n2. b\r\n");
    assert.strictEqual(editor.document.eol, vscode.EndOfLine.CRLF);
    await vscode.commands.executeCommand("org.insertItem");
    assert.strictEqual(marked(editor), "* A\r\n1. a\r\n2. ‸\r\n3. b\r\n");
    await vscode.commands.executeCommand("org.insertHeadingRespectContent");
    assert.strictEqual(marked(editor), "* A\r\n1. a\r\n2. \r\n3. b\r\n* ‸\r\n");
  });

  test("org.blankBeforeNewEntry decides the blank line before a new heading or item", async () => {
    await setting("blankBeforeNewEntry.heading", "always");
    await setting("blankBeforeNewEntry.plainListItem", "always");
    try {
      const heading = await openMarked("* A‸\n");
      await vscode.commands.executeCommand("org.insertHeadingRespectContent");
      assert.strictEqual(marked(heading), "* A\n\n* ‸\n");
      const item = await openMarked("- a‸\n");
      await vscode.commands.executeCommand("org.insertItem");
      assert.strictEqual(marked(item), "- a\n\n- ‸\n");
    } finally {
      await setting("blankBeforeNewEntry.heading", undefined);
      await setting("blankBeforeNewEntry.plainListItem", undefined);
    }
  });
});
