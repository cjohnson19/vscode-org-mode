import { CommandContext } from "../../src/core/edit";
import { TangleError, tangle } from "../../src/core/babel/tangle";
import { checkValuesAgainstEmacs, documentOf } from "./support/babel";

const DIRECTORY = "/work/notes";

/** The tangled files the way the recorded Emacs form prints them: name, mode, contents. */
const printed = (ctx: CommandContext): string =>
  [...tangle(documentOf(ctx), { file: `${DIRECTORY}/doc.org`, shell: "/bin/sh" }).files]
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map(
      ({ path, mode, text }) =>
        `== ${path.slice(DIRECTORY.length + 1)} ${(mode ?? 0o644).toString(8)}\n${text}`,
    )
    .join("");

const tangled = (ctx: CommandContext): string => {
  try {
    return printed(ctx);
  } catch (error) {
    if (error instanceof TangleError) return error.message;
    throw error;
  }
};

suite("Babel tangling agrees with Emacs", () =>
  checkValuesAgainstEmacs("babel-tangle", { tangle: tangled }));
