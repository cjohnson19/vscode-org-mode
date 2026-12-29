import { CommandContext } from "../../src/core/edit";
import { parseHeaderArguments } from "../../src/core/babel/header-args";
import {
  expandBody,
  jsRead,
  jsValue,
  perlAssignments,
  pythonRead,
  pythonShiftRight,
  pythonValue,
  rubyRead,
  rubyValue,
  scriptEscape,
  shellAssignments,
} from "../../src/core/babel/languages";
import { importResults } from "../../src/core/babel/table";
import { lispText } from "../../src/core/babel/values";
import { babelValue, checkValuesAgainstEmacs } from "./support/babel";

suite("Babel language support agrees with Emacs", () =>
  checkValuesAgainstEmacs("babel-languages", {
    scriptEscape: (_ctx: CommandContext, text: string) => lispText(scriptEscape(text)),
    pythonRead: (_ctx: CommandContext, text: string) => lispText(pythonRead(text)),
    jsRead: (_ctx: CommandContext, text: string) => lispText(jsRead(text)),
    rubyRead: (_ctx: CommandContext, text: string) => lispText(rubyRead(text)),
    pythonValue: (_ctx: CommandContext, value: unknown) => pythonValue(babelValue(value)),
    jsValue: (_ctx: CommandContext, value: unknown) => jsValue(babelValue(value)),
    rubyValue: (_ctx: CommandContext, value: unknown) => rubyValue(babelValue(value)),
    perlAssignment: (_ctx: CommandContext, value: unknown) =>
      perlAssignments([{ name: "x", value: babelValue(value) }])[0],
    shellAssignment: (_ctx: CommandContext, value: unknown, shell: string) =>
      shellAssignments([{ name: "x", value: babelValue(value) }], [], shell)[0],
    shellAssignmentWith: (
      _ctx: CommandContext,
      value: unknown,
      shell: string,
      params: string,
    ) =>
      shellAssignments(
        [{ name: "x", value: babelValue(value) }],
        parseHeaderArguments(params),
        shell,
      )[0],
    pythonShiftRight: (_ctx: CommandContext, body: string) => pythonShiftRight(body),
    expandBody: (_ctx: CommandContext, body: string, params: string, lines: string[]) =>
      expandBody(body, parseHeaderArguments(params), lines),
    importResults: (_ctx: CommandContext, text: string, separator?: "tab") =>
      lispText(importResults(text, separator)),
  }));
