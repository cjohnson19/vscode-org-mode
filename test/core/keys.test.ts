import * as assert from "assert";
import { firstOf } from "../../src/core/edit";
import * as keys from "../../src/core/keys";
import {
  nextTableField,
  previousTableField,
  returnInTable,
} from "../../src/core/table-commands";
import { ctrlCMinus } from "../../src/core/toggle";
import { TestCommand, checkAgainstEmacs, oracleCases, run } from "./support/oracle";

const COMMANDS: Record<string, TestCommand> = {
  metaReturn: keys.metaReturn,
  shiftMetaReturn: keys.shiftMetaReturn,
  metaLeft: keys.metaLeft,
  metaRight: keys.metaRight,
  metaUp: keys.metaUp,
  metaDown: keys.metaDown,
  shiftMetaLeft: keys.shiftMetaLeft,
  shiftMetaRight: keys.shiftMetaRight,
  shiftMetaUp: keys.shiftMetaUp,
  shiftMetaDown: keys.shiftMetaDown,
  shiftUp: keys.shiftUp,
  shiftDown: keys.shiftDown,
  shiftLeft: keys.shiftLeft,
  shiftRight: keys.shiftRight,
  ctrlCMinus,
  ctrlCCtrlC: firstOf(keys.ctrlCCtrlCInText, keys.ctrlCCtrlCAtItem),
  tabInTable: nextTableField,
  shiftTabInTable: previousTableField,
  returnKey: returnInTable,
};

suite("context-sensitive keys agree with Emacs", () => {
  checkAgainstEmacs("keys", COMMANDS);

  test("where Emacs signals an error the port says so too", () => {
    const silent = oracleCases("keys")
      .filter((entry) => entry.error && !entry.error.includes("can do nothing useful here"))
      .filter((entry) => !run(COMMANDS[entry.command], entry.input, entry).result?.message)
      .map((entry) => entry.name);
    assert.deepStrictEqual(silent, []);
  });
});

suite("context-sensitive keys leave the key alone where Org has no meaning for it", () => {
  const untouched: [string, TestCommand, string, Record<string, unknown>?][] = [
    ["M-LEFT in a paragraph", keys.metaLeft, "some te‸xt\n"],
    ["M-RIGHT in a paragraph", keys.metaRight, "some te‸xt\n"],
    ["M-UP in a paragraph", keys.metaUp, "a\nb‸\n"],
    ["M-DOWN in a paragraph", keys.metaDown, "a‸\nb\n"],
    ["M-S-LEFT in a paragraph", keys.shiftMetaLeft, "some te‸xt\n"],
    ["M-S-RIGHT in a paragraph", keys.shiftMetaRight, "some te‸xt\n"],
    ["M-S-UP on a heading", keys.shiftMetaUp, "* A\n* B‸\n"],
    ["M-S-DOWN on an item", keys.shiftMetaDown, "- a‸\n"],
    ["S-UP in a paragraph", keys.shiftUp, "a\nb‸\n"],
    ["S-DOWN on an item", keys.shiftDown, "- a‸\n- b\n"],
    ["S-UP on an item", keys.shiftUp, "- a\n- b‸\n", { supportShiftSelect: true }],
    ["S-UP on a heading", keys.shiftUp, "* [#B] A‸\n", { supportShiftSelect: "always" }],
    ["S-RIGHT on a heading", keys.shiftRight, "* TODO A‸\n", { supportShiftSelect: "always" }],
    ["S-RIGHT in an item's text", keys.shiftRight, "- a‸\n", { supportShiftSelect: true }],
    ["S-RIGHT on a bullet", keys.shiftRight, "‸- a\n", { supportShiftSelect: "always" }],
    ["S-LEFT in a paragraph", keys.shiftLeft, "some te‸xt\n"],
    ["C-c C-c in a paragraph", keys.ctrlCCtrlCInText, "some te‸xt\n"],
    ["C-c C-c on a heading", keys.ctrlCCtrlCAtItem, "* A‸\n"],
  ];
  untouched.forEach(([name, command, input, config]) =>
    test(name, () => assert.strictEqual(run(command, input, { config }).result, undefined)),
  );

  test("M-RET in a table changes nothing", () => {
    const { output, result } = run(keys.metaReturn, "| a‸ | b |\n");
    assert.strictEqual(output, "| a‸ | b |\n");
    assert.ok(result?.message);
  });
});
