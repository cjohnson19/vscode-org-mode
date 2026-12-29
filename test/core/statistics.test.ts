import * as assert from "assert";
import { createContext } from "../../src/core/edit";
import {
  updateStatistics,
  updateStatisticsAtCookie,
} from "../../src/core/statistics";
import { checkAgainstEmacs, run, unmark } from "./support/oracle";

suite("org-update-statistics-cookies agrees with Emacs", () =>
  checkAgainstEmacs("statistics", { updateStatistics }));

suite("statistics", () => {
  test("C-c C-c refreshes a cookie only when the cursor is on one", () => {
    assert.strictEqual(
      run(updateStatisticsAtCookie, "* Tasks [/‸]\n- [X] a\n").text,
      "* Tasks [1/1]\n- [X] a\n",
    );
    const { text, cursor } = unmark("* Ta‸sks [/]\n- [X] a\n");
    assert.strictEqual(updateStatisticsAtCookie(createContext(text, { cursor })), undefined);
  });
});
