import * as vscode from "vscode";
import { CoreCommand } from "./core/edit";
import * as lists from "./core/list-commands";
import * as structure from "./core/structure";
import { registerCoreCommand } from "./core-command";

const COMMANDS: Record<string, CoreCommand> = {
  "org.insertHeading": structure.insertHeading,
  "org.insertHeadingRespectContent": structure.insertHeadingRespectContent,
  "org.insertTodoHeading": structure.insertTodoHeading,
  "org.insertTodoHeadingRespectContent": structure.insertTodoHeadingRespectContent,
  "org.insertSubheading": structure.insertSubheading,
  "org.insertTodoSubheading": structure.insertTodoSubheading,
  "org.doPromote": structure.promoteHeading,
  "org.doDemote": structure.demoteHeading,
  "org.promoteSubtree": structure.promoteSubtree,
  "org.demoteSubtree": structure.demoteSubtree,
  "org.moveSubtreeUp": structure.moveSubtreeUp,
  "org.moveSubtreeDown": structure.moveSubtreeDown,
  "org.nextVisibleHeading": structure.nextHeading,
  "org.previousVisibleHeading": structure.previousHeading,
  "org.forwardHeadingSameLevel": structure.forwardHeadingSameLevel,
  "org.backwardHeadingSameLevel": structure.backwardHeadingSameLevel,
  "org.outlineUpHeading": structure.upHeading,
  "org.insertItem": lists.insertItem,
  "org.insertCheckboxItem": lists.insertCheckboxItem,
  "org.moveItemUp": lists.moveItemUp,
  "org.moveItemDown": lists.moveItemDown,
  "org.indentItem": lists.indentItem,
  "org.outdentItem": lists.outdentItem,
  "org.indentItemTree": lists.indentItemTree,
  "org.outdentItemTree": lists.outdentItemTree,
  "org.nextItem": lists.nextItem,
  "org.previousItem": lists.previousItem,
  "org.cycleListBullet": lists.cycleBulletForward,
  "org.cycleListBulletBackward": lists.cycleBulletBackward,
  "org.listRepair": lists.repairList,
};

/** Registers the heading and plain list structure commands. */
export function registerStructure(context: vscode.ExtensionContext): void {
  Object.entries(COMMANDS).forEach(([id, command]) =>
    registerCoreCommand(context, id, command),
  );
}
