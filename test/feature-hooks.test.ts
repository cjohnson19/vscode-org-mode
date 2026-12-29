import * as assert from "assert";
import * as vscode from "vscode";
import { EntryTarget } from "../src/core/agenda/actions";
import { applyChanges } from "../src/core/edit";
import { allHeadlines } from "../src/core/selection";
import { formatTimestamp } from "../src/core/timestamp";
import { agendaHooks, captureDate } from "../src/feature-hooks";
import { editorConfig, parseText } from "../src/org-document";

const NOW = { year: 2026, month: 12, day: 28, hour: 9, minute: 30 };

const entry = (text: string, index: number): EntryTarget => {
  const parsed = parseText(text, editorConfig());
  return { ...parsed, headline: allHeadlines(parsed.tree)[index] };
};

async function withSetting(key: string, value: unknown, action: () => void) {
  const settings = vscode.workspace.getConfiguration("org");
  await settings.update(key, value, vscode.ConfigurationTarget.Global);
  try {
    action();
  } finally {
    await settings.update(key, undefined, vscode.ConfigurationTarget.Global);
  }
}

suite("Agenda and capture use the full commands", () => {
  test("a TODO change from the agenda logs CLOSED and keeps the parent's count", () =>
    withSetting("logDone", "time", () => {
      const text = "* Project [0/1]\n** TODO Task\n";
      const { changes } = agendaHooks.actions!.todo!(entry(text, 1), NOW);
      assert.strictEqual(
        applyChanges(text, changes),
        "* Project [1/1]\n** DONE Task\nCLOSED: [2026-12-28 Mon 09:30]\n",
      );
    }));

  test("a TODO change from the agenda repeats the task", () => {
    const text = "* TODO Task\nSCHEDULED: <2026-12-20 Sun ++1w>\n";
    const { changes, message } = agendaHooks.actions!.todo!(entry(text, 0), NOW);
    assert.strictEqual(
      applyChanges(text, changes),
      "* TODO Task\nSCHEDULED: <2027-01-03 Sun ++1w>\n" +
        ":PROPERTIES:\n:LAST_REPEAT: [2026-12-28 Mon 09:30]\n:END:\n" +
        '- State "DONE"       from "TODO"       [2026-12-28 Mon 09:30]\n',
    );
    assert.strictEqual(message, "Entry repeats: SCHEDULED: <2027-01-03 Sun ++1w> ");
  });

  test("a new date from the agenda is logged under org.logRedeadline", () =>
    withSetting("logRedeadline", "time", () => {
      const text = "* TODO Task\nDEADLINE: <2026-12-20 Sun>\n";
      const stamp = agendaHooks.readDate!("2027-01-04", NOW);
      const { changes } = agendaHooks.actions!.plan!(entry(text, 0), "DEADLINE", stamp);
      assert.match(
        applyChanges(text, changes),
        /^\* TODO Task\nDEADLINE: <2027-01-04 Mon>\n- New deadline from "\[2026-12-20 Sun\]" on \[.*\]\n$/,
      );
    }));

  test("a priority change from the agenda steps from the default", () => {
    const text = "* TODO Task\n";
    const changes = agendaHooks.actions!.priority!(entry(text, 0), "up");
    assert.strictEqual(applyChanges(text, changes), "* TODO [#B] Task\n");
  });

  test("tags set from the agenda are aligned", () => {
    const text = "* Task\n";
    const changes = agendaHooks.actions!.tags!(entry(text, 0), ["work"]);
    assert.match(applyChanges(text, changes), /^\* Task {2,}:work:\n$/);
  });

  test("the agenda's date prompt reads Org's relative dates", () => {
    const stamp = agendaHooks.readDate!("+2d 14:00", NOW);
    assert.ok(stamp);
    assert.strictEqual(formatTimestamp(stamp), "<2026-12-30 Wed 14:00>");
  });

  test("a capture date prompt left empty means now", () => {
    assert.deepStrictEqual(captureDate("", NOW), {
      date: { year: 2026, month: 12, day: 28 },
      time: { hour: 9, minute: 30 },
      timeGiven: false,
    });
    assert.deepStrictEqual(captureDate("fri 10am", NOW), {
      date: { year: 2027, month: 1, day: 1 },
      time: { hour: 10, minute: 0 },
      timeGiven: true,
    });
  });
});
