// The parser walks documents of tens of thousands of lines on every edit, so
// scanning by slicing arrays or recursing per line is too slow or overflows the
// stack. These are the only loops in src/core; everything else builds on them.

export function unfold<S, T>(
  seed: S,
  step: (state: S) => [T, S] | undefined,
): T[] {
  const out: T[] = [];
  let next = step(seed);
  while (next !== undefined) {
    out.push(next[0]);
    next = step(next[1]);
  }
  return out;
}

export function iterate<S>(seed: S, step: (state: S) => S | undefined): S {
  let state = seed;
  let next = step(state);
  while (next !== undefined) {
    state = next;
    next = step(state);
  }
  return state;
}

export function findIndexFrom<T>(
  items: T[],
  from: number,
  to: number,
  test: (item: T, index: number) => boolean,
): number {
  let index = Math.max(from, 0);
  while (index < to && !test(items[index], index)) index++;
  return index < to ? index : -1;
}

export function findLastIndexBefore<T>(
  items: T[],
  before: number,
  floor: number,
  test: (item: T, index: number) => boolean,
): number {
  let index = before - 1;
  while (index >= floor && !test(items[index], index)) index--;
  return index >= floor ? index : -1;
}

/** Every match of a global `pattern` in `text`, as `String.matchAll` gives them. */
export function matchAll(pattern: RegExp, text: string): RegExpExecArray[] {
  const scanner = new RegExp(pattern.source, pattern.flags);
  return unfold(0, () => {
    const match = scanner.exec(text);
    if (match === null) return undefined;
    if (match[0] === "") scanner.lastIndex++;
    return [match, 0];
  });
}
