import * as assert from "assert";
import {
  PromptAnswer,
  TemplatePrompt,
  expandTemplate,
  fillPrompts,
  formatTime,
  parseIsoDate,
  takeCursor,
  templatePrompts,
} from "../../src/core/capture-template";
import { OracleCase, oracleCases } from "./support/oracle";

type TemplateCase = OracleCase & {
  template: string;
  initial: string | null;
  annotation: string | null;
  /** What the stubbed readers return, in the order they are called. */
  answers: string[];
  tags: string[];
  date: string;
  props: Record<string, string> | null;
};

const NOW = { year: 2027, month: 1, day: 5, hour: 9, minute: 5 };

const dateAnswer = (text: string): PromptAnswer => {
  const [year, month, day, hour, minute] = text.split(/[- :]/).map(Number);
  return { date: { year, month, day }, time: { hour, minute } };
};

/** Answers for each prompt, drawn from what the case's stubs return in Emacs. */
const answersFor = (prompts: TemplatePrompt[], entry: TemplateCase): PromptAnswer[] => {
  const strings = [...entry.answers];
  return prompts.map((prompt) =>
    prompt.kind === "tags"
      ? entry.tags
      : prompt.kind === "date"
        ? dateAnswer(entry.date)
        : (strings.shift() ?? ""),
  );
};

const fill = (entry: TemplateCase): string => {
  const expanded = expandTemplate(entry.template, {
    now: NOW,
    initial: entry.initial ?? undefined,
    annotation: entry.annotation ?? undefined,
    clipboard: "clip",
    killRing: "killed",
    file: "/tmp/oracle/notes.org",
    userName: "Test User",
    linkProperties: entry.props ?? undefined,
  });
  return fillPrompts(expanded, answersFor(templatePrompts(expanded), entry));
};

suite("capture templates expand as in Emacs", () =>
  (oracleCases("capture-template") as TemplateCase[]).forEach((entry) =>
    test(entry.name, () => {
      if (entry.differs) {
        assert.notStrictEqual(fill(entry), entry.value);
      } else {
        assert.strictEqual(fill(entry), entry.value ?? "");
      }
    }),
  ));

suite("capture template helpers", () => {
  test("prompts are listed in order with their parts", () => {
    assert.deepStrictEqual(
      templatePrompts("%^{Title} \\%^{not} %^{Kind|a|a|b} %^g %^{Due}T %^{Effort}p"),
      [
        { kind: "string", key: "", prompt: "Title", defaultValue: null, completions: [] },
        { kind: "string", key: "", prompt: "Kind", defaultValue: "a", completions: ["a", "b"] },
        { kind: "tags", key: "g", prompt: null, defaultValue: null, completions: [] },
        { kind: "date", key: "T", prompt: "Due", defaultValue: null, completions: [] },
        { kind: "property", key: "p", prompt: "Effort", defaultValue: null, completions: [] },
      ],
    );
  });

  test("an empty answer takes the default", () => {
    assert.strictEqual(fillPrompts("%^{Kind|note}", [""]), "note\n");
  });

  test("a time the user gave is written even for %^t", () => {
    const answer = { date: { year: 2027, month: 2, day: 3 }, time: { hour: 8, minute: 0 }, timeGiven: true };
    assert.strictEqual(fillPrompts("%^t", [answer]), "<2027-02-03 Wed 08:00>\n");
  });

  test("a property prompt sets the property on the entry", () => {
    assert.strictEqual(
      fillPrompts("* Task %^{Effort}p\nbody", ["1:00"]),
      "* Task \n:PROPERTIES:\n:Effort:   1:00\n:END:\nbody\n",
    );
  });

  test("the default date parser reads ISO dates", () => {
    assert.deepStrictEqual(parseIsoDate("2027-02-03", NOW), {
      date: { year: 2027, month: 2, day: 3 },
      time: { hour: 9, minute: 5 },
      timeGiven: false,
    });
    assert.deepStrictEqual(parseIsoDate(" 2027-2-3 8:30 ", NOW), {
      date: { year: 2027, month: 2, day: 3 },
      time: { hour: 8, minute: 30 },
      timeGiven: true,
    });
    assert.strictEqual(fillPrompts("%^u", [parseIsoDate("", NOW) ?? ""]), "[2027-01-05 Tue]\n");
    assert.strictEqual(parseIsoDate("tomorrow", NOW), null);
    assert.strictEqual(parseIsoDate("2027-13-01", NOW), null);
  });

  test("the cursor mark is taken out", () => {
    assert.deepStrictEqual(takeCursor("* TODO %?\n%?"), { text: "* TODO \n%?", cursor: 7 });
    assert.deepStrictEqual(takeCursor("plain"), { text: "plain", cursor: null });
  });

  test("time formats pad as format-time-string does", () => {
    const time = { year: 2027, month: 3, day: 7, hour: 15, minute: 4 };
    assert.strictEqual(formatTime("%F %R %-d %_m %^a %I%p %u %%", time), "2027-03-07 15:04 7  3 SUN 03PM 7 %");
  });
});
