// Ports of the regexps org-element.el, org-list.el and org.el parse with. The
// Lisp name each one comes from is noted where the two differ in spelling.
// Org matches most of these with `case-fold-search' on, hence the `i` flags.

// What Emacs calls a word character comes from its syntax table. ASCII is
// exact here. Beyond ASCII this goes by Unicode category, which agrees with
// Emacs on letters, marks and digits but only on most symbols and punctuation.
export const WORD_CHAR =
  String.raw`[A-Za-z0-9$%']` +
  String.raw`|[^\x00-\x7F\p{Z}\p{Pd}\p{Ps}\p{Pe}\p{Pi}\p{Pf}\p{Sm}]`;
/** Characters of drawer names and footnote labels: Org's `[-_[:word:]]`. */
export const WORD = `(?:[-_]|${WORD_CHAR})`;
const INACTIVE_TIMESTAMP = String.raw`\[\d{4}-\d{2}-\d{2}(?: .*?)?\]`;
const DURATION = String.raw`[ \t]+=>[ \t]+\d+:\d\d`;
const CLOCK_BODY =
  `CLOCK:(?:[ \\t]+${INACTIVE_TIMESTAMP}` +
  `(?:--${INACTIVE_TIMESTAMP}${DURATION})?|${DURATION})[ \\t]*$`;
const ITEM_BULLET = String.raw`(?:[-+*]|[0-9]+[.)])(?:[ \t]|$)`;

export const HEADLINE = /^\*+ /;
export const COMMENT = /^[ \t]*#(?: |$)/;
export const PLANNING = /^[ \t]*(?:CLOSED:|DEADLINE:|SCHEDULED:)/i;
export const PLANNING_KEYWORD = /(CLOSED:|DEADLINE:|SCHEDULED:)[ \t]*/g;
export const CLOCK = new RegExp(`^[ \\t]*${CLOCK_BODY}`, "i");
/** org-clock-line-re, for where Org only looks at the start of the line. */
export const CLOCK_PREFIX = /^[ \t]*CLOCK:/i;

export const DRAWER = new RegExp(`^[ \\t]*:(${WORD}+):[ \\t]*$`, "u");
export const DRAWER_END = /^[ \t]*:END:[ \t]*$/i;
export const PROPERTIES = /^[ \t]*:PROPERTIES:[ \t]*$/i;
export const PROPERTY_LINE = /^[ \t]*:\S+:(?:[ \t].*)?[ \t]*$/;
/** org-property-re: group 1 is the key, group 2 the value when there is one. */
export const NODE_PROPERTY = /^[ \t]*:(\S+):(?:$|[ \t]+(.*?))[ \t]*$/;

export const AFFILIATED = new RegExp(
  String.raw`^[ \t]*#\+(?:(?:CAPTION|RESULTS)(?:\[.*\])?` +
    "|DATA|HEADERS?|LABEL|NAME|PLOT|RESNAME|RESULT|SOURCE|SRCNAME|TBLNAME" +
    String.raw`|ATTR_[-_A-Za-z0-9]+):[ \t]*`,
  "i",
);
export const DUAL_KEYWORDS = ["CAPTION", "RESULTS"];
export const DUAL_KEYWORD_LINE = /^[ \t]*#\+(\S+)\[.*\]:/;

