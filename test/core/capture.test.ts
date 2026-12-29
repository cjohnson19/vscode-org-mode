import * as assert from "assert";
import {
  CaptureError,
  CaptureOptions,
  CaptureTarget,
  CaptureType,
  placeCapture,
} from "../../src/core/capture";
import { cleanTemplate, takeCursor } from "../../src/core/capture-template";
import { OracleCase, oracleCases } from "./support/oracle";

type CaptureCase = OracleCase & {
  type: CaptureType;
  target: CaptureTarget;
  template: string;
  /** The target file's text before the capture. */
  existing: string;
  options: CaptureOptions;
};

const KEYWORDS = { active: ["TODO"], done: ["DONE"] };

const capture = (entry: CaptureCase): string =>
  placeCapture(
    entry.existing,
    entry.target,
    entry.type,
    takeCursor(cleanTemplate(entry.template)).text,
    KEYWORDS,
    entry.options,
  );

suite("capture placement agrees with Emacs", () =>
  (oracleCases("capture") as CaptureCase[]).forEach((entry) =>
    test(entry.name, () => {
      if (entry.error !== undefined) {
        assert.throws(() => capture(entry), CaptureError);
      } else if (entry.differs) {
        assert.notStrictEqual(capture(entry), entry.value);
      } else {
        assert.strictEqual(capture(entry), entry.value);
      }
    }),
  ));

suite("capture targets", () => {
  const place = (existing: string, target: CaptureTarget): string =>
    placeCapture(existing, target, "entry", "* New\n", KEYWORDS);

  test("an entry with the id is the parent", () => {
    assert.strictEqual(
      place("* A\n* B\n:PROPERTIES:\n:ID: abc\n:END:\n* C\n", { type: "id", id: "abc" }),
      "* A\n* B\n:PROPERTIES:\n:ID: abc\n:END:\n** New\n* C\n",
    );
  });

  test("a missing id is an error", () => {
    assert.throws(() => place("* A\n", { type: "id", id: "abc" }), /Cannot find target ID "abc"/);
  });

  test("an outline path must exist", () => {
    assert.throws(
      () => place("* A\n** B\n", { type: "file+olp", olp: ["A", "C"] }),
      /Heading not found on level 2: C/,
    );
  });

  test("an outline path must be unique", () => {
    assert.throws(
      () => place("* A\n** B\n** B\n", { type: "file+olp", olp: ["A", "B"] }),
      /Heading not unique on level 2: B/,
    );
  });

  test("a regexp that matches nothing is an error", () => {
    assert.throws(() => place("* A\n", { type: "file+regexp", regexp: "nope" }), CaptureError);
  });
});
