import { toggleCheckboxAtItem } from "./checkboxes";
import { CommandContext, CoreCommand, andThen, firstOf } from "./edit";
import {
  cycleBulletBackward,
  cycleBulletForward,
  indentItem,
  indentItemTree,
  insertCheckboxItem,
  insertItem,
  moveItemDown,
  moveItemUp,
  nextItem,
  onItemBullet,
  onItemLine,
  outdentItem,
  outdentItemTree,
  previousItem,
  repairList,
} from "./list-commands";
import { priorityDown, priorityUp } from "./priority";
import { repeatable } from "./repeat";
import { updateCheckboxCount, updateStatisticsAtCookie } from "./statistics";
import {
  atHeading,
  atHeadingOrSelection,
  demoteHeading,
  demoteSubtree,
  insertHeading,
  insertTodoHeading,
  moveSubtreeDown,
  moveSubtreeUp,
  notice,
  promoteHeading,
  promoteSubtree,
} from "./structure";
import {
  alignTableAfterFormulas,
  deleteTableColumn,
  insertTableColumn,
  insertTableRow,
  killTableRow,
  moveTableColumnLeft,
  moveTableColumnRight,
  moveTableRowDown,
  moveTableRowUp,
} from "./table-commands";
import { applyFormulaLine, recalculateTableFromStart } from "./table-recalc";
import { tableAt } from "./table-state";
import {
  normalizeTimestamp,
  timestampDown,
  timestampDownDay,
  timestampUp,
  timestampUpDay,
} from "./timestamp-commands";
import { todoLeft, todoRight } from "./todo";

// The parts of Org's context-sensitive keys that only read and change text:
// `org-meta-return', `org-metaleft', `org-shiftup', `org-ctrl-c-ctrl-c' and
// their siblings. Each tries the contexts in Org's order and is undefined
// where Org falls back to the key's ordinary meaning.

const inTable =
  (command: CoreCommand): CoreCommand =>
  (ctx) =>
    tableAt(ctx) === undefined ? undefined : command(ctx);

const onItem =
  (command: CoreCommand): CoreCommand =>
  (ctx) =>
    onItemLine(ctx) ? command(ctx) : undefined;

/** `org-support-shift-select': false, true or "always". */
export type ShiftSelect = boolean | "always";

/**
 * Leaves the shifted arrows to selection where `org-support-shift-select'
 * does: at `level` true on list items, at "always" on headings as well.
 */
const unlessShiftSelect =
  (level: true | "always", command: CoreCommand): CoreCommand =>
  (ctx) => {
    const setting = ctx.config.get<ShiftSelect>("supportShiftSelect", true);
    const selects = level === "always" ? setting === "always" : setting !== false;
    return selects ? undefined : command(ctx);
  };

/** M-RET. Org splits the field in a table, which is not supported here. */
export const metaReturn: CoreCommand = firstOf(
  inTable(() => notice("Splitting a table field is not supported")),
  insertItem,
  insertHeading,
);

/** M-S-RET. */
export const shiftMetaReturn: CoreCommand = firstOf(insertCheckboxItem, insertTodoHeading);

/** M-LEFT. */
export const metaLeft: CoreCommand = firstOf(
  moveTableColumnLeft,
  atHeadingOrSelection(promoteHeading),
  outdentItem,
);

/** M-RIGHT. */
export const metaRight: CoreCommand = firstOf(
  moveTableColumnRight,
  atHeadingOrSelection(demoteHeading),
  indentItem,
);

/** M-UP. */
export const metaUp: CoreCommand = firstOf(
  moveTableRowUp,
  atHeading(moveSubtreeUp),
  moveItemUp,
);

/** M-DOWN. */
export const metaDown: CoreCommand = firstOf(
  moveTableRowDown,
  atHeading(moveSubtreeDown),
  moveItemDown,
);

/** M-S-LEFT. */
export const shiftMetaLeft: CoreCommand = firstOf(
  deleteTableColumn,
  atHeading(promoteSubtree),
  outdentItemTree,
);

/** M-S-RIGHT. */
export const shiftMetaRight: CoreCommand = firstOf(
  insertTableColumn,
  atHeading(demoteSubtree),
  indentItemTree,
);

/** M-S-UP. */
export const shiftMetaUp: CoreCommand = killTableRow;

/** M-S-DOWN. */
export const shiftMetaDown: CoreCommand = insertTableRow;

const shiftVertical = (
  id: string,
  timestamp: (ctx: CommandContext) => ReturnType<CoreCommand>,
  priority: typeof priorityUp,
  item: CoreCommand,
): CoreCommand =>
  repeatable(id, (ctx, repeated) =>
    firstOf(
      timestamp,
      unlessShiftSelect("always", (at) => priority(at, { repeated })),
      unlessShiftSelect(true, item),
    )(ctx),
  );

/** S-UP. */
export const shiftUp: CoreCommand = shiftVertical(
  "shiftUp",
  (ctx) => timestampUp(ctx),
  priorityUp,
  previousItem,
);

/** S-DOWN. */
export const shiftDown: CoreCommand = shiftVertical(
  "shiftDown",
  (ctx) => timestampDown(ctx),
  priorityDown,
  nextItem,
);

/**
 * Cycles bullets where the shifted arrows do so: anywhere on an item's line
 * when they never select, and only on its bullet when they usually do.
 */
const atBullet = (command: CoreCommand): CoreCommand =>
  unlessShiftSelect("always", (ctx) => {
    const selects = ctx.config.get<ShiftSelect>("supportShiftSelect", true);
    return (selects ? onItemBullet(ctx) : onItemLine(ctx)) ? command(ctx) : undefined;
  });

/** S-LEFT. */
export const shiftLeft: CoreCommand = firstOf(
  (ctx) => timestampDownDay(ctx),
  unlessShiftSelect("always", todoLeft),
  atBullet(cycleBulletBackward),
);

/** S-RIGHT. */
export const shiftRight: CoreCommand = firstOf(
  (ctx) => timestampUpDay(ctx),
  unlessShiftSelect("always", todoRight),
  atBullet(cycleBulletForward),
);

/** C-c C-c on a line of table formulas, a timestamp, a statistics cookie or a table. */
export const ctrlCCtrlCInText: CoreCommand = firstOf(
  applyFormulaLine,
  normalizeTimestamp,
  // Org knows no cookies in a table field: C-c C-c there is for the table.
  (ctx) => (tableAt(ctx) ? undefined : updateStatisticsAtCookie(ctx)),
  recalculateTableFromStart,
  alignTableAfterFormulas,
);

/** C-c C-c on the first line of an item: toggles its box, or repairs the list when it has none. */
export const ctrlCCtrlCAtItem: CoreCommand = firstOf(
  toggleCheckboxAtItem,
  onItem(andThen(repairList, updateCheckboxCount)),
);
