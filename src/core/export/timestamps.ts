import { formatTimestamp, parseTimestamp } from "../timestamp";

const STAMP = String.raw`[<[][^\]>\n]*[\]>]`;
const RANGE = new RegExp(`^(${STAMP})(?:--(${STAMP}))?$`);

/**
 * `org-element-timestamp-interpreter`: a timestamp written out again from its
 * parts, which fixes the day name and pads the time. A range repeats the
 * repeater and warning of its start; a diary stamp is left as it is.
 */
export const interpretTimestamp = (raw: string): string => {
  const match = RANGE.exec(raw);
  const start = match ? parseTimestamp(match[1]) : null;
  if (match === null || start === null) return raw;
  const sameTime =
    start.time !== null &&
    start.endTime !== null &&
    start.time.hour === start.endTime.hour &&
    start.time.minute === start.endTime.minute;
  const head = formatTimestamp(sameTime ? { ...start, endTime: null } : start);
  const end = match[2] === undefined ? null : parseTimestamp(match[2]);
  return end === null
    ? head
    : `${head}--${formatTimestamp({
        ...end,
        active: start.active,
        endTime: null,
        repeater: start.repeater,
        warning: start.warning,
      })}`;
};

const STAMPED = `(${STAMP}(?:--${STAMP})?)([ \\t]*)`;

/** The stamp after `keyword` on `line`, interpreted, with the blanks that follow it. */
export const stampAfter = (line: string, keyword: string): string | null => {
  const match = new RegExp(`${keyword}:[ \\t]*${STAMPED}`).exec(line);
  return match ? interpretTimestamp(match[1]) + match[2] : null;
};
