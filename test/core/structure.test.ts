import * as structure from "../../src/core/structure";
import { checkWithCrlf } from "./support/line-ends";
import { checkAgainstEmacs } from "./support/oracle";

const COMMANDS = {
  insertHeading: structure.insertHeading,
  insertHeadingRespectContent: structure.insertHeadingRespectContent,
  insertHeadingAfterParent: structure.insertHeadingAfterParent,
  insertTodoHeading: structure.insertTodoHeading,
  insertTodoHeadingRespectContent: structure.insertTodoHeadingRespectContent,
  insertSubheading: structure.insertSubheading,
  insertTodoSubheading: structure.insertTodoSubheading,
  promoteHeading: structure.promoteHeading,
  demoteHeading: structure.demoteHeading,
  promoteSubtree: structure.promoteSubtree,
  demoteSubtree: structure.demoteSubtree,
  moveSubtreeDown: structure.moveSubtreeDown,
  moveSubtreeUp: structure.moveSubtreeUp,
  nextHeading: structure.nextHeading,
  previousHeading: structure.previousHeading,
  forwardHeadingSameLevel: structure.forwardHeadingSameLevel,
  backwardHeadingSameLevel: structure.backwardHeadingSameLevel,
  upHeading: structure.upHeading,
};

suite("structure editing agrees with Emacs", () =>
  checkAgainstEmacs("structure", COMMANDS));

suite("structure editing with CRLF line ends", () =>
  checkWithCrlf("structure", COMMANDS));
