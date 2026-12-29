import * as assert from "assert";
import {
  EntryTarget,
  defaultEntryActions as actions,
  parseIsoDate,
  plannedStamp,
  replanned,
} from "../../src/core/agenda/actions";
import { TextChange, applyChanges, createContext } from "../../src/core/edit";
import { headlineAt } from "../../src/core/entry";

const NOW = { year: 2027, month: 1, day: 5, hour: 9, minute: 5 };

/** The entry whose heading holds `title`, in `text`. */
const target = (text: string, title: string): EntryTarget => {
  const { src, tree, settings } = createContext(text);
  const headline = headlineAt(src, tree, text.indexOf(title));
  assert.ok(headline, `no heading with ${title}`);
  return { src, tree, settings, headline };
};

const apply = (text: string, changes: TextChange[] | null): string | null =>
  changes === null ? null : applyChanges(text, changes);

suite("agenda remote actions", () => {
  test("todo cycles through every keyword and back to none", () => {
    const steps = [
      "#+TODO: TODO NEXT | DONE\n* Task\n",
      "#+TODO: TODO NEXT | DONE\n* TODO Task\n",
      "#+TODO: TODO NEXT | DONE\n* NEXT Task\n",
      "#+TODO: TODO NEXT | DONE\n* DONE Task\n",
      "#+TODO: TODO NEXT | DONE\n* Task\n",
    ];
    steps.slice(0, -1).forEach((text, index) =>
      assert.strictEqual(
        apply(text, actions.todo(target(text, "Task"), NOW).changes),
        steps[index + 1],
      ),
    );
  });

  test("priority starts at the default and drops off past either end", () => {
    const up = ["* TODO Task\n", "* TODO [#B] Task\n", "* TODO [#A] Task\n", "* TODO Task\n"];
    const down = ["* TODO Task\n", "* TODO [#B] Task\n", "* TODO [#C] Task\n", "* TODO Task\n"];
    up.slice(0, -1).forEach((text, index) =>
      assert.strictEqual(
        apply(text, actions.priority(target(text, "Task"), "up")),
        up[index + 1],
      ),
    );
    down.slice(0, -1).forEach((text, index) =>
      assert.strictEqual(
        apply(text, actions.priority(target(text, "Task"), "down")),
        down[index + 1],
      ),
    );
  });

  test("priority honors the file's range", () => {
    const text = "#+PRIORITIES: A E C\n* [#D] Task\n";
    assert.strictEqual(
      apply(text, actions.priority(target(text, "Task"), "down")),
      "#+PRIORITIES: A E C\n* [#E] Task\n",
    );
  });

  test("tags replace the heading's own tags", () => {
    const text = "* TODO Task :old:\n";
    const tagged = apply(text, actions.tags(target(text, "Task"), ["a", "b"]));
    assert.ok(tagged?.startsWith("* TODO Task "));
    assert.ok(tagged?.endsWith(":a:b:\n"));
    assert.strictEqual(
      apply(text, actions.tags(target(text, "Task"), [])),
      "* TODO Task\n",
    );
  });

  test("schedule and deadline set, change and remove planning", () => {
    const text = "* TODO Task\nBody\n";
    const date = parseIsoDate("2027-01-08", NOW);
    assert.ok(date);
    const scheduled = apply(
      text,
      actions.plan(target(text, "Task"), "SCHEDULED", date).changes,
    );
    assert.strictEqual(
      scheduled,
      "* TODO Task\nSCHEDULED: <2027-01-08 Fri>\nBody\n",
    );
    const both = apply(
      scheduled!,
      actions.plan(
        target(scheduled!, "Task"),
        "DEADLINE",
        parseIsoDate("2027-01-10 17:30", NOW),
      ).changes,
    );
    assert.strictEqual(
      both,
      "* TODO Task\nDEADLINE: <2027-01-10 Sun 17:30> SCHEDULED: <2027-01-08 Fri>\nBody\n",
    );
    assert.strictEqual(
      apply(both!, actions.plan(target(both!, "Task"), "SCHEDULED", null).changes),
      "* TODO Task\nDEADLINE: <2027-01-10 Sun 17:30>\nBody\n",
    );
  });

  test("a new date keeps the repeater and warning of the old stamp", () => {
    const text = "* TODO Task\nDEADLINE: <2027-01-08 Fri +1w -2d>\n";
    const { headline } = target(text, "Task");
    const date = parseIsoDate("2027-02-01", NOW);
    assert.ok(date);
    assert.strictEqual(
      apply(
        text,
        actions.plan(
          target(text, "Task"),
          "DEADLINE",
          replanned(plannedStamp(headline, "DEADLINE"), date),
        ).changes,
      ),
      "* TODO Task\nDEADLINE: <2027-02-01 Mon +1w -2d>\n",
    );
  });

  test("the ISO date parser takes dates and times and nothing else", () => {
    assert.deepStrictEqual(parseIsoDate("2027-01-05", NOW)?.date, {
      year: 2027,
      month: 1,
      day: 5,
    });
    assert.deepStrictEqual(parseIsoDate(" 2027-01-05 14:30 ", NOW)?.time, {
      hour: 14,
      minute: 30,
    });
    ["", "tomorrow", "+2d", "2027-02-30", "2027-13-01", "2027-01-05 25:00"].forEach(
      (input) => assert.strictEqual(parseIsoDate(input, NOW), null, input),
    );
  });

  test("shifting a date moves the stamp at the item's position", () => {
    const text = "* TODO Task\nSCHEDULED: <2027-01-07 Thu 10:00 +1w>\n";
    const pos = text.indexOf("<");
    assert.strictEqual(
      apply(text, actions.shiftDate(target(text, "Task"), pos, 1, NOW)),
      "* TODO Task\nSCHEDULED: <2027-01-08 Fri 10:00 +1w>\n",
    );
    assert.strictEqual(
      apply(text, actions.shiftDate(target(text, "Task"), pos, -3, NOW)),
      "* TODO Task\nSCHEDULED: <2027-01-04 Mon 10:00 +1w>\n",
    );
  });

  test("a past date moved one day later lands on today", () => {
    const text = "* TODO Task\nSCHEDULED: <2026-12-20 Sun>\n";
    const pos = text.indexOf("<");
    assert.strictEqual(
      apply(text, actions.shiftDate(target(text, "Task"), pos, 1, NOW)),
      "* TODO Task\nSCHEDULED: <2027-01-05 Tue>\n",
    );
    assert.strictEqual(
      apply(text, actions.shiftDate(target(text, "Task"), pos, -1, NOW)),
      "* TODO Task\nSCHEDULED: <2026-12-19 Sat>\n",
    );
  });

  test("both ends of a range move, from the position after it", () => {
    const text = "* Trip\n<2027-01-06 Wed>--<2027-01-08 Fri>\n";
    const pos = text.lastIndexOf(">") + 1;
    assert.strictEqual(
      apply(text, actions.shiftDate(target(text, "Trip"), pos, 2, NOW)),
      "* Trip\n<2027-01-08 Fri>--<2027-01-10 Sun>\n",
    );
  });

  test("shifting needs a timestamp at the position", () => {
    const text = "* TODO Task\n";
    assert.strictEqual(actions.shiftDate(target(text, "Task"), 0, 1, NOW), null);
  });
});
