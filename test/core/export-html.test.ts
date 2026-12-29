import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { configOf } from "../../src/core/config";
import { ExportError } from "../../src/core/export/data";
import { ExportSettings, exportAs } from "../../src/core/export/export";
import { htmlBackend } from "../../src/core/export/html";

// Compiled tests run from out/test/core; the fixtures stay in the source tree.
const fixtureDir = path.resolve(__dirname, "../../../test/fixtures/export-html");
const SUFFIX = ".cases.org";
const POINT = "‸";

interface Case {
  name: string;
  flags: string[];
  input: string;
}

interface Expected {
  html?: string;
  error?: string;
}

const parseCases = (text: string): Case[] =>
  text
    .split(/^=== /m)
    .slice(1)
    .map((block) => {
      const newline = block.indexOf("\n");
      const [name, ...flags] = block
        .slice(0, newline)
        .split("|")
        .map((part) => part.trim());
      return { name, flags, input: block.slice(newline + 1) };
    });

/** Emacs draws ids at random and the port counts them, so both are renumbered. */
const normalize = (html: string): string => {
  const seen = new Map<string, string>();
  return html.replace(/org[0-9a-f]{7}/g, (id) => {
    if (!seen.has(id)) seen.set(id, `org-id-${seen.size + 1}`);
    return seen.get(id) as string;
  });
};

const settingsOf = ({ flags, input }: Case): ExportSettings => ({
  bodyOnly: !flags.includes("full"),
  subtreeAt: flags.includes("subtree") ? input.indexOf(POINT) : null,
  config: configOf({ exportAuthor: "Test Author", exportEmail: "test@example.org" }),
  now: { year: 2026, month: 12, day: 28, hour: 10, minute: 0 },
});

const run = (entry: Case): Expected => {
  try {
    return {
      html: exportAs(entry.input.replace(POINT, ""), htmlBackend, settingsOf(entry)),
    };
  } catch (error) {
    if (error instanceof ExportError) return { error: error.message };
    throw error;
  }
};

const firstLine = (text: string): string => text.split("\n")[0];

const areas = fs
  .readdirSync(fixtureDir)
  .filter((name) => name.endsWith(SUFFIX))
  .map((name) => name.slice(0, -SUFFIX.length));

areas.forEach((area) =>
  suite(`HTML export agrees with ox-html: ${area}`, () => {
    const expected: Record<string, Expected> = JSON.parse(
      fs.readFileSync(path.join(fixtureDir, `${area}.expected.json`), "utf8"),
    );
    parseCases(fs.readFileSync(path.join(fixtureDir, area + SUFFIX), "utf8"))
      .filter(({ flags }) => !flags.some((flag) => flag.startsWith("visible")))
      .forEach((entry) =>
        test(entry.name, () => {
          const recorded = expected[entry.name];
          assert.ok(
            recorded,
            `${entry.name}: not recorded, run node scripts/org-export-oracle.js ${area}`,
          );
          const actual = run(entry);
          const same =
            recorded.error === undefined
              ? actual.html !== undefined &&
                normalize(actual.html) === normalize(recorded.html ?? "")
              : actual.error !== undefined &&
                firstLine(actual.error) === firstLine(recorded.error);
          if (entry.flags.includes("differs")) {
            assert.ok(!same, "now agrees with Emacs: drop `differs`");
          } else if (recorded.error === undefined) {
            assert.strictEqual(
              normalize(actual.html ?? `ERROR: ${actual.error}`),
              normalize(recorded.html ?? ""),
            );
          } else {
            assert.strictEqual(
              firstLine(actual.error ?? "no error"),
              firstLine(recorded.error),
            );
          }
        }),
      );
  }),
);