export const LATEX_BEGIN = /^[ \t]*\\begin\{([A-Za-z0-9*]+)\}/i;
export const FIXED_WIDTH = /^[ \t]*:(?: |$)/;
export const DYNAMIC_BLOCK = new RegExp(
  `^[ \\t]*#\\+BEGIN:[ \\t]*((?:${WORD_CHAR})+)(?:[ \\t]+(.+))?`,
  "iu",
);
export const DYNAMIC_BLOCK_END = /^[ \t]*#\+END:?[ \t]*$/i;
export const BLOCK_BEGIN = /^[ \t]*#\+BEGIN_(\S+)/i;
/** The opening line of any block, up to the words that say what it is. */
export const BLOCK_OPENER = /^[ \t]*#\+BEGIN(?:_|:[ \t]*)/i;
export const BABEL_CALL = /^[ \t]*#\+CALL:/i;
export const KEYWORD = /^[ \t]*#\+\S+:/;
export const KEYWORD_PARTS = /^[ \t]*#\+(\S*):(.*)$/;
export const FOOTNOTE_DEFINITION = new RegExp(`^\\[fn:(${WORD}+)\\]`, "u");
export const HORIZONTAL_RULE = /^[ \t]*-{5,}[ \t]*$/;
export const DIARY_SEXP = /^%%\(/;

/** org-link-bracket-re: group 1 is the target, group 2 the description. */
export const BRACKET_LINK =
  /\[\[((?:[^\][\\]|\\(?:\\\\)*[\][]|\\+[^\][])+)\](?:\[([\s\S]+?)\])?\]/g;

export const TABLE = /^[ \t]*\|/;
export const TABLE_RULE = /^[ \t]*\|-/;
export const TABLE_END = /^[ \t]*(?:$|[^| \t])/;
export const TABLE_EL_RULE = /^[ \t]*\+(?:-+\+)+[ \t]*$/;
export const TABLE_EL_END = /^[ \t]*(?:$|[^+| \t])/;
export const TBLFM = /^[ \t]*#\+TBLFM: +(.*)[ \t]*$/i;

/** org-item-re: a `*` bullet needs indentation, or the line is a headline. */
export const ITEM = /^(?:[ \t]*(?:[-+]|[0-9]+[.)])|[ \t]+\*)(?:[ \t]+|$)/;
const ITEM_PREFIX_SOURCE =
  String.raw`^[ \t]*((?:[-+*]|(?:[0-9]+|[A-Za-z])[.)])(?:[ \t]+|$))` +
  String.raw`(?:\[@(?:start:)?([0-9]+|[A-Za-z])\][ \t]*)?` +
  String.raw`(?:(\[[ X-]\])(?:[ \t]+|$))?`;
/** org-list-full-item-re without its tag group: bullet, counter, checkbox. */
export const ITEM_PREFIX = new RegExp(ITEM_PREFIX_SOURCE, "i");
/** org-list-full-item-re: groups are bullet, counter, checkbox, tag. */
export const FULL_ITEM = new RegExp(
  ITEM_PREFIX_SOURCE + String.raw`(?:(.*)[ \t]+::(?:[ \t]+|$))?`,
  "i",
);
export const LIST_BLOCK_BEGIN = /^[ \t]*#\+BEGIN(:|_\S+)/i;

/** org-element-paragraph-separate. `isSeparator` rules out some matches. */
export const PARAGRAPH_SEPARATOR = new RegExp(
  String.raw`^(?:\*+ |\[fn:${WORD}+\]|%%\(|[ \t]*(?:$|\||\+(?:-+\+)+[ \t]*$` +
    String.raw`|#(?: |$|\+(?:BEGIN_\S+|\S+(?:\[.*\])?:[ \t]*))` +
    String.raw`|:(?: |$|${WORD}+:[ \t]*$)|-{5,}[ \t]*$` +
    String.raw`|\\begin\{[A-Za-z0-9*]+\}|${CLOCK_BODY}|${ITEM_BULLET}))`,
  "iu",
);

export const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const blockEnd = (name: string): RegExp =>
  new RegExp(`^[ \\t]*#\\+END_${escapeRegExp(name)}[ \\t]*$`, "i");

export const latexEnd = (name: string): RegExp =>
  new RegExp(`\\\\end\\{${escapeRegExp(name)}\\}[ \\t]*$`, "i");

/** The line that closes a block opened by a LIST_BLOCK_BEGIN match. */
export const listBlockEnd = (suffix: string): RegExp =>
  new RegExp(`^[ \\t]*#\\+END${escapeRegExp(suffix)}[ \\t]*$`, "i");
