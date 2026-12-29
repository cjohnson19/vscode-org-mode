import { emphasize } from "../../src/core/emphasis";
import { checkAgainstEmacs } from "./support/oracle";

suite("org-emphasize agrees with Emacs", () => checkAgainstEmacs("emphasis", { emphasize }));
