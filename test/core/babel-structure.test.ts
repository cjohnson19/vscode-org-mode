import {
  demarcateBlock,
  insertStructureTemplate,
  removeResultAtPoint,
} from "../../src/core/babel/structure";
import { checkAgainstEmacs } from "./support/oracle";

suite("Babel block editing agrees with Emacs", () =>
  checkAgainstEmacs("babel-structure", {
    insertStructureTemplate,
    demarcateBlock,
    removeResult: removeResultAtPoint,
  }));
