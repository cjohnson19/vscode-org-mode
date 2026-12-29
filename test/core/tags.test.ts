import * as assert from "assert";
import { createContext } from "../../src/core/edit";
import {
  inheritedTags,
  parseTags,
  setTags,
  tagCandidates,
} from "../../src/core/tags";
import { allHeadlines } from "../../src/core/selection";
import { checkAgainstEmacs } from "./support/oracle";

suite("org-set-tags agrees with Emacs", () =>
  checkAgainstEmacs("tags", { setTags }));

suite("tags", () => {
  test("reads tags typed the way Org's prompt takes them", () => {
    assert.deepStrictEqual(parseTags(":a:b:"), ["a", "b"]);
    assert.deepStrictEqual(parseTags("a b, @home a"), ["a", "b", "@home"]);
    assert.deepStrictEqual(parseTags("  "), []);
  });

  test("offers declared tags first, then those the file uses", () => {
    const ctx = createContext(
      "#+TAGS: work(w) home(h)\n#+FILETAGS: :proj:\n* A :x:work:\n** B :y:\n",
    );
    assert.deepStrictEqual(tagCandidates(ctx), ["work", "home", "proj", "x", "y"]);
  });

  test("inherits file tags and ancestors' tags", () => {
    const ctx = createContext("#+FILETAGS: :f:\n* A :a:\n** B :b:\n*** C :c:a:\n");
    const [, , c] = allHeadlines(ctx.tree);
    assert.deepStrictEqual(inheritedTags(ctx, c), ["f", "a", "b", "c"]);
  });
});
