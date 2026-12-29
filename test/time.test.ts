import * as assert from "assert";
import * as vscode from "vscode";

const POINT = "‸";

/** Opens `marked` as an Org document with the cursor at ‸. */
async function open(marked: string): Promise<vscode.TextEditor> {
  await vscode.extensions.getExtension("vscode-org-mode.org-mode")!.activate();
  const document = await vscode.workspace.openTextDocument({
    language: "org",
    content: marked.replace(POINT, ""),
  });
  const editor = await vscode.window.showTextDocument(document);
  const at = document.positionAt(Math.max(marked.indexOf(POINT), 0));
  editor.selection = new vscode.Selection(at, at);
  return editor;
}

/** The editor's text with the cursor marked. */
const state = ({ document, selection }: vscode.TextEditor): string => {
  const text = document.getText();
  const at = document.offsetAt(selection.active);
  return text.slice(0, at) + POINT + text.slice(at);
};

const run = (id: string, args?: unknown) => vscode.commands.executeCommand(id, args);

interface Prompted {
  title: string;
  initial: string;
  preview: string;
}

type Listener<T> = (value: T) => void;

/**
 * Stands in for the date prompt. `answer` gets what the box starts out
 * holding and returns what the user leaves in it, or null to dismiss it.
 */
function answerPrompt(answer: (initial: string) => string | null) {
  const window = vscode.window as unknown as { createInputBox: () => vscode.InputBox };
  const original = window.createInputBox;
  const seen: Prompted[] = [];
  const listening = new vscode.Disposable(() => undefined);
  window.createInputBox = () => {
    const on = {
      changed: (() => undefined) as Listener<string>,
      accepted: (() => undefined) as Listener<void>,
      hidden: (() => undefined) as Listener<void>,
    };
    const box = {
      title: "",
      value: "",
      prompt: "",
      placeholder: "",
      onDidChangeValue: (listener: Listener<string>) => ((on.changed = listener), listening),
      onDidAccept: (listener: Listener<void>) => ((on.accepted = listener), listening),
      onDidHide: (listener: Listener<void>) => ((on.hidden = listener), listening),
      show: () => {
        const initial = box.value;
        const typed = answer(initial);
        if (typed !== null) {
          box.value = typed;
          on.changed(typed);
        }
        seen.push({ title: box.title, initial, preview: box.prompt });
        if (typed === null) on.hidden();
        else on.accepted();
      },
      hide: () => on.hidden(),
      dispose: () => undefined,
    };
    return box as unknown as vscode.InputBox;
  };
  return { seen, restore: () => (window.createInputBox = original) };
}

async function withSetting(key: string, value: unknown, action: () => Promise<void>) {
  const settings = vscode.workspace.getConfiguration("org");
  await settings.update(key, value, vscode.ConfigurationTarget.Global);
  try {
    await action();
  } finally {
    await settings.update(key, undefined, vscode.ConfigurationTarget.Global);
  }
}

