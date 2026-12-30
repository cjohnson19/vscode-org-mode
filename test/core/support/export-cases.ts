import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { configOf } from "../../../src/core/config";
import { Backend, ExportError } from "../../../src/core/export/data";
import { ExportSettings, exportAs } from "../../../src/core/export/export";
import { Options, readLisp } from "../../../src/core/export/options";

// Compiled tests run from out/test/core/support; the fixtures stay in the source tree.
const fixtureRoot = path.resolve(__dirname, "../../../../test/fixtures");
const SUFFIX = ".cases.org";
const POINT = "‸";

interface Case {
  name: string;
  flags: string[];
  input: string;
}

/** The recorded output of a case by variant, or the error Org aborted with. */
type Expected = Record<string, string | undefined>;

/** One way a back-end is recorded: itself, or one of its charsets. */
export interface Variant {
  name: string;
  /** The options the recorder passes to Org as EXT-PLIST. */
  options?: Options;
}

export interface ExportSuite {
  /** The back-end's name in `scripts/org-export-oracle.js` and its fixture directory. */
  name: string;
  title: string;
  backend: Backend;
  variants: Variant[];
  /** The back-ends whose documents this one exports too. */
  borrows?: string[];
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
const normalize = (output: string): string => {
  const seen = new Map<string, string>();
  return output.replace(/org[0-9a-f]{7}/g, (id) => {
    if (!seen.has(id)) seen.set(id, `org-id-${seen.size + 1}`);
    return seen.get(id) as string;
  });
};

const camelCase = (name: string): string =>
  name.replace(/-(.)/g, (_match, letter: string) => letter.toUpperCase());

/** `org-md-headline-style=setext` as the option `mdHeadlineStyle`. */
const variables = (flags: string[]): Options =>
  flags.reduce<Options>((acc, flag) => {
    const match = /^org-([^=:]+)=(.*)$/.exec(flag);
    return match ? { ...acc, [camelCase(match[1])]: readLisp(match[2]) } : acc;
  }, {});

const settingsOf = ({ flags, input }: Case, variant: Variant): ExportSettings => ({
  bodyOnly: !flags.includes("full"),
  subtreeAt: flags.includes("subtree") ? input.indexOf(POINT) : null,
  config: configOf({ exportAuthor: "Test Author", exportEmail: "test@example.org" }),
  options: { ...variables(flags), ...variant.options },
  now: { year: 2026, month: 12, day: 28, hour: 10, minute: 0 },
  home: "/home/test",
  readSetupFile: () => null,
});

interface Outcome {
  output?: string;
  error?: string;
}

const run = (entry: Case, backend: Backend, variant: Variant): Outcome => {
  try {
    return {
      output: exportAs(entry.input.replace(POINT, ""), backend, settingsOf(entry, variant)),
    };
  } catch (error) {
    if (error instanceof ExportError) return { error: error.message };
    throw error;
  }
};

const firstLine = (text: string): string => text.split("\n")[0];

const areasIn = (directory: string): string[] =>
  fs
    .readdirSync(directory)
    .filter((name) => name.endsWith(SUFFIX))
    .map((name) => name.slice(0, -SUFFIX.length));

const fixtureDir = (backend: string): string => path.join(fixtureRoot, `export-${backend}`);

const checkCase = (
  entry: Case,
  recorded: Expected,
  suiteOf: ExportSuite,
  variant: Variant,
  owned: boolean,
): void => {
  const actual = run(entry, suiteOf.backend, variant);
  const expected = recorded[variant.name];
  const same =
    recorded.error === undefined
      ? actual.output !== undefined && normalize(actual.output) === normalize(expected ?? "")
      : actual.error !== undefined && firstLine(actual.error) === firstLine(recorded.error);
  const differs =
    (owned && entry.flags.includes("differs")) ||
    entry.flags.includes(`${suiteOf.name}:differs`) ||
    entry.flags.includes(`${variant.name}:differs`);
  if (differs) {
    assert.ok(!same, "now agrees with Emacs: drop `differs`");
  } else if (recorded.error === undefined) {
    assert.strictEqual(
      normalize(actual.output ?? `ERROR: ${actual.error}`),
      normalize(expected ?? ""),
    );
  } else {
    assert.strictEqual(firstLine(actual.error ?? "no error"), firstLine(recorded.error));
  }
};

/**
 * Replays the cases of a back-end, and those it borrows, against what
 * `scripts/org-export-oracle.js` recorded from Emacs for them.
 */
export const checkExportAgainstEmacs = (suiteOf: ExportSuite): void => {
  const own = areasIn(fixtureDir(suiteOf.name)).map((area) => ({
    area,
    cases: path.join(fixtureDir(suiteOf.name), area + SUFFIX),
    owned: true,
  }));
  const borrowed = (suiteOf.borrows ?? []).flatMap((other) =>
    areasIn(fixtureDir(other)).map((area) => ({
      area: `${other}/${area}`,
      cases: path.join(fixtureDir(other), area + SUFFIX),
      owned: false,
    })),
  );
  [...own, ...borrowed].forEach(({ area, cases, owned }) =>
    suite(`${suiteOf.title}: ${area}`, () => {
      const expected: Record<string, Expected> = JSON.parse(
        fs.readFileSync(path.join(fixtureDir(suiteOf.name), `${area}.expected.json`), "utf8"),
      );
      parseCases(fs.readFileSync(cases, "utf8"))
        .filter(({ flags }) => !flags.some((flag) => flag.startsWith("visible")))
        .forEach((entry) =>
          suiteOf.variants.forEach((variant) =>
            test(
              suiteOf.variants.length > 1 ? `${entry.name} (${variant.name})` : entry.name,
              () => {
                const recorded = expected[entry.name];
                assert.ok(
                  recorded,
                  `${entry.name}: not recorded, run node scripts/org-export-oracle.js ${suiteOf.name} ${area}`,
                );
                checkCase(entry, recorded, suiteOf, variant, owned);
              },
            ),
          ),
        );
    }),
  );
};
