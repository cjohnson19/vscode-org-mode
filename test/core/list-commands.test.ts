import * as lists from "../../src/core/list-commands";
import { checkWithCrlf } from "./support/line-ends";
import { checkAgainstEmacs } from "./support/oracle";

const COMMANDS = {
  insertItem: lists.insertItem,
  insertCheckboxItem: lists.insertCheckboxItem,
  moveItemDown: lists.moveItemDown,
  moveItemUp: lists.moveItemUp,
  indentItem: lists.indentItem,
  outdentItem: lists.outdentItem,
  indentItemTree: lists.indentItemTree,
  outdentItemTree: lists.outdentItemTree,
  nextItem: lists.nextItem,
  previousItem: lists.previousItem,
  cycleBulletForward: lists.cycleBulletForward,
  cycleBulletBackward: lists.cycleBulletBackward,
  repairList: lists.repairList,
};

suite("plain list editing agrees with Emacs", () =>
  checkAgainstEmacs("lists", COMMANDS));

suite("plain list editing with CRLF line ends", () =>
  checkWithCrlf("lists", COMMANDS));
