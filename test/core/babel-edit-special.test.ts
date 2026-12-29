import * as assert from "assert";
import {
  editContents,
  editableBlockAt,
  writeBack,
} from "../../src/core/babel/edit-special";
import { applyChanges, configOf, createContext } from "../../src/core/edit";
import { documentOf } from "./support/babel";
import { OracleCase, oracleCases, unmark } from "./support/oracle";

const blockAt = (entry: OracleCase) => {
  const { text, cursor } = unmark(entry.input);
  const ctx = createContext(text, { cursor, config: configOf(entry.config) });
  const block = editableBlockAt(ctx.src, ctx.tree, cursor);
  assert.ok(block, "no block to edit at the cursor");
  return { text, doc: documentOf(ctx), block };
};

suite("Editing a block in its own buffer agrees with Emacs", () =>
  oracleCases("babel-edit-special").forEach((entry) =>
    test(entry.name, () => {
      const { text, doc, block } = blockAt(entry);
      if (entry.command === "contents") {
        assert.strictEqual(editContents(doc, block), entry.value);
      } else {
        const change = writeBack(doc, block, String(entry.args?.[0]));
        assert.strictEqual(applyChanges(text, [change]), unmark(entry.output).text);
      }
    }),
  ));
