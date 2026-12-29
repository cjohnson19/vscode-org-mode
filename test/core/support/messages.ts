import { TestCommand, oracleCases, run } from "./oracle";

export interface MessageDifference {
  name: string;
  emacs: string | null;
  port: string | null;
}

/**
 * The recorded cases of `area` where the port's command reports something
 * other than what Emacs put in the echo area. Cases marked `differs` are
 * left out.
 */
export const messagesDiffering = (
  area: string,
  commands: Record<string, TestCommand>,
): MessageDifference[] =>
  oracleCases(area)
    .filter((entry) => !entry.differs)
    .map((entry) => ({
      name: entry.name,
      emacs: entry.message || null,
      port: run(commands[entry.command], entry.input, entry).result?.message || null,
    }))
    .filter(({ emacs, port }) => emacs !== port);
