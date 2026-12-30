import * as assert from "assert";
import {
  blockOffset,
  bodyRange,
  editContents,
  editSelection,
  editableBlockAt,
  writeBack,
} from "../../src/core/babel/edit-special";
import { applyChanges, configOf, createContext } from "../../src/core/edit";
import { documentOf } from "./support/babel";
import { OracleCase, mark, oracleCases, unmark } from "./support/oracle";

const blockIn = (text: string, offset: number, entry: OracleCase) => {
  const ctx = createContext(text, { cursor: offset, config: configOf(entry.config) });
  const block = editableBlockAt(ctx.src, ctx.tree, offset);
  assert.ok(block, "no block to edit at the cursor");
  return { doc: documentOf(ctx), block };
};

const CHECKS: Record<string, (entry: OracleCase) => void> = {
  contents: (entry) => {
    const { text, cursor } = unmark(entry.input);
    const { doc, block } = blockIn(text, cursor, entry);
    assert.strictEqual(editContents(doc, block), entry.value);
  },
  cursor: (entry) => {
    const { text, cursor, selection } = unmark(entry.input);
    const { doc, block } = blockIn(text, cursor, entry);
    const { anchor, active } = editSelection(doc, block, {
      anchor: selection.start === cursor ? selection.end : selection.start,
      active: cursor,
    });
    assert.deepStrictEqual(
      {
        text: editContents(doc, block),
        cursor: active,
        selection: { start: Math.min(anchor, active), end: Math.max(anchor, active) },
      },
      unmark(String(entry.value)),
    );
  },
  writeBack: (entry) => {
    const { text, cursor } = unmark(entry.input);
    const { doc, block } = blockIn(text, cursor, entry);
    const edited = unmark(String(entry.args?.[0]));
    const written = applyChanges(text, [writeBack(doc, block, edited.text)]);
    const after = blockIn(written, block.postAffiliated, entry);
    assert.strictEqual(
      mark(written, blockOffset(after.doc, after.block, edited.text, edited.cursor)),
      entry.output,
    );
  },
  abort: (entry) => {
    const { text, cursor } = unmark(entry.input);
    const { doc, block } = blockIn(text, cursor, entry);
    assert.strictEqual(mark(text, bodyRange(doc.src, block).start), entry.output);
  },
};

suite("Editing a block in its own buffer agrees with Emacs", () =>
  oracleCases("babel-edit-special").forEach((entry) =>
    test(entry.name, () => CHECKS[entry.command](entry)),
  ));
