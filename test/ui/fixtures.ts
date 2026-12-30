import * as path from "path";
import { CursorFlag, cursorFlags } from "../../src/core/context";
import { createContext } from "../../src/core/edit";
import { unmark } from "../core/support/oracle";
import { settingDefaults } from "./manifest";
import { KeyContext } from "./when";
import { EditorState, Workbench, inTurn } from "./workbench";

type Step = { command: string; args?: unknown[] } | { answer: string };

/** A place to press keys in: a file with the cursor somewhere, and maybe a state on top. */
export interface Fixture {
  name: string;
  /** The file it is opened as. Its extension gives the language. */
  file: string;
  /** The text, with ‸ the cursor and ⁁ the other end of a selection. */
  text: string;
  settings?: Record<string, unknown>;
  /** What gets the editor into a state that the cursor alone does not give. */
  steps?: Step[];
  /** The buffer the steps end in, when that is not the file. */
  lands?: { language: string; flags: CursorFlag[] };
  /** The context keys the steps turn on. */
  state?: string[];
}

const HEADING = "* TODO Hea‸ding\nBody\n";
const ITEM = "- one\n- tw‸o\n";
const SRC_BLOCK = "#+begin_src nolang\nco‸de\n#+end_src\n";

/**
 * Between them these make every keybinding's when clause both true and
 * false. The first one a key's bindings tell apart from those before it is
 * where the key gets pressed, so the plainest come first.
 */
export const FIXTURES: Fixture[] = [
  { name: "a paragraph", file: "paragraph.org", text: "* Heading\nSome te‸xt here.\n" },
  { name: "a file that is not Org", file: "notes.txt", text: "Some te‸xt here.\n" },
  { name: "a heading", file: "heading.org", text: HEADING },
  { name: "a heading with a selection", file: "selection.org", text: "* TODO ⁁Hea‸ding\nBody\n" },
  { name: "a list item", file: "item.org", text: ITEM },
  { name: "a list item's bullet", file: "bullet.org", text: "- one\n‸- two\n" },
  { name: "a table", file: "table.org", text: "| a | b |\n| 1‸ | 2 |\n" },
  { name: "a timestamp", file: "timestamp.org", text: "Due <2026-12-2‸9 Tue> at the latest.\n" },
  {
    name: "a clock line",
    file: "clock.org",
    text: "* Heading\nCLOCK: [2026-12-29 Tue 10:0‸0]--[2026-12-29 Tue 11:00] =>  1:00\n",
  },
  { name: "the body of a source block", file: "block.org", text: SRC_BLOCK },
  {
    name: "a list item with shift selection off",
    file: "item-shift.org",
    text: ITEM,
    settings: { "org.supportShiftSelect": false },
  },
  {
    name: "a heading with shift selection everywhere",
    file: "heading-shift.org",
    text: HEADING,
    settings: { "org.supportShiftSelect": "always" },
  },
  {
    name: "a sparse tree",
    file: "sparse.org",
    text: "* TODO O‸ne\n* Two\n",
    steps: [{ command: "org.showTodoTree" }],
    state: ["org.sparseTreeActive"],
  },
  {
    name: "a note being written",
    file: "note.org",
    text: HEADING,
    steps: [{ command: "org.addNote" }],
    lands: { language: "org", flags: [] },
    state: ["org.noteActive"],
  },
  {
    name: "a capture being written",
    file: "capture.org",
    text: HEADING,
    steps: [{ command: "org.capture", args: ["t"] }],
    lands: { language: "org", flags: ["heading", "foldable"] },
    state: ["org.captureActive"],
  },
  {
    name: "a source block being edited",
    file: "edit.org",
    text: SRC_BLOCK,
    steps: [{ command: "org.editSpecial" }],
    lands: { language: "plaintext", flags: [] },
    state: ["org.editingSrcBlock"],
  },
  {
    name: "the agenda",
    file: "agenda.org",
    text: "* TODO Ta‸sk\n",
    steps: [{ command: "org.agenda" }, { answer: "t" }],
    lands: { language: "org-agenda", flags: [] },
  },
];

const LANGUAGES: Record<string, string> = { ".org": "org", ".txt": "plaintext" };

type Buffer = Pick<EditorState, "language" | "text" | "cursor" | "anchor">;

const contextAt = (fixture: Fixture, { language, text, cursor, anchor }: Buffer): KeyContext => ({
  language,
  flags:
    language === "org"
      ? cursorFlags(
          createContext(text, {
            cursor,
            selection: { start: Math.min(cursor, anchor), end: Math.max(cursor, anchor) },
          }),
        )
      : [],
  selection: anchor !== cursor,
  settings: { ...settingDefaults, ...fixture.settings },
  state: fixture.state ?? [],
});

/** What a fixture says the keys will find. */
export const contextOf = (fixture: Fixture): KeyContext => {
  const { text, cursor, selection } = unmark(fixture.text);
  const written = contextAt(fixture, {
    language: LANGUAGES[path.extname(fixture.file)],
    text,
    cursor,
    anchor: selection.start === cursor ? selection.end : selection.start,
  });
  return fixture.lands ? { ...written, ...fixture.lands, selection: false } : written;
};

/** The same, read off the editor, to hold a fixture to what it says. */
export const contextIn = (fixture: Fixture, state: EditorState): KeyContext =>
  contextAt(fixture, state);

/** Puts the fixture in front of the keys. */
export async function enter(workbench: Workbench, fixture: Fixture): Promise<EditorState> {
  const opened = await workbench.open(fixture.text, fixture.file);
  await inTurn(fixture.steps ?? [], (step) =>
    "answer" in step
      ? workbench.answer(step.answer)
      : workbench.command(step.command, ...(step.args ?? [])),
  );
  const { lands } = fixture;
  return workbench.until(
    ({ file, language }) =>
      lands === undefined || (file !== opened.file && language === lands.language),
  );
}