suite("Time", () => {
  test("inserts an active timestamp from the answer", async () => {
    const editor = await open("Meet ‸\n");
    await run("org.timestamp", { input: "2027-03-10 14:30" });
    assert.strictEqual(state(editor), "Meet <2027-03-10 Wed 14:30>‸\n");
  });

  test("inserts an inactive timestamp", async () => {
    const editor = await open("Met ‸\n");
    await run("org.timestampInactive", { input: "2/15/2027 11am-1pm" });
    assert.strictEqual(state(editor), "Met [2027-02-15 Mon 11:00-13:00]‸\n");
  });

  test("an empty answer is today, with a time when asked for one", async () => {
    const editor = await open("‸");
    await run("org.timestamp", { input: "" });
    assert.ok(/^<\d{4}-\d\d-\d\d \w{3}>‸$/.test(state(editor)), state(editor));
    const withTime = await open("‸");
    await run("org.timestamp", { input: "", withTime: true });
    assert.ok(/^<\d{4}-\d\d-\d\d \w{3} \d\d:\d\d>‸$/.test(state(withTime)), state(withTime));
  });

  test("inserts the current time without asking", async () => {
    const prompt = answerPrompt(() => "2027-03-10");
    try {
      const editor = await open("‸");
      await run("org.timestampNow");
      assert.ok(/^<\d{4}-\d\d-\d\d \w{3} \d\d:\d\d>‸$/.test(state(editor)), state(editor));
      const inactive = await open("‸");
      await run("org.timestampInactiveNow");
      assert.ok(/^\[\d{4}-\d\d-\d\d \w{3} \d\d:\d\d\]‸$/.test(state(inactive)), state(inactive));
      assert.deepStrictEqual(prompt.seen, []);
    } finally {
      prompt.restore();
    }
  });

  test("a second call right away makes a range", async () => {
    const editor = await open("‸\n");
    await run("org.timestamp", { input: "2027-03-10" });
    await run("org.timestampInactive", { input: "2027-03-12" });
    assert.strictEqual(state(editor), "<2027-03-10 Wed>--[2027-03-12 Fri]‸\n");
  });

  test("a call after other edits starts a new timestamp", async () => {
    const editor = await open("‸\n");
    await run("org.timestamp", { input: "2027-03-10" });
    await editor.edit((builder) => builder.insert(editor.selection.active, " to "));
    await run("org.timestamp", { input: "2027-03-12" });
    assert.strictEqual(state(editor), "<2027-03-10 Wed> to <2027-03-12 Fri>‸\n");
  });

  test("changes the timestamp at the cursor and keeps its repeater", async () => {
    const editor = await open("<2027-03-1‸0 Wed +1w>\n");
    await run("org.timestamp", { input: "2027-03-11" });
    assert.strictEqual(state(editor), "<2027-03-11 Thu +1w‸>\n");
  });

  test("the prompt starts from the timestamp at the cursor and shows how the answer reads", async () => {
    const prompt = answerPrompt((initial) => `++1d ${initial}`);
    try {
      const editor = await open("<2027-03-1‸0 Wed 14:30>\n");
      await run("org.timestamp");
      assert.strictEqual(state(editor), "<2027-03-11 Thu 14:30>‸\n");
      assert.deepStrictEqual(prompt.seen, [
        {
          title: "Timestamp",
          initial: "14:30",
          preview: "Date+time [2027-03-10]: => <2027-03-11 Thu 14:30>",
        },
      ]);
    } finally {
      prompt.restore();
    }
  });

  test("a dismissed prompt changes nothing", async () => {
    const prompt = answerPrompt(() => null);
    try {
      const editor = await open("* Task\nx ‸ y\n");
      assert.strictEqual(await run("org.timestampInactive"), false);
      assert.strictEqual(await run("org.schedule"), false);
      assert.strictEqual(state(editor), "* Task\nx ‸ y\n");
      assert.deepStrictEqual(
        prompt.seen.map(({ title }) => title),
        ["Inactive timestamp", "Schedule"],
      );
    } finally {
      prompt.restore();
    }
  });

  test("up and down change the field at the cursor", async () => {
    const editor = await open("<2027-03-10 Wed 14:3‸2 +1w>\n");
    await run("org.timestampUp");
    assert.strictEqual(state(editor), "<2027-03-10 Wed 14:3‸5 +1w>\n");
    const month = await open("<2027-0‸1-31 Sun>\n");
    await run("org.timestampDown");
    assert.strictEqual(state(month), "<2026-1‸2-31 Thu>\n");
  });

  test("minutes move by the step in org.timestampRoundingMinutes", async () =>
    withSetting("timestampRoundingMinutes", [0, 15], async () => {
      const editor = await open("<2027-03-10 Wed 14:3‸2>\n");
      await run("org.timestampUp");
      assert.strictEqual(state(editor), "<2027-03-10 Wed 14:4‸5>\n");
    }));

  test("up day and down day move the date wherever the cursor is", async () => {
    const editor = await open("<2027-02-28 Sun 1‸0:00 +1w>\n");
    await run("org.timestampUpDay");
    assert.strictEqual(state(editor), "<2027-03-01 Mon 1‸0:00 +1w>\n");
    await run("org.timestampDownDay");
    await run("org.timestampDownDay");
    assert.strictEqual(state(editor), "<2027-02-27 Sat 1‸0:00 +1w>\n");
  });

  test("toggles a timestamp between active and inactive", async () => {
    const editor = await open("<2027-03-1‸0 Wed>\n");
    await run("org.toggleTimestampType");
    assert.strictEqual(state(editor), "[2027-03-1‸0 Wed]\n");
    await run("org.timestampUp");
    assert.strictEqual(state(editor), "[2027-03-1‸1 Thu]\n");
  });

  test("timestamp keys do nothing away from a timestamp", async () => {
    const editor = await open("* TODO Ta‸sk\n");
    assert.strictEqual(await run("org.timestampUp"), false);
    assert.strictEqual(await run("org.timestampDownDay"), false);
    assert.strictEqual(await run("org.toggleTimestampType"), false);
    assert.strictEqual(state(editor), "* TODO Ta‸sk\n");
  });

  test("increment and decrement context shift any timestamp by a day", async () => {
    const editor = await open("<2027-12-31 Fri 14:‸30-15:00 +1w>\n");
    await run("org.incrementContext");
    assert.strictEqual(editor.document.getText(), "<2028-01-01 Sat 14:30-15:00 +1w>\n");
    await run("org.decrementContext");
    await run("org.decrementContext");
    assert.strictEqual(editor.document.getText(), "<2027-12-30 Thu 14:30-15:00 +1w>\n");
  });

  test("schedules and sets a deadline on the entry", async () => {
    const editor = await open("* TODO Task\nbo‸dy\n");
    await run("org.schedule", { input: "2027-03-10 9:00" });
    await run("org.deadline", { input: "2027-03-12" });
    assert.strictEqual(
      editor.document.getText(),
      "* TODO Task\nDEADLINE: <2027-03-12 Fri> SCHEDULED: <2027-03-10 Wed 09:00>\nbody\n",
    );
    await run("org.removeSchedule");
    assert.strictEqual(
      editor.document.getText(),
      "* TODO Task\nDEADLINE: <2027-03-12 Fri>\nbody\n",
    );
    await run("org.removeDeadline");
    assert.strictEqual(editor.document.getText(), "* TODO Task\nbody\n");
  });

  test("rescheduling starts from the old date and keeps its repeater", async () => {
    const prompt = answerPrompt((initial) => `++2d ${initial}`);
    try {
      const editor = await open("* Task‸\nSCHEDULED: <2027-03-10 Wed 08:00 +1w>\n");
      await run("org.schedule");
      assert.strictEqual(state(editor), "* Task‸\nSCHEDULED: <2027-03-12 Fri 08:00 +1w>\n");
      assert.deepStrictEqual(prompt.seen, [
        {
          title: "Schedule",
          initial: "08:00",
          preview: "Date+time [2027-03-10]: => <2027-03-12 Fri 08:00>",
        },
      ]);
    } finally {
      prompt.restore();
    }
  });

  test("schedules every heading in the selection", async () => {
    const editor = await open("* A\n* B\nSCHEDULED: <2027-03-10 Wed>\n* C\n");
    editor.selection = new vscode.Selection(0, 0, 3, 0);
    await run("org.schedule", { input: "2027-03-12" });
    assert.strictEqual(
      editor.document.getText(),
      "* A\nSCHEDULED: <2027-03-12 Fri>\n* B\nSCHEDULED: <2027-03-12 Fri>\n* C\n",
    );
  });

  test("scheduling does nothing before the first heading", async () => {
    const editor = await open("intro‸\n* Task\n");
    assert.strictEqual(await run("org.schedule", { input: "2027-03-10" }), false);
    await run("org.removeDeadline");
    assert.strictEqual(state(editor), "intro‸\n* Task\n");
  });
});
