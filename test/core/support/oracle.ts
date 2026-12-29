import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import {
  CommandContext,
  EditResult,
  applyChanges,
  configOf,
  createContext,
  shiftOffset,
} from "../../../src/core/edit";
import { LocalDateTime } from "../../../src/core/timestamp";

export const POINT = "‸";
export const MARK = "⁁";

/** A case from test/fixtures/commands with what Emacs made of it. */
export interface OracleCase {
  name: string;
  input: string;
  /** What Emacs ran. */
  form: string;
  /** The port's command for the same thing, looked up in the test's table. */
  command: string;
  args?: unknown[];
  /** `org.*` settings for the port, matching the case's `vars` for Emacs. */
  config?: Record<string, unknown>;
  time?: string;
  /** False when only the text is expected to agree, not where the cursor ends up. */
  cursor?: boolean;
  /** True for a case Emacs is known to handle differently, kept as a record. */
  differs?: boolean;
  output: string;
  error?: string;
  message?: string;
  value?: string;
}

export type TestCommand = (
  ctx: CommandContext,
  ...args: never[]
) => EditResult | undefined;

// Compiled tests run from out/test/core/support; the fixtures stay in the source tree.
const fixtureDir = path.resolve(__dirname, "../../../../test/fixtures/commands");

const readJson = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(fixtureDir, name), "utf8"));

export const oracleCases = (area: string): OracleCase[] => {
  const expected = readJson(`${area}.expected.json`);
  return readJson(`${area}.cases.json`).map((entry: OracleCase) => {
    assert.ok(
      expected[entry.name],
      `${entry.name}: not recorded, run node scripts/org-command-oracle.js ${area}`,
    );
    return { ...entry, ...expected[entry.name] };
  });
};

export interface Marked {
  text: string;
  cursor: number;
  selection: { start: number; end: number };
}

/** Splits text with a ‸ (and maybe a ⁁) into the text and the positions marked. */
export const unmark = (marked: string): Marked => {
  const withoutMark = marked.replace(MARK, "");
  const point = withoutMark.indexOf(POINT);
  const cursor = point === -1 ? 0 : point;
  const text = withoutMark.replace(POINT, "");
  const rawMark = marked.indexOf(MARK);
  if (rawMark === -1) return { text, cursor, selection: { start: cursor, end: cursor } };
  const mark = marked.indexOf(POINT) !== -1 && marked.indexOf(POINT) < rawMark ? rawMark - 1 : rawMark;
  return {
    text,
    cursor,
    selection: { start: Math.min(mark, cursor), end: Math.max(mark, cursor) },
  };
};

export const mark = (text: string, cursor: number): string =>
  text.slice(0, cursor) + POINT + text.slice(cursor);

const timeOf = (time: string): LocalDateTime => {
  const [year, month, day, hour, minute] = time.split(/[- :]/).map(Number);
  return { year, month, day, hour, minute };
};

export interface RunOptions {
  config?: Record<string, unknown>;
  time?: string;
  args?: unknown[];
}

export interface RunResult {
  /** The text afterwards with the cursor marked. */
  output: string;
  text: string;
  result: EditResult | undefined;
}

/** Runs a core command on marked text the way the editor adapter applies it. */
export const run = (
  command: TestCommand,
  input: string,
  options: RunOptions = {},
): RunResult => {
  const { text, cursor, selection } = unmark(input);
  const ctx = createContext(text, {
    cursor,
    selection,
    config: configOf(options.config),
    now: options.time ? timeOf(options.time) : undefined,
  });
  const result = (command as (ctx: CommandContext, ...args: unknown[]) => EditResult | undefined)(
    ctx,
    ...(options.args ?? []),
  );
  const after = result ? applyChanges(text, result.changes) : text;
  const at = result ? (result.cursor ?? shiftOffset(result.changes, cursor)) : cursor;
  return { output: mark(after, at), text: after, result };
};

/**
 * One test per recorded case of `area`: the port's command must leave the
 * text, and unless the case opts out the cursor, where Emacs left them.
 */
export const checkAgainstEmacs = (
  area: string,
  commands: Record<string, TestCommand>,
): void =>
  oracleCases(area).forEach((entry) =>
    test(entry.name, () => {
      const command = commands[entry.command];
      assert.ok(command, `no command named ${entry.command}`);
      const { output, text } = run(command, entry.input, entry);
      if (entry.differs) {
        assert.notStrictEqual(output, entry.output, "now agrees with Emacs: drop `differs`");
      } else if (entry.cursor === false) {
        assert.strictEqual(text, unmark(entry.output).text);
      } else {
        assert.strictEqual(output, entry.output);
      }
    }),
  );
