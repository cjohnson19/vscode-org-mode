import { AgendaHooks } from "./agenda-commands";
import { clockOffset, dropClock } from "./clock-state";
import {
  EntryActions,
  EntryEdit,
  EntryTarget,
  defaultEntryActions,
} from "./core/agenda/actions";
import { CommandContext } from "./core/edit";
import { priority } from "./core/priority";
import { PreferFuture, readDate } from "./core/read-date";
import { setTags } from "./core/tags";
import { LocalDateTime, Timestamp, localDateTime, timestampOf } from "./core/timestamp";
import { loggedPlanning } from "./core/timestamp-commands";
import { todo } from "./core/todo";
import { DateAnswer } from "./core/capture-template";
import { editorConfig } from "./org-document";

// The agenda and capture were built against narrow seams with simple
// defaults. This puts the full commands behind them: Org's date reader, and
// the TODO, date, priority and tag changes that log, keep cookies and align tags.

const entryContext = (target: EntryTarget, now: LocalDateTime): CommandContext => ({
  src: target.src,
  tree: target.tree,
  settings: target.settings,
  config: editorConfig(),
  cursor: target.headline.begin,
  selection: { start: target.headline.begin, end: target.headline.begin },
  now,
  clock: target.file === undefined ? undefined : clockOffset(target.file, target.src),
});

/** `org-todo' from the agenda, which stops the clock of an entry it marks done. */
const changeTodo = (target: EntryTarget, now: LocalDateTime): EntryEdit => {
  const result = todo(entryContext(target, now));
  if (result?.clock === null) dropClock();
  return result ?? { changes: [] };
};

const changePlan: EntryActions["plan"] = (target, kind, stamp) =>
  loggedPlanning(
    entryContext(target, localDateTime(new Date())),
    target.headline,
    kind,
    stamp,
    defaultEntryActions.plan(target, kind, stamp).changes,
  );

const read = (input: string, now: LocalDateTime) => {
  const config = editorConfig();
  return readDate(input, now, {
    preferFuture: config.get<PreferFuture>("readDatePreferFuture", true),
    forceCompatibleDates: config.get("readDateForceCompatibleDates", true),
  });
};

const agendaDate = (input: string, now: LocalDateTime): Timestamp => {
  const { date, time, endTime } = read(input, now);
  return { ...timestampOf(date, { time }), endTime };
};

export const agendaHooks: AgendaHooks = {
  readDate: agendaDate,
  actions: {
    todo: changeTodo,
    plan: changePlan,
    priority: (target, direction) =>
      priority(entryContext(target, localDateTime(new Date())), direction)?.changes ?? [],
    tags: (target, tags) =>
      setTags(entryContext(target, localDateTime(new Date())), tags)?.changes ?? [],
  },
};

/** What was typed at a capture date prompt; nothing typed means now, as in Org. */
export const captureDate = (text: string, now: LocalDateTime): DateAnswer => {
  const { date, time, dateTime } = read(text, now);
  return {
    date,
    time: time ?? { hour: dateTime.hour, minute: dateTime.minute },
    timeGiven: time !== null,
  };
};
