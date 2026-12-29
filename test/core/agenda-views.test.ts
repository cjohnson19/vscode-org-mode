import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { Span } from "../../src/core/agenda/calendar";
import {
  agendaList,
  tagsView,
  todoList,
} from "../../src/core/agenda/render";
import {
  AgendaFile,
  AgendaOptions,
  AgendaView,
  DEFAULT_AGENDA_OPTIONS,
} from "../../src/core/agenda/types";
import { createContext } from "../../src/core/edit";
import { LocalDateTime, dayNumber } from "../../src/core/timestamp";

// Compiled tests run from out/test/core; the fixtures stay in the source tree.
const fixtureDir = path.resolve(__dirname, "../../../test/fixtures/agenda");

type ViewRequest =
  | { type: "agenda"; span: Span; start?: string }
  | { type: "todo"; keywords?: string }
  | { type: "tags"; match: string; todoOnly?: boolean };

interface AgendaCase {
  name: string;
  files: string[];
  time: string;
  view: ViewRequest;
  options?: Partial<AgendaOptions>;
}

interface Origin {
  file?: string;
  pos?: number;
  headline?: number;
  day?: number;
}

interface Expected {
  text: string;
  lines: Origin[];
}

const readJson = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(fixtureDir, name), "utf8"));

const cases: AgendaCase[] = readJson("cases.json");
const expected: Record<string, Expected> = readJson("expected.json");

const agendaFile = (name: string): AgendaFile => {
  const text = fs.readFileSync(path.join(fixtureDir, name), "utf8");
  const { src, tree, settings } = createContext(text);
  return { id: name, name: path.basename(name, ".org"), src, tree, settings };
};

const timeOf = (time: string): LocalDateTime => {
  const [year, month, day, hour, minute] = time.split(/[- :]/).map(Number);
  return { year, month, day, hour, minute };
};

const dayOf = (date: string): number => {
  const [year, month, day] = date.split("-").map(Number);
  return dayNumber({ year, month, day });
};

const build = (entry: AgendaCase): AgendaView => {
  const files = entry.files.map(agendaFile);
  const options = { ...DEFAULT_AGENDA_OPTIONS, ...entry.options };
  const now = timeOf(entry.time);
  const { view } = entry;
  return view.type === "agenda"
    ? agendaList(
        files,
        {
          span: view.span,
          now,
          ...(view.start ? { start: dayOf(view.start) } : {}),
        },
        options,
      )
    : view.type === "todo"
      ? todoList(files, view.keywords ?? null, options)
      : tagsView(
          files,
          { match: view.match, todoOnly: view.todoOnly ?? false, now },
          options,
        );
};

/**
 * Emacs follows the header of a list view with a hint about its own keys
 * (`Press N r ...`), wrapped over as many lines as the keywords need. The
 * port has no such keys and leaves the hint out.
 */
const withoutKeyHints = (recorded: Expected): Expected => {
  const lines = recorded.text.split("\n").slice(0, -1);
  const kept = lines
    .map((text, index) => ({ text, origin: recorded.lines[index] }))
    .filter(
      ({ text, origin }) =>
        origin.file !== undefined ||
        !(text.startsWith("Press ") || /^ {21,}\(\d+\)/.test(text)),
    );
  return {
    text: kept.map(({ text }) => `${text}\n`).join(""),
    lines: kept.map(({ origin }) => origin),
  };
};

const originOf = (line: AgendaView["lines"][number]): Origin => ({
  ...(line.item
    ? {
        file: line.item.file,
        pos: line.item.pos,
        headline: line.item.entry.headline.begin,
      }
    : {}),
  ...(line.day === undefined ? {} : { day: line.day }),
});

suite("agenda views agree with Emacs", () =>
  cases.forEach((entry) =>
    test(entry.name, () => {
      const recorded = expected[entry.name];
      assert.ok(recorded, `${entry.name}: not recorded, run node scripts/org-agenda-oracle.js`);
      const wanted = withoutKeyHints(recorded);
      const view = build(entry);
      assert.strictEqual(
        view.lines.map((line) => `${line.text}\n`).join(""),
        wanted.text,
      );
      assert.deepStrictEqual(
        view.lines.map(originOf),
        wanted.lines.map(({ file, pos, headline, day }) => ({
          ...(file === undefined ? {} : { file, pos, headline }),
          ...(day === undefined ? {} : { day }),
        })),
      );
    }),
  ));
