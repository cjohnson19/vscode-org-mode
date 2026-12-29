import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { abbreviatePath } from "../src/link-commands";
import {
  acceptPicker,
  closeEditors,
  openFile,
  readFile,
  removeDir,
  tempDir,
  writeFile,
} from "./support/temp-files";

suite("Refile and archive", () => {
  const state = { dir: "" };
  setup(() => {
    state.dir = tempDir();
  });
  teardown(async () => {
    await closeEditors();
    removeDir(state.dir);
  });

  test("refile moves a subtree under a heading of the same file", async () => {
    const file = writeFile(state.dir, "notes.org", "* A\nbody\n* B\n** C\n");
    const editor = await openFile(file);
    const done = await vscode.commands.executeCommand("org.refile", { path: ["B"] });
    assert.strictEqual(done, true);
    assert.strictEqual(editor.document.getText(), "* B\n** C\n** A\nbody\n");
  });

  test("refile moves a subtree to a heading of another file", async () => {
    const other = writeFile(state.dir, "projects.org", "* Inbox\n** Old\n* Later\n");
    const file = writeFile(state.dir, "notes.org", "* Keep\n** Move :tag:\n*** Sub\n* End\n");
    const editor = await openFile(file, "* Keep\n".length);
    const done = await vscode.commands.executeCommand("org.refile", {
      file: "projects.org",
      path: ["Inbox"],
    });
    assert.strictEqual(done, true);
    assert.strictEqual(editor.document.getText(), "* Keep\n* End\n");
    assert.strictEqual(
      readFile(other),
      `* Inbox\n** Old\n** Move${" ".repeat(65)}:tag:\n*** Sub\n* Later\n`,
    );
  });

  test("refile to the top level of another file", async () => {
    const other = writeFile(state.dir, "projects.org", "* Inbox");
    const file = writeFile(state.dir, "notes.org", "* Keep\n** Move\n");
    await openFile(file, "* Keep\n".length);
    await vscode.commands.executeCommand("org.refile", { file: other, path: [] });
    assert.strictEqual(readFile(other), "* Inbox\n* Move\n");
  });

  test("refile offers the file and its headings to pick from", async () => {
    const file = writeFile(state.dir, "notes.org", "* A\n** B\n* C\n");
    const editor = await openFile(file, "* A\n".length);
    const refiled = vscode.commands.executeCommand("org.refile");
    await acceptPicker();
    assert.strictEqual(await refiled, true);
    assert.strictEqual(editor.document.getText(), "* A\n* C\n* B\n");
  });

  test("refile refuses a target inside the subtree", async () => {
    const file = writeFile(state.dir, "notes.org", "* A\n** B\n");
    const editor = await openFile(file);
    const done = await vscode.commands.executeCommand("org.refile", { path: ["A", "B"] });
    assert.strictEqual(done, false);
    assert.strictEqual(editor.document.getText(), "* A\n** B\n");
  });

  test("archive moves the entry to a new archive file", async () => {
    const file = writeFile(state.dir, "notes.org", "* Keep\n** TODO Old :tag:\nbody\n* End\n");
    const editor = await openFile(file, "* Keep\n** TODO".length);
    const done = await vscode.commands.executeCommand("org.archiveSubtree");
    assert.strictEqual(done, true);
    assert.strictEqual(editor.document.getText(), "* Keep\n* End\n");
    assert.strictEqual(editor.document.offsetAt(editor.selection.active), "* Keep\n".length);
    const archived = readFile(path.join(state.dir, "notes.org_archive"));
    const expected = [
      "#    -*- mode: org -*-",
      "",
      "",
      `Archived entries from file ${file}`,
      "",
      "",
      `* TODO Old${" ".repeat(62)}:tag:`,
      ":PROPERTIES:",
      ":ARCHIVE_TIME: TIME",
      `:ARCHIVE_FILE: ${abbreviatePath(file)}`,
      ":ARCHIVE_OLPATH: Keep",
      ":ARCHIVE_CATEGORY: notes",
      ":ARCHIVE_TODO: TODO",
      ":END:",
      "body",
      "",
    ].join("\n");
    assert.strictEqual(
      archived.replace(/\d{4}-\d\d-\d\d \w{3} \d\d:\d\d/, "TIME"),
      expected,
    );
  });

  test("archive adds to an archive file that is there", async () => {
    const archive = writeFile(state.dir, "notes.org_archive", "* Earlier\n");
    const file = writeFile(state.dir, "notes.org", "* Old\n");
    await openFile(file);
    await vscode.commands.executeCommand("org.archiveSubtree");
    assert.ok(readFile(archive).startsWith("* Earlier\n\n* Old\n:PROPERTIES:\n:ARCHIVE_TIME:"));
  });

  test("archive follows the file's own location", async () => {
    const file = writeFile(
      state.dir,
      "notes.org",
      "#+ARCHIVE: ::* Archived\n* Old\n* Archived\n",
    );
    const editor = await openFile(file, "#+ARCHIVE: ::* Archived\n".length);
    await vscode.commands.executeCommand("org.archiveSubtree");
    assert.ok(
      editor.document
        .getText()
        .startsWith("#+ARCHIVE: ::* Archived\n* Archived\n\n** Old\n:PROPERTIES:\n:ARCHIVE_TIME:"),
    );
    assert.strictEqual(fs.existsSync(path.join(state.dir, "notes.org_archive")), false);
  });

  test("archive needs an entry", async () => {
    const file = writeFile(state.dir, "notes.org", "intro\n* Heading\n");
    const editor = await openFile(file);
    assert.strictEqual(await vscode.commands.executeCommand("org.archiveSubtree"), false);
    assert.strictEqual(editor.document.getText(), "intro\n* Heading\n");
  });
});
