import * as assert from "assert";
import { TestCommand, oracleCases, run } from "./oracle";

const crlf = (text: string): string => text.replace(/\n/g, "\r\n");

/**
 * The cases of `area` once more with CRLF line ends: a command must treat
 * them the same. Text without a line break is left out, since nothing in it
 * says how its lines end; the editor settles that when it applies the edit.
 */
export const checkWithCrlf = (
  area: string,
  commands: Record<string, TestCommand>,
): void =>
  oracleCases(area)
    .filter((entry) => !entry.differs && entry.input.includes("\n"))
    .forEach((entry) =>
      test(entry.name, () =>
        assert.strictEqual(
          run(commands[entry.command], crlf(entry.input), entry).output,
          crlf(entry.output),
        ),
      ),
    );
