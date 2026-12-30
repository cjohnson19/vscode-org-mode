import * as assert from "assert";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { setBabelHost } from "../src/babel-commands";
import { BabelHost, TemporaryDirectory, nodeHost } from "../src/babel-run";

async function openOrg(content: string): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument({ language: "org", content });
  return vscode.window.showTextDocument(document);
}

async function openFile(file: string): Promise<vscode.TextEditor> {
  return vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
}

function moveTo(editor: vscode.TextEditor, line: number, column = 0): void {
  const position = new vscode.Position(line, column);
  editor.selection = new vscode.Selection(position, position);
}

const placeOf = ({ selection }: vscode.TextEditor): [number, number] => [
  selection.active.line,
  selection.active.character,
];

/** Waits, for up to five seconds, until `done` holds; saving writes back after `save` returns. */
async function waitFor(done: () => boolean, tries = 100): Promise<void> {
  if (done() || tries === 0) return;
  await new Promise((resolve) => setTimeout(resolve, 50));
  return waitFor(done, tries - 1);
}

const BLOCK = "#+begin_src sh\necho hello\n#+end_src\n";

/** A host that answers the confirmation with `answer` and pretends every block printed `output`. */
function stubHost(answer: boolean, output: string) {
  const asked: string[] = [];
  const ran: string[] = [];
  const host: BabelHost = {
    environment: { tempFile: (prefix) => path.join(os.tmpdir(), `${prefix}stub`), shell: "/bin/sh" },
    confirm: async (prompt) => {
      asked.push(prompt);
      return answer;
    },
    run: async (plan) => {
      ran.push(plan.stdin);
      return { result: output, stderr: "", exitCode: 0 };
    },
  };
  return { host, asked, ran };
}

