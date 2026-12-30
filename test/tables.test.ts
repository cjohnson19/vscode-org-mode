import * as assert from "assert";
import * as vscode from "vscode";

const POINT = "‸";
const MARK = "⁁";

/**
 * Opens Org text with the cursor at ‸ (and a selection from ⁁, if there is
 * one), runs `action`, and returns the text with the cursor marked.
 */
async function edited(
  input: string,
  action: (editor: vscode.TextEditor) => Thenable<unknown>,
): Promise<string> {
  const content = input.replace(POINT, "").replace(MARK, "");
  const active = input.replace(MARK, "").indexOf(POINT);
  const anchor = input.includes(MARK) ? input.replace(POINT, "").indexOf(MARK) : active;
  const document = await vscode.workspace.openTextDocument({ language: "org", content });
  const editor = await vscode.window.showTextDocument(document);
  editor.selection = new vscode.Selection(
    document.positionAt(anchor),
    document.positionAt(active),
  );
  await action(editor);
  const text = document.getText();
  const cursor = document.offsetAt(editor.selection.active);
  return text.slice(0, cursor) + POINT + text.slice(cursor);
}

const command =
  (id: string, ...args: unknown[]) =>
  () =>
    vscode.commands.executeCommand(id, ...args);

async function withSetting<T>(key: string, value: unknown, action: () => Promise<T>): Promise<T> {
  const config = vscode.workspace.getConfiguration("org");
  await config.update(key, value, vscode.ConfigurationTarget.Global);
  try {
    return await action();
  } finally {
    await config.update(key, undefined, vscode.ConfigurationTarget.Global);
  }
}

