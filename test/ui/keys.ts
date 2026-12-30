const MODIFIERS: Record<string, string> = {
  ctrl: "Control",
  alt: "Alt",
  shift: "Shift",
  cmd: "Meta",
  meta: "Meta",
  win: "Meta",
};

const NAMED: Record<string, string> = {
  tab: "Tab",
  enter: "Enter",
  escape: "Escape",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  left: "ArrowLeft",
  right: "ArrowRight",
  up: "ArrowUp",
  down: "ArrowDown",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  "'": "Quote",
  ",": "Comma",
  "-": "Minus",
  ".": "Period",
  "/": "Slash",
  ";": "Semicolon",
  "=": "Equal",
  "[": "BracketLeft",
  "\\": "Backslash",
  "]": "BracketRight",
  "`": "Backquote",
};

const physicalKey = (name: string): string => {
  if (/^[a-z]$/.test(name)) return `Key${name.toUpperCase()}`;
  if (/^[0-9]$/.test(name)) return `Digit${name}`;
  if (!(name in NAMED)) throw new Error(`The tests cannot press the key "${name}"`);
  return NAMED[name];
};

const modifier = (name: string): string => {
  if (!(name in MODIFIERS)) throw new Error(`The tests cannot hold the modifier "${name}"`);
  return MODIFIERS[name];
};

const chordParts = (chord: string): { modifiers: string[]; key: string } => {
  const parts = chord.split("+");
  return { modifiers: parts.slice(0, -1), key: parts[parts.length - 1] };
};

/**
 * A key in VS Code's syntax (`ctrl+c shift+8`) as the presses Playwright
 * makes for it, one per chord. The keys are the physical ones of a US
 * keyboard, which is where VS Code looks them up too.
 */
export const presses = (key: string): string[] =>
  key.split(" ").map((chord) => {
    const { modifiers, key: last } = chordParts(chord);
    return [...modifiers.map(modifier), physicalKey(last)].join("+");
  });

/** The same key however its modifiers were ordered when it was declared. */
export const normalized = (key: string): string =>
  key
    .toLowerCase()
    .split(" ")
    .map((chord) => {
      const { modifiers, key: last } = chordParts(chord);
      return [...[...modifiers].sort(), last].join("+");
    })
    .join(" ");
