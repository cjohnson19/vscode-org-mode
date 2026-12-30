import { htmlBackend } from "../../src/core/export/html";
import { checkExportAgainstEmacs } from "./support/export-cases";

checkExportAgainstEmacs({
  name: "html",
  title: "HTML export agrees with ox-html",
  backend: htmlBackend,
  variants: [{ name: "html" }],
});
