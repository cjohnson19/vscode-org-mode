import * as assert from "assert";
import { CommandContext, createContext } from "../../src/core/edit";
import {
  deleteEntryProperty,
  deletePropertyGlobally,
  entryProperties,
  entryProperty,
  entryPropertyKeys,
  inPropertyDrawer,
  propertyKeys,
  propertyValues,
  setEntryProperty,
} from "../../src/core/properties";
import { ownerAtCursor } from "../../src/core/selection";
import { checkAgainstEmacs, oracleCases, unmark } from "./support/oracle";

suite("property commands agree with Emacs", () =>
  checkAgainstEmacs("properties", {
    setEntryProperty,
    deleteEntryProperty,
    deletePropertyGlobally,
  }));

const at = (marked: string): CommandContext => {
  const { text, cursor } = unmark(marked);
  return createContext(text, { cursor });
};

suite("entryProperty agrees with org-entry-get", () =>
  oracleCases("property-values").forEach((entry) =>
    test(entry.name, () => {
      const ctx = at(entry.input);
      const [key, inherit] = entry.args as [string, boolean];
      const expected = entry.value === "<nil>" ? null : entry.value;
      assert.strictEqual(
        entryProperty(ctx, ownerAtCursor(ctx), key, { inherit }),
        expected,
      );
    }),
  ));

suite("properties", () => {
  const doc =
    "#+PROPERTY: Fruit_ALL apple \"blood orange\" pear\n" +
    "* A\n:PROPERTIES:\n:Color: red\n:Fruit: pear\n:Tags+: x\n:END:\n" +
    "** B\n:PROPERTIES:\n:Color: blue\n:Shape_ALL: round square\n:END:\n‸text\n";

  test("lists an entry's properties with KEY+ folded in", () => {
    const ctx = at("* A‸\n:PROPERTIES:\n:K: 1\n:K+: 2\n:L:\n:END:\n");
    assert.deepStrictEqual(entryProperties(ctx, ownerAtCursor(ctx)), [
      { key: "K", value: "1 2" },
      { key: "L", value: "" },
    ]);
    assert.deepStrictEqual(entryPropertyKeys(ctx), ["K", "K+", "L"]);
  });

  test("offers the file's keys beside Org's defaults", () => {
    const keys = propertyKeys(at(doc));
    ["Color", "Fruit", "Fruit_ALL", "Shape", "Shape_ALL", "Tags", "CATEGORY", "Effort"].forEach(
      (key) => assert.ok(keys.includes(key), key),
    );
    assert.ok(!keys.includes("Tags+"));
    assert.deepStrictEqual(
      keys,
      [...keys].sort((a, b) => (a.toUpperCase() < b.toUpperCase() ? -1 : 1)),
    );
  });

  test("offers allowed values, inherited and from #+PROPERTY", () => {
    assert.deepStrictEqual(propertyValues(at(doc), "Fruit"), [
      "apple",
      "blood orange",
      "pear",
    ]);
    assert.deepStrictEqual(propertyValues(at(doc), "Shape"), ["round", "square"]);
  });

  test("offers the values in use when none are prescribed", () => {
    assert.deepStrictEqual(propertyValues(at(doc), "Color"), ["red", "blue"]);
    assert.deepStrictEqual(propertyValues(at(doc), "Unused"), []);
  });

  test("knows when the cursor is in a property drawer", () => {
    assert.ok(inPropertyDrawer(at("* A\n:PROPERTIES:\n:K: ‸1\n:END:\ntext\n")));
    assert.ok(!inPropertyDrawer(at("* A\n:PROPERTIES:\n:K: 1\n:END:\nte‸xt\n")));
    assert.ok(!inPropertyDrawer(at("* A‸\n")));
  });

  test("refuses special properties", () => {
    const result = setEntryProperty(at("* A‸\n"), "TODO", "DONE");
    assert.deepStrictEqual(result.changes, []);
    assert.ok(result.message);
  });
});