suite("Babel commands", function () {
  this.timeout(30000);

  let original: BabelHost | undefined;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "org-babel-hosted-"));

  const useHost = (host: BabelHost): void => {
    const previous = setBabelHost(host);
    original = original ?? previous;
  };

  suiteSetup(async () => {
    await vscode.extensions.getExtension("vscode-org-mode.org-mode")?.activate();
  });

  teardown(() => {
    if (original) setBabelHost(original);
  });

  suiteTeardown(() => fs.rmSync(directory, { recursive: true, force: true }));

  test("the extension and the tests share one copy of the commands module", async () => {
    await openOrg(BLOCK);
    const copies = Object.keys(require.cache).filter((file) =>
      /[\\/]out[\\/]src[\\/]babel-commands\.js$/.test(file),
    );
    assert.strictEqual(copies.length, 1);
    const registered = await vscode.commands.getCommands(true);
    assert.ok(registered.includes("org.babelExecuteSrcBlock"));
  });

  test("executing a block asks first, then inserts the result", async () => {
    const { host, asked, ran } = stubHost(true, "hello\n");
    useHost(host);
    const editor = await openOrg(BLOCK);
    moveTo(editor, 1);
    await vscode.commands.executeCommand("org.babelExecuteSrcBlock");
    assert.deepStrictEqual(asked, ["Evaluate this sh code block on your system? "]);
    assert.deepStrictEqual(ran, ["echo hello\n"]);
    assert.strictEqual(editor.document.getText(), `${BLOCK}\n#+RESULTS:\n: hello\n`);
  });

  test("a block is not run when the answer is no", async () => {
    const { host, asked, ran } = stubHost(false, "hello\n");
    useHost(host);
    const editor = await openOrg(BLOCK);
    moveTo(editor, 1);
    await vscode.commands.executeCommand("org.babelExecuteSrcBlock");
    assert.strictEqual(asked.length, 1);
    assert.deepStrictEqual(ran, []);
    assert.strictEqual(editor.document.getText(), BLOCK);
  });

  test(":eval no is never run", async () => {
    const { host, asked, ran } = stubHost(true, "hello\n");
    useHost(host);
    const text = "#+begin_src sh :eval no\necho hello\n#+end_src\n";
    const editor = await openOrg(text);
    moveTo(editor, 1);
    await vscode.commands.executeCommand("org.babelExecuteSrcBlock");
    assert.deepStrictEqual([asked, ran], [[], []]);
    assert.strictEqual(editor.document.getText(), text);
  });

  test("outside a block nothing runs", async () => {
    const { host, asked } = stubHost(true, "hello\n");
    useHost(host);
    const editor = await openOrg(`text\n\n${BLOCK}`);
    moveTo(editor, 0);
    const applied = await vscode.commands.executeCommand("org.babelExecuteSrcBlock");
    assert.strictEqual(applied, false);
    assert.deepStrictEqual(asked, []);
  });

  test("a real shell block runs once confirmed", async function () {
    if (spawnSync("sh", ["-c", "command -v sh"]).status !== 0) return this.skip();
    const temporary = new TemporaryDirectory();
    const asked: string[] = [];
    useHost(
      nodeHost(temporary, async (prompt) => {
        asked.push(prompt);
        return true;
      }),
    );
    const editor = await openOrg(
      "#+begin_src sh :results output :var who=\"org\"\necho \"hello $who\"\necho 2\n#+end_src\n",
    );
    moveTo(editor, 1);
    await vscode.commands.executeCommand("org.babelExecuteSrcBlock");
    temporary.dispose();
    assert.strictEqual(asked.length, 1);
    assert.ok(editor.document.getText().endsWith("#+end_src\n\n#+RESULTS:\n: hello org\n: 2\n"));
  });

  test("executing the buffer runs every block in turn", async () => {
    const { host, asked } = stubHost(true, "out\n");
    useHost(host);
    const editor = await openOrg(`${BLOCK}\ntext\n\n#+begin_src sh\necho two\n#+end_src\n`);
    await vscode.commands.executeCommand("org.babelExecuteBuffer");
    assert.strictEqual(asked.length, 2);
    assert.strictEqual(
      editor.document.getText(),
      `${BLOCK}\n#+RESULTS:\n: out\n\ntext\n\n#+begin_src sh\necho two\n#+end_src\n\n#+RESULTS:\n: out\n`,
    );
  });

  test("executing a subtree leaves other subtrees alone", async () => {
    const { host, ran } = stubHost(true, "out\n");
    useHost(host);
    const editor = await openOrg(
      "* One\n#+begin_src sh\necho one\n#+end_src\n* Two\n#+begin_src sh\necho two\n#+end_src\n",
    );
    moveTo(editor, 4);
    await vscode.commands.executeCommand("org.babelExecuteSubtree");
    assert.deepStrictEqual(ran, ["echo two\n"]);
    assert.ok(editor.document.getText().startsWith("* One\n#+begin_src sh\necho one\n#+end_src\n* Two\n"));
  });

  test("removing a result", async () => {
    const editor = await openOrg(`${BLOCK}\n#+RESULTS:\n: hello\n\nafter\n`);
    moveTo(editor, 1);
    await vscode.commands.executeCommand("org.babelRemoveResult");
    assert.strictEqual(editor.document.getText(), `${BLOCK}\nafter\n`);
  });

  test("inserting a structure template", async () => {
    const editor = await openOrg("text\n\n");
    moveTo(editor, 1);
    await vscode.commands.executeCommand("org.insertStructureTemplate", "src");
    assert.strictEqual(editor.document.getText(), "text\n#+begin_src \n#+end_src\n");
    assert.deepStrictEqual(
      [editor.selection.active.line, editor.selection.active.character],
      [1, 12],
    );
  });

  test("a structure template wraps the selection", async () => {
    const editor = await openOrg("one\ntwo\nafter\n");
    editor.selection = new vscode.Selection(0, 0, 2, 0);
    await vscode.commands.executeCommand("org.insertStructureTemplate", "quote");
    assert.strictEqual(
      editor.document.getText(),
      "#+begin_quote\none\ntwo\n#+end_quote\nafter\n",
    );
  });

  test("demarcating splits a block at the cursor", async () => {
    const editor = await openOrg("#+begin_src python\na = 1\nb = 2\n#+end_src\n");
    moveTo(editor, 2);
    await vscode.commands.executeCommand("org.babelDemarcateBlock");
    assert.strictEqual(
      editor.document.getText(),
      "#+begin_src python\n  a = 1\n#+end_src\n\n#+begin_src python\n  b = 2\n#+end_src\n",
    );
  });

  test("demarcating outside a block wraps the selection", async () => {
    const editor = await openOrg("x = 1\nafter\n");
    editor.selection = new vscode.Selection(0, 0, 1, 0);
    await vscode.commands.executeCommand("org.babelDemarcateBlock", "python");
    assert.strictEqual(
      editor.document.getText(),
      "#+begin_src python\nx = 1\n#+end_src\nafter\n",
    );
  });

  test("tangling writes the files the blocks name", async () => {
    const org = path.join(directory, "notes.org");
    fs.writeFileSync(
      org,
      "#+begin_src python :tangle yes\nprint(1)\n#+end_src\n\n" +
        "#+begin_src sh :tangle bin/run.sh :mkdirp yes :shebang #!/bin/sh\necho hi\n#+end_src\n",
    );
    await openFile(org);
    await vscode.commands.executeCommand("org.babelTangle");
    const script = path.join(directory, "bin", "run.sh");
    assert.strictEqual(fs.readFileSync(path.join(directory, "notes.py"), "utf8"), "print(1)\n");
    assert.strictEqual(fs.readFileSync(script, "utf8"), "#!/bin/sh\necho hi\n");
    if (process.platform !== "win32") {
      assert.strictEqual(fs.statSync(script).mode & 0o777, 0o755);
    }
  });

  const EDITED = "- item\n  #+begin_src python\n  x = 1\n  if x:\n      print(x)\n  #+end_src\n";

  test("editing a block opens its code in an editor of its language", async () => {
    const editor = await openOrg(EDITED);
    moveTo(editor, 3, 5);
    await vscode.commands.executeCommand("org.editSpecial");
    const edit = vscode.window.activeTextEditor;
    assert.ok(edit && edit.document !== editor.document);
    assert.strictEqual(edit.document.getText(), "x = 1\nif x:\n    print(x)\n");
    assert.strictEqual(edit.document.languageId, "python");
    assert.deepStrictEqual(placeOf(edit), [1, 3]);
    await vscode.commands.executeCommand("org.editSrcAbort");
    assert.strictEqual(editor.document.getText(), EDITED);
    assert.strictEqual(vscode.window.activeTextEditor?.document, editor.document);
    assert.deepStrictEqual(placeOf(vscode.window.activeTextEditor), [2, 0]);
  });

  test("leaving the edit writes the code back with the block's indentation", async () => {
    const editor = await openOrg(EDITED);
    moveTo(editor, 2);
    await vscode.commands.executeCommand("org.editSpecial");
    const edit = vscode.window.activeTextEditor;
    assert.ok(edit && edit.document !== editor.document);
    await edit.edit((builder) =>
      builder.insert(new vscode.Position(3, 0), "\n* not a heading\ny = 2"),
    );
    await vscode.commands.executeCommand("org.editSrcExit");
    assert.strictEqual(
      editor.document.getText(),
      "- item\n  #+begin_src python\n    x = 1\n    if x:\n        print(x)\n\n" +
        "    ,* not a heading\n    y = 2\n  #+end_src\n",
    );
    assert.strictEqual(vscode.window.activeTextEditor?.document, editor.document);
    assert.deepStrictEqual(placeOf(vscode.window.activeTextEditor), [2, 4]);
  });

  test("saving the edit writes back and saves the Org file", async () => {
    const org = path.join(directory, "edit.org");
    fs.writeFileSync(org, "#+begin_src sh\necho one\n#+end_src\n\nafter\n");
    const editor = await openFile(org);
    moveTo(editor, 1);
    await vscode.commands.executeCommand("org.editSpecial");
    const edit = vscode.window.activeTextEditor;
    assert.ok(edit && edit.document !== editor.document);
    await edit.edit((builder) => builder.insert(new vscode.Position(1, 0), "echo two\n"));
    await edit.document.save();
    const written = "#+begin_src sh\n  echo one\n  echo two\n#+end_src\n\nafter\n";
    await waitFor(() => fs.readFileSync(org, "utf8") === written);
    assert.strictEqual(fs.readFileSync(org, "utf8"), written);
    await vscode.commands.executeCommand("org.editSrcExit");
  });

  test("edit special does nothing outside a block", async () => {
    const editor = await openOrg("just text\n");
    const applied = await vscode.commands.executeCommand("org.editSpecial");
    assert.strictEqual(applied, false);
    assert.strictEqual(vscode.window.activeTextEditor?.document, editor.document);
  });
});
