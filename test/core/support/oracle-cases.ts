import * as assert from "assert";
import { OracleCase, TestCommand, run, unmark } from "./oracle";

/**
 * `checkAgainstEmacs` for a chosen subset of an area's cases, for areas whose
 * other cases need more than one buffer compared.
 */
export const checkCases = (
  cases: OracleCase[],
  commands: Record<string, TestCommand>,
): void =>
  cases.forEach((entry) =>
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
