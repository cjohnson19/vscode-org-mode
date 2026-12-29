import * as assert from "assert";
import { createContext } from "../../src/core/edit";
import { toggleCheckbox, toggleCheckboxAtItem } from "../../src/core/checkboxes";
import { checkAgainstEmacs, run, unmark } from "./support/oracle";

suite("org-toggle-checkbox agrees with Emacs", () =>
  checkAgainstEmacs("checkboxes", { toggleCheckbox }));

suite("checkboxes", () => {
  const at = (marked: string) => {
    const { text, cursor } = unmark(marked);
    return createContext(text, { cursor });
  };

  test("C-c C-c toggles only an item that has a box", () => {
    assert.strictEqual(run(toggleCheckboxAtItem, "- [ ] o‸ne\n").output, "- [X] o‸ne\n");
    assert.strictEqual(toggleCheckboxAtItem(at("- o‸ne\n")), undefined);
    assert.strictEqual(toggleCheckboxAtItem(at("* He‸ading\n- [ ] one\n")), undefined);
  });

  test("says why a parent's box cannot be toggled", () => {
    const result = toggleCheckbox(at("- [ ] pa‸rent\n  - [ ] a\n"));
    assert.deepStrictEqual(result?.changes, []);
    assert.strictEqual(
      result?.message,
      "Cannot toggle this checkbox: unchecked subitems",
    );
  });
});
