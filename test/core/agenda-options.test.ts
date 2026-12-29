import * as assert from "assert";
import {
  itemKey,
  lineOfItem,
  nextItemLine,
} from "../../src/core/agenda/locate";
import {
  agendaOptions,
  customCommands,
  defaultSpan,
  spanOf,
} from "../../src/core/agenda/options";
import { agendaList, todoList } from "../../src/core/agenda/render";
import {
  AgendaFile,
  DEFAULT_AGENDA_OPTIONS,
} from "../../src/core/agenda/types";
import { configOf, createContext } from "../../src/core/edit";

const NOW = { year: 2027, month: 1, day: 5, hour: 9, minute: 5 };

const file = (name: string, text: string): AgendaFile => {
  const { src, tree, settings } = createContext(text);
  return { id: `${name}.org`, name, src, tree, settings };
};

suite("agenda settings", () => {
  test("options fall back to Org's defaults", () => {
    assert.deepStrictEqual(agendaOptions(configOf()), DEFAULT_AGENDA_OPTIONS);
    assert.deepStrictEqual(
      agendaOptions(
        configOf({ agendaTagsColumn: -100, agendaStartOnWeekday: null }),
      ),
      { ...DEFAULT_AGENDA_OPTIONS, tagsColumn: -100, startOnWeekday: null },
    );
  });

  test("a span is a name or a number of days", () => {
    assert.strictEqual(defaultSpan(configOf()), "week");
    assert.strictEqual(defaultSpan(configOf({ agendaSpan: "day" })), "day");
    assert.strictEqual(defaultSpan(configOf({ agendaSpan: 10 })), 10);
    assert.strictEqual(spanOf("decade"), "week");
    assert.strictEqual(spanOf(0, "month"), "month");
  });

  test("custom commands need a key and a known type", () => {
    assert.deepStrictEqual(
      customCommands(
        configOf({
          agendaCustomCommands: [
            { key: "w", description: "Work", type: "tags-todo", match: "+work" },
            { key: "n", type: "todo", match: "NEXT" },
            { key: "d", type: "agenda", span: "day" },
            { key: "x", type: "search", match: "nope" },
            { type: "tags", match: "nokey" },
            "junk",
          ],
        }),
      ),
      [
        { key: "w", description: "Work", type: "tags-todo", match: "+work", span: null },
        { key: "n", description: "NEXT", type: "todo", match: "NEXT", span: null },
        { key: "d", description: "agenda", type: "agenda", match: "", span: "day" },
      ],
    );
  });
});

suite("agenda cursor", () => {
  const before = file(
    "work",
    "* TODO One\n* TODO Two\nDEADLINE: <2027-01-07 Thu> SCHEDULED: <2027-01-05 Tue>\n* TODO Three\n",
  );
  const after = file(
    "work",
    "* TODO One\n* TODO [#A] Two\nDEADLINE: <2027-01-07 Thu> SCHEDULED: <2027-01-06 Wed>\n* TODO Three\n",
  );

  test("an item is found again after its entry moved in a list", () => {
    const old = todoList([before]);
    const key = itemKey(old, 2);
    assert.ok(key);
    assert.strictEqual(old.lines[2].text, "  work:       TODO Two");
    const rebuilt = todoList([after]);
    assert.strictEqual(lineOfItem(rebuilt, key), 1);
    assert.strictEqual(rebuilt.lines[1].text, "  work:       TODO [#A] Two");
  });

  test("an item moved to another day is followed by its kind of line", () => {
    const request = { span: 3, now: NOW };
    const old = agendaList([before], request);
    const scheduled = old.lines.findIndex((line) =>
      line.text.includes("Scheduled:"),
    );
    const key = itemKey(old, scheduled);
    assert.ok(key);
    const rebuilt = agendaList([after], request);
    const found = rebuilt.lines[lineOfItem(rebuilt, key)];
    assert.strictEqual(found.text, "  work:       Scheduled:  TODO [#A] Two");
    assert.strictEqual(found.day, (old.lines[scheduled].day ?? 0) + 1);
  });

  test("a line without an item has no key, and a lost item leaves the line", () => {
    const old = todoList([before]);
    assert.strictEqual(itemKey(old, 0), null);
    const key = itemKey(old, 3);
    assert.ok(key);
    assert.strictEqual(lineOfItem(todoList([file("work", "* TODO One\n")]), key), 1);
  });

  test("item motion skips lines without items", () => {
    const view = agendaList([before], { span: "day", now: NOW });
    const items = view.lines.flatMap((line, index) => (line.item ? [index] : []));
    assert.strictEqual(nextItemLine(view, 0, 1), items[0]);
    assert.strictEqual(nextItemLine(view, items[0], 1), items[1]);
    assert.strictEqual(nextItemLine(view, items[1], -1), items[0]);
    assert.strictEqual(nextItemLine(view, items[0], -1), -1);
    assert.strictEqual(nextItemLine(view, items[items.length - 1], 1), -1);
  });
});
