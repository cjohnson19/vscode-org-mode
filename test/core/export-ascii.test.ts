import { asciiBackend } from "../../src/core/export/ascii";
import { checkExportAgainstEmacs } from "./support/export-cases";

checkExportAgainstEmacs({
  name: "ascii",
  title: "Plain text export agrees with ox-ascii",
  backend: asciiBackend,
  variants: [
    { name: "ascii", options: { asciiCharset: "ascii" } },
    { name: "latin1", options: { asciiCharset: "latin1" } },
    { name: "utf-8", options: { asciiCharset: "utf-8" } },
  ],
  borrows: ["html"],
});
