import { mdBackend } from "../../src/core/export/md";
import { checkExportAgainstEmacs } from "./support/export-cases";

checkExportAgainstEmacs({
  name: "md",
  title: "Markdown export agrees with ox-md",
  backend: mdBackend,
  variants: [{ name: "md" }],
  borrows: ["html"],
});