suite("Tables", () => {
  const cases: [string, string, string, string][] = [
    ["align", "org.tableAlign", "|a|bb‸|\n|ccc|d|\n", "| a   | ‸bb |\n| ccc | d  |\n"],
    ["next field", "org.tableNextField", "| a‸ | b |\n|ccc|d|\n", "| a   | ‸b |\n| ccc | d |\n"],
    ["next field adds a row", "org.tableNextField", "| a | b‸ |\n", "| a | b |\n| ‸  |   |\n"],
    ["previous field", "org.tablePreviousField", "| a | b‸ |\n", "| ‸a | b |\n"],
    ["next row", "org.tableNextRow", "| a | b‸ |\n| c | d |\n", "| a | b |\n| c | ‸d |\n"],
    ["insert column", "org.tableInsertColumn", "| a | b‸ |\n", "| a | ‸  | b |\n"],
    ["delete column", "org.tableDeleteColumn", "| a | b‸ | c |\n", "| a | ‸c |\n"],
    ["move column left", "org.tableMoveColumnLeft", "| a | b‸ |\n", "| ‸b | a |\n"],
    ["move column right", "org.tableMoveColumnRight", "| a‸ | b |\n", "| b | ‸a |\n"],
    ["insert row", "org.tableInsertRow", "| a‸ | b |\n", "| ‸  |   |\n| a | b |\n"],
    ["delete row", "org.tableKillRow", "| a‸ | b |\n| c | d |\n", "| c‸ | d |\n"],
    ["move row up", "org.tableMoveRowUp", "| a | b |\n| c‸ | d |\n", "| c‸ | d |\n| a | b |\n"],
    ["move row down", "org.tableMoveRowDown", "| a‸ | b |\n| c | d |\n", "| c | d |\n| a‸ | b |\n"],
    ["horizontal line", "org.tableInsertHline", "| a‸ | b |\n", "| a‸ | b |\n|---+---|\n"],
    [
      "horizontal line and move",
      "org.tableHlineAndMove",
      "| a‸ | b |\n",
      "| a | b |\n|---+---|\n| ‸  |   |\n",
    ],
  ];
  cases.forEach(([name, id, input, expected]) =>
    test(name, async () => assert.strictEqual(await edited(input, command(id)), expected)),
  );

  test("commands do nothing outside a table", async () => {
    const input = "some‸ text\n| a |\n";
    const text = await edited(input, async () =>
      assert.strictEqual(await vscode.commands.executeCommand("org.tableNextField"), false),
    );
    assert.strictEqual(text, input);
  });

  test("create a table of a given size", async () => {
    assert.strictEqual(
      await edited("* Heading\n‸\n", command("org.tableCreate", "3x2")),
      "* Heading\n‸|   |   |   |\n|---+---+---|\n|   |   |   |\n\n",
    );
  });

  test("create with a selection converts it", async () => {
    assert.strictEqual(
      await edited("⁁a b\nc d‸\n", command("org.tableCreate")),
      "| ‸a | b |\n| c | d |\n",
    );
  });

  test("convert a region with a given separator", async () => {
    assert.strictEqual(
      await edited("⁁a b,c\nd,e f‸\n", command("org.tableConvertRegion", "comma")),
      "‸| a b | c   |\n| d   | e f |\n",
    );
    assert.strictEqual(
      await edited("⁁a b;c\nd;e f‸\n", command("org.tableConvertRegion", { regexp: ";" })),
      "| ‸a b | c   |\n| d   | e f |\n",
    );
  });

  test("a table edit with its formulas is one undo step", async () => {
    const input = "| a‸ | b |\n#+TBLFM: $2=$1\n";
    const text = await edited(input, async (editor) => {
      await vscode.commands.executeCommand("org.tableInsertColumn");
      assert.strictEqual(editor.document.getText(), "|   | a | b |\n#+TBLFM: $3=$2\n");
      await vscode.commands.executeCommand("undo");
    });
    assert.strictEqual(text.replace(POINT, ""), input.replace(POINT, ""));
  });

  test("settings reach the table commands", async () => {
    const input = "| a‸ | b |\n|---+---|\n| c | d |\n";
    assert.strictEqual(
      await edited(input, command("org.tableNextField")),
      "| a | ‸b |\n|---+---|\n| c | d |\n",
    );
    const numbers = "| x‸ |\n| 1 |\n| yy |\n| zz |\n";
    assert.strictEqual(
      await edited(numbers, command("org.tableAlign")),
      "| ‸x  |\n| 1  |\n| yy |\n| zz |\n",
    );
    assert.strictEqual(
      await withSetting("tableNumberFraction", 0.25, () =>
        edited(numbers, command("org.tableAlign")),
      ),
      "| ‸ x |\n|  1 |\n| yy |\n| zz |\n",
    );
  });
});

