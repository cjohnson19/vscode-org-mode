const DATE = String.raw`\d{4}-\d{2}-\d{2}(?: .*?)?`;
const EITHER_BRACKET = `[[<]${DATE}[\\]>]`;

const AT_TIMESTAMP = new RegExp(
  `^(?:${EITHER_BRACKET}` +
    String.raw`|<\d+-\d+-\d+[^>\n]+?\+\d+[dwmy]>` +
    String.raw`|<%%\([^>\n]+\)[^\n>]*>)`,
);
const RAW_VALUE = new RegExp(`^[<[](?:%%)?.*?[\\]>](?:--${EITHER_BRACKET})?`);

/** The raw text of the timestamp `text` starts with, ranges included. */
export const timestampAt = (text: string): string | null =>
  AT_TIMESTAMP.test(text) ? (RAW_VALUE.exec(text)?.[0] ?? null) : null;
