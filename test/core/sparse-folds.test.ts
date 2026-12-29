import * as assert from "assert";
import { hiddenRuns, rangesWithRuns, runsAfterEdit } from "../../src/core/sparse-folds";

const lines = (pattern: string): boolean[] => [...pattern].map((mark) => mark === "-");

suite("the folds that show a sparse tree", () => {
  test("each run of hidden lines folds under the line above it", () => {
    assert.deepStrictEqual(hiddenRuns(lines("++--+-")), [
      { start: 1, end: 3 },
      { start: 4, end: 5 },
    ]);
    assert.deepStrictEqual(hiddenRuns(lines("+++")), []);
    assert.deepStrictEqual(hiddenRuns([]), []);
  });

  test("ranges that meet a run or cross it give way to it", () =>
    assert.deepStrictEqual(
      rangesWithRuns(
        [
          { start: 0, end: 9 },
          { start: 1, end: 2 },
          { start: 2, end: 5 },
          { start: 3, end: 4 },
          { start: 4, end: 7 },
          { start: 8, end: 9 },
        ],
        [{ start: 2, end: 6 }],
      ),
      [
        { start: 0, end: 9 },
        { start: 2, end: 6 },
        { start: 3, end: 4 },
        { start: 8, end: 9 },
      ],
    ));

  test("runs move with the text around them", () => {
    const runs = [
      { start: 2, end: 4 },
      { start: 6, end: 8 },
    ];
    const after = (first: number, last: number, added: number) =>
      runsAfterEdit(runs, { first, last, added });
    assert.deepStrictEqual(after(9, 9, 3), runs, "below");
    assert.deepStrictEqual(after(0, 1, -1), [
      { start: 1, end: 3 },
      { start: 5, end: 7 },
    ]);
    assert.deepStrictEqual(after(2, 2, 1), [
      { start: 3, end: 5 },
      { start: 7, end: 9 },
    ], "a line break at the end of the line above a run");
    assert.deepStrictEqual(after(3, 3, 0), runs, "typing inside");
    assert.deepStrictEqual(after(3, 5, -2), [{ start: 4, end: 6 }], "a run cut into");
  });
});