suite("Table formulas", () => {
  const sums = "| 1 | 2‸ |  |\n| 3 | 4 |  |\n#+TBLFM: $3=$1+$2\n";
  const chain = "| 1‸ |  |  |\n#+TBLFM: $3=$2+1::$2=$1+1\n";
  const product = "\n| 3 | 4 |  |\n#+TBLFM: $3=$1*$2\n";
  const lineDone = "| 1 | ‸2 | 3 |\n| 3 | 4 |   |\n#+TBLFM: $3=$1+$2\n";
  const cases: [string, string, string, string][] = [
    ["C-c * recalculates the line", "org.ctrlCStar", sums, lineDone],
    ["recalculate the line", "org.tableRecalculateLine", sums, lineDone],
    [
      "recalculate the table",
      "org.tableRecalculate",
      sums,
      "| 1 | ‸2 | 3 |\n| 3 | 4 | 7 |\n#+TBLFM: $3=$1+$2\n",
    ],
    ["iterate the table", "org.tableIterate", chain, "| ‸1 | 2 | 3 |\n#+TBLFM: $3=$2+1::$2=$1+1\n"],
    [
      "recalculate every table",
      "org.tableRecalculateBufferTables",
      `| 1‸ | 2 |  |\n#+TBLFM: $3=$1+$2\n${product}`,
      "| 1‸ | 2 | 3 |\n#+TBLFM: $3=$1+$2\n\n| 3 | 4 | 12 |\n#+TBLFM: $3=$1*$2\n",
    ],
    [
      "iterate every table",
      "org.tableIterateBufferTables",
      `${chain}${product}`,
      "| 1‸ | 2 | 3 |\n#+TBLFM: $3=$2+1::$2=$1+1\n\n| 3 | 4 | 12 |\n#+TBLFM: $3=$1*$2\n",
    ],
    [
      "C-c C-c applies the line of formulas it is on",
      "org.ctrlCCtrlC",
      "| 1 | 2 |  |\n| 3 | 4 |  |\n#+TBLFM: $3=$1+$2\n#+TBLFM: $3=$1*$2‸\n",
      "| 1 | 2 |  2 |\n| 3 | 4 | 12 |\n#+TBLFM: $3=$1+$2\n#+TBLFM: $3=$1*$2‸\n",
    ],
    [
      "C-c C-c at the start of a table recalculates it",
      "org.ctrlCCtrlC",
      "‸| 1 | 2 |  |\n| 3 | 4 |  |\n#+TBLFM: $3=$1+$2\n",
      "‸| 1 | 2 | 3 |\n| 3 | 4 | 7 |\n#+TBLFM: $3=$1+$2\n",
    ],
    [
      "TAB recalculates a line marked for it",
      "org.tab",
      "| # | 2‸ | 3 |  |\n#+TBLFM: $4=$2*$3\n",
      "| # | 2 | ‸3 | 6 |\n#+TBLFM: $4=$2*$3\n",
    ],
    [
      "a remote reference reads another table",
      "org.tableRecalculate",
      "#+NAME: a\n| 5 |\n\n| ‸ |\n#+TBLFM: $1=remote(a, @1$1)*2\n",
      "#+NAME: a\n| 5 |\n\n| ‸10 |\n#+TBLFM: $1=remote(a, @1$1)*2\n",
    ],
    ["C-# changes the mark of a line", "org.tableRotateRecalcMarks", "| a‸ | b |\n", "| # | ‸a | b |\n"],
    [
      "a formula out of reach leaves the table alone",
      "org.tableRecalculate",
      "| 1‸ | 2 |  |\n#+TBLFM: $3='(+ $1 $2)\n",
      "| 1‸ | 2 |  |\n#+TBLFM: $3='(+ $1 $2)\n",
    ],
  ];
  cases.forEach(([name, id, input, expected]) =>
    test(name, async () => assert.strictEqual(await edited(input, command(id)), expected)),
  );

  // Before the first bar there is no column to add up, so nothing is copied
  // and the clipboard of whoever runs the tests is left alone.
  test("C-c + answers where there is no column to add up", async () => {
    const input = "‸| 1 |\n| 2 |\n";
    const text = await edited(input, async () =>
      assert.strictEqual(await vscode.commands.executeCommand("org.tableSum"), true),
    );
    assert.strictEqual(text, input);
  });

  test("settings reach the formulas", async () => {
    const duration = "| 1:30‸ | 0:45 |  |\n#+TBLFM: $3=$1+$2;t\n";
    assert.strictEqual(
      await edited(duration, command("org.tableRecalculate")),
      "| ‸1:30 | 0:45 | 2.25 |\n#+TBLFM: $3=$1+$2;t\n",
    );
    assert.strictEqual(
      await withSetting("tableDurationCustomFormat", "minutes", () =>
        edited(duration, command("org.tableRecalculate")),
      ),
      "| ‸1:30 | 0:45 | 135.0 |\n#+TBLFM: $3=$1+$2;t\n",
    );
    assert.strictEqual(
      await withSetting("tableFormulaConstants", { g: "9.81" }, () =>
        edited("| 2‸ |  |\n#+TBLFM: $2=$1*$g\n", command("org.tableRecalculate")),
      ),
      "| ‸2 | 19.62 |\n#+TBLFM: $2=$1*$g\n",
    );
  });
});
