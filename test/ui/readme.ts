import * as fs from "fs";
import * as path from "path";

interface Row {
  org: string;
  keys: { key: string; mac: boolean }[];
}

const ROW = /^\| `(.+?)` \| .+? \| (.+) \|$/;

/** The README's table of keys: Org's name for each, and the keys it is on. */
const rows: Row[] = fs
  .readFileSync(path.resolve(__dirname, "../../../README.md"), "utf8")
  .split("\n")
  .flatMap((line) => {
    const match = ROW.exec(line);
    if (!match) return [];
    const parts = match[2].split("`");
    return [
      {
        org: match[1].replace(/ \(.*\)$/, "").replace("\\|", "|"),
        keys: parts.flatMap((part, index) =>
          index % 2 === 1
            ? [{ key: part, mac: (parts[index + 1] ?? "").startsWith(" (macOS)") }]
            : [],
        ),
      },
    ];
  });

/** The key the README tells this platform's users to press for one of Org's, such as `C-c C-t`. */
export const readmeKey = (org: string): string => {
  const row = rows.find((candidate) => candidate.org === org);
  const everywhere = row?.keys.find(({ mac }) => !mac);
  const found =
    process.platform === "darwin" ? (row?.keys.find(({ mac }) => mac) ?? everywhere) : everywhere;
  if (found === undefined) throw new Error(`The README gives no key for ${org}`);
  return found.key;
};
