import * as assert from "assert";
import * as vscode from "vscode";
import { todoDecorations } from "../src/highlight";

const texts = (document: vscode.TextDocument, ranges: vscode.Range[]): string[] =>
  ranges.map((range) => document.getText(range));

async function openOrg(content: string): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument({ language: "org", content });
  await vscode.window.showTextDocument(document);
  return document;
}

async function setting(key: string, value: unknown): Promise<void> {
  await vscode.workspace
    .getConfiguration("org")
    .update(key, value, vscode.ConfigurationTarget.Global);
}

suite("TODO keyword highlighting", () => {
  teardown(async () => {
    await setting("todoKeywords", undefined);
    await setting("todoKeywordColors", undefined);
    await setting("fontifyDoneHeadline", undefined);
  });

  test("decorates the default keywords by type", async () => {
    const document = await openOrg("* TODO One\n** DONE Two :tag:\n* NASA Three\n");
    const decorations = todoDecorations(document);
    assert.deepStrictEqual(texts(document, decorations.todo), ["TODO"]);
    assert.deepStrictEqual(texts(document, decorations.done), ["DONE"]);
    assert.deepStrictEqual(texts(document, decorations.doneHeadline), ["Two :tag:"]);
    assert.strictEqual(decorations.custom.size, 0);
  });

  test("follows org.todoKeywords and #+TODO lines", async () => {
    await setting("todoKeywords", ["NEXT", "WAITING", "FINISHED"]);
    const configured = await openOrg("* NEXT One\n* FINISHED Two\n* TODO Three\n");
    assert.deepStrictEqual(texts(configured, todoDecorations(configured).todo), ["NEXT"]);
    assert.deepStrictEqual(texts(configured, todoDecorations(configured).done), ["FINISHED"]);

    const inBuffer = await openOrg("#+TODO: OPEN | CLOSED\n* OPEN One\n* CLOSED Two\n* NEXT Three\n");
    assert.deepStrictEqual(texts(inBuffer, todoDecorations(inBuffer).todo), ["OPEN"]);
    assert.deepStrictEqual(texts(inBuffer, todoDecorations(inBuffer).done), ["CLOSED"]);
  });

  test("gives keywords in org.todoKeywordColors their own color", async () => {
    await setting("todoKeywords", ["TODO", "WAITING", "DONE"]);
    await setting("todoKeywordColors", { WAITING: "#d19a66" });
    const document = await openOrg("* TODO One\n* WAITING Two\n* WAITING Three\n");
    const decorations = todoDecorations(document);
    assert.deepStrictEqual(texts(document, decorations.todo), ["TODO"]);
    assert.deepStrictEqual([...decorations.custom.keys()], ["#d19a66"]);
    assert.deepStrictEqual(texts(document, decorations.custom.get("#d19a66")), ["WAITING", "WAITING"]);
  });

  test("leaves done headlines alone when org.fontifyDoneHeadline is off", async () => {
    await setting("fontifyDoneHeadline", false);
    const document = await openOrg("* DONE One\n");
    assert.deepStrictEqual(todoDecorations(document).doneHeadline, []);
    assert.deepStrictEqual(texts(document, todoDecorations(document).done), ["DONE"]);
  });

  test("contributes the theme colors the decorations use", () => {
    const extension = vscode.extensions.all.find(
      ({ packageJSON }) => packageJSON.name === "org-mode" && packageJSON.contributes?.colors,
    );
    assert.deepStrictEqual(
      extension.packageJSON.contributes.colors.map(({ id }: { id: string }) => id),
      ["org.todoKeywordForeground", "org.doneKeywordForeground", "org.doneHeadlineForeground"],
    );
  });
});
