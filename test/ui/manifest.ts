import * as fs from "fs";
import * as path from "path";
import { normalized } from "./keys";

interface Declared {
  command: string;
  when?: string;
  key?: string;
  mac?: string;
  linux?: string;
  win?: string;
}

interface Manifest {
  contributes: {
    keybindings: Declared[];
    configuration: { properties: Record<string, { default?: unknown }> };
  };
}

export interface Binding {
  key: string;
  command: string;
  when?: string;
}

const manifest = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"),
) as Manifest;

const OWN_KEY: Partial<Record<NodeJS.Platform, "mac" | "linux" | "win">> = {
  darwin: "mac",
  linux: "linux",
  win32: "win",
};

/** The keybindings VS Code takes from the manifest on this platform, in the manifest's order. */
export const bindings: Binding[] = manifest.contributes.keybindings.flatMap((declared) => {
  const own = OWN_KEY[process.platform];
  const key = (own && declared[own]) ?? declared.key;
  return key === undefined
    ? []
    : [{ key: normalized(key), command: declared.command, when: declared.when }];
});

/** Every setting's default, by its full name. */
export const settingDefaults: Record<string, unknown> = Object.entries(
  manifest.contributes.configuration.properties,
).reduce<Record<string, unknown>>(
  (defaults, [key, { default: value }]) => ({ ...defaults, [key]: value }),
  {},
);
