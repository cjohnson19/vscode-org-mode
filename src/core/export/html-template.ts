import { LocalDateTime, parseTimestamp } from "../timestamp";
import { Info, exportData, mapNodes, normalizeString } from "./data";
import { DEFAULT_STYLE, MATHJAX_TEMPLATE, SCRIPTS } from "./html-assets";
import {
  closeTag,
  encode,
  isFancy,
  isHtml5,
  isXhtml,
  plainText,
  translated,
} from "./html-common";
import { isOn, textOf } from "./options";
import { isBlank } from "./strings";
import { formatTimeString } from "./time-format";

const DOCTYPES: Record<string, string> = {
  "html4-strict":
    '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN"\n"http://www.w3.org/TR/html4/strict.dtd">',
  "html4-transitional":
    '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN"\n"http://www.w3.org/TR/html4/loose.dtd">',
  "html4-frameset":
    '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01 Frameset//EN"\n"http://www.w3.org/TR/html4/frameset.dtd">',
  "xhtml-strict":
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN"\n"http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">',
  "xhtml-transitional":
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"\n"http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">',
  "xhtml-frameset":
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Frameset//EN"\n"http://www.w3.org/TR/xhtml1/DTD/xhtml1-frameset.dtd">',
  "xhtml-11":
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN"\n"http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">',
  html5: "<!DOCTYPE html>",
  xhtml5: "<!DOCTYPE html>",
};

const TIMESTAMP_FORMAT = "%Y-%m-%d %a %H:%M";
const VALIDATION_LINK = '<a href="https://validator.w3.org/check?uri=referer">Validate</a>';
const POSTAMBLE_FORMAT =
  '<p class="author">Author: %a (%e)</p>\n<p class="date">Date: %d</p>\n<p class="creator">%c</p>\n<p class="validation">%v</p>';
const HOME_UP =
  '<div id="org-div-home-and-up">\n <a accesskey="h" href="%s"> UP </a>\n |\n <a accesskey="H" href="%s"> HOME </a>\n</div>';

const MATHJAX_OPTIONS: Array<[name: string, value: string]> = [
  ["path", "https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js"],
  ["scale", "1.0"],
  ["align", "center"],
  ["font", "mathjax-modern"],
  ["overflow", "overflow"],
  ["tags", "ams"],
  ["indent", "0em"],
  ["multlinewidth", "85%"],
  ["tagindent", ".8em"],
  ["tagside", "right"],
];

const metaEntry = (label: string, identity: string, content?: string): string =>
  `<meta ${label}="${identity}${
    content === undefined ? "" : `" content="${encode(content).replace(/"/g, "&quot;")}`
  }" />\n`;

const rawText = (value: unknown): string =>
  typeof value === "string" ? value.replace(/\n/g, " ") : "";

/** `org-html--build-meta-info`. */
const metaInfo = (info: Info): string => {
  const title = plainText(rawText(info.options.title), info);
  const author = isOn(info.options.withAuthor) ? rawText(info.options.author) : "";
  const description = textOf(info.options.description);
  const keywords = textOf(info.options.keywords);
  return [
    isOn(info.options.timeStampFile)
      ? `<!-- ${formatTimeString(TIMESTAMP_FORMAT, info.now)} -->\n`
      : "",
    isHtml5(info)
      ? metaEntry("charset", "utf-8")
      : metaEntry("http-equiv", "Content-Type", "text/html;charset=utf-8"),
    metaEntry("name", "viewport", "width=device-width, initial-scale=1"),
    `<title>${isBlank(title) ? "&lrm;" : title}</title>\n`,
    isBlank(author) ? "" : metaEntry("name", "author", author),
    isBlank(description) ? "" : metaEntry("name", "description", description),
    isBlank(keywords) ? "" : metaEntry("name", "keywords", keywords),
    metaEntry("name", "generator", "Org Mode"),
  ].join("");
};

/** `org-html--build-head`. */
const head = (info: Info): string =>
  normalizeString(
    [
      isOn(info.options.htmlHeadIncludeDefaultStyle) ? normalizeString(DEFAULT_STYLE) : "",
      normalizeString(textOf(info.options.htmlHead)),
      normalizeString(textOf(info.options.htmlHeadExtra)),
      isOn(info.options.htmlHeadIncludeScripts) ? SCRIPTS : "",
    ].join(""),
  );

/** `org-html--build-mathjax-config`, for the options `#+HTML_MATHJAX:` can name. */
const mathjax = (info: Info): string => {
  const hasLatex = mapNodes(info.tree, info).some(
    (node) => node.type === "latex-fragment" || node.type === "latex-environment",
  );
  if (!hasLatex || !isOn(info.options.withLatex)) return "";
  const inBuffer = textOf(info.options.htmlMathjax);
  return normalizeString(
    MATHJAX_OPTIONS.reduce((template, [name, fallback]) => {
      const set = new RegExp(`\\b${name}:(\\S+)`).exec(inBuffer);
      return template.replace(
        new RegExp(`%${name.toUpperCase()}(?![A-Z])`, "g"),
        () => set?.[1] ?? fallback,
      );
    }, MATHJAX_TEMPLATE),
  );
};

/** `org-export-get-date`: a lone timestamp is written in `format`. */
const exportDate = (info: Info, format: string): string => {
  const date = info.parsed.date ?? [];
  const stamp =
    date.length === 1 && date[0].type === "timestamp"
      ? parseTimestamp(/^[<[][^\]>]*[\]>]/.exec(date[0].value)?.[0] ?? "")
      : null;
  return stamp === null
    ? exportData(date, info)
    : plainText(
        formatTimeString(format, { hour: 0, minute: 0, ...stamp.date, ...stamp.time }),
        info,
      );
};

const modified = (info: Info): LocalDateTime => info.file?.modified ?? info.now;

/** `org-html-format-spec`: what the `%` codes of a pre- or postamble stand for. */
const formatSpec = (format: string, info: Info): string => {
  const values: Record<string, () => string> = {
    t: () => exportData(info.parsed.title ?? [], info),
    s: () => exportData(info.parsed.subtitle ?? [], info),
    d: () => exportDate(info, TIMESTAMP_FORMAT),
    T: () => formatTimeString(TIMESTAMP_FORMAT, info.now),
    a: () => exportData(info.parsed.author ?? [], info),
    e: () =>
      textOf(info.options.email)
        .split(/,+ */)
        .map((address) => `<a href="mailto:${address}">${address}</a>`)
        .join(", "),
    c: () => textOf(info.options.creator),
    C: () => formatTimeString(TIMESTAMP_FORMAT, modified(info)),
    v: () => VALIDATION_LINK,
  };
  return format.replace(/%([a-zA-Z])/g, (whole, key: string) => values[key]?.() ?? whole);
};

const line = (cssClass: string, text: string): string => `<p class="${cssClass}">${text}</p>\n`;

const automaticPostamble = (info: Info): string => {
  const date = exportDate(info, TIMESTAMP_FORMAT);
  const author = exportData(info.parsed.author ?? [], info);
  const email = formatSpec("%e", info);
  const creator = textOf(info.options.creator);
  return [
    isOn(info.options.withDate) && !isBlank(date) ? line("date", `${translated("Date", info)}: ${date}`) : "",
    isOn(info.options.withAuthor) && !isBlank(author)
      ? line("author", `${translated("Author", info)}: ${author}`)
      : "",
    isOn(info.options.withEmail) && !isBlank(textOf(info.options.email))
      ? line("email", `${translated("Email", info)}: ${email}`)
      : "",
    isOn(info.options.timeStampFile)
      ? line("date", `${translated("Created", info)}: ${formatTimeString(TIMESTAMP_FORMAT, info.now)}`)
      : "",
    isOn(info.options.withCreator) && !isBlank(creator) ? line("creator", creator) : "",
    line("validation", VALIDATION_LINK),
  ].join("");
};

/** `org-html--build-pre/postamble`. */
const amble = (kind: "preamble" | "postamble", info: Info): string => {
  const setting = kind === "preamble" ? info.options.htmlPreamble : info.options.htmlPostamble;
  if (!isOn(setting)) return "";
  const contents =
    typeof setting === "string" && setting !== "auto"
      ? formatSpec(setting, info)
      : setting === "auto" && kind === "postamble"
        ? automaticPostamble(info)
        : formatSpec(kind === "preamble" ? "" : POSTAMBLE_FORMAT, info);
  return isBlank(contents)
    ? ""
    : `<div id="${kind}" class="status">\n${normalizeString(contents)}</div>\n`;
};

const titleBlock = (info: Info): string => {
  const title = info.parsed.title ?? [];
  if (!isOn(info.options.withTitle) || title.length === 0) return "";
  const subtitle = info.parsed.subtitle ?? [];
  const text = exportData(title, info);
  if (isFancy(info)) {
    const sub =
      subtitle.length === 0
        ? ""
        : `<p class="subtitle" role="doc-subtitle">${exportData(subtitle, info)}</p>\n`;
    return `<header>\n<h1 class="title">${text}</h1>\n${sub}</header>`;
  }
  const sub =
    subtitle.length === 0
      ? ""
      : `\n${closeTag("br", "", info)}\n<span class="subtitle">${exportData(subtitle, info)}</span>\n`;
  return `<h1 class="title">${text}${sub}</h1>\n`;
};

const homeAndUp = (info: Info): string => {
  const up = textOf(info.options.htmlLinkUp).trim();
  const home = textOf(info.options.htmlLinkHome).trim();
  if (up === "" && home === "") return "";
  return [up, home].reduce((format, target) => format.replace("%s", target), HOME_UP);
};

/** `org-html-template`: the page around the exported contents. */
export const pageTemplate = (contents: string, info: Info): string => {
  const language = textOf(info.options.language);
  const doctype = textOf(info.options.htmlDoctype);
  const htmlAttributes = isXhtml(info)
    ? ` xmlns="http://www.w3.org/1999/xhtml" lang="${language}" xml:lang="${language}"`
    : isHtml5(info)
      ? ` lang="${language}"`
      : "";
  return [
    !isHtml5(info) && isXhtml(info) ? '<?xml version="1.0" encoding="utf-8"?>\n' : "",
    DOCTYPES[doctype] ?? doctype,
    "\n",
    `<html${htmlAttributes}>\n`,
    "<head>\n",
    metaInfo(info),
    head(info),
    mathjax(info),
    "</head>\n",
    "<body>\n",
    homeAndUp(info),
    amble("preamble", info),
    `<div id="content" class="${textOf(info.options.htmlContentClass)}">\n`,
    titleBlock(info),
    contents,
    "</div>\n",
    amble("postamble", info),
    "</body>\n</html>",
  ].join("");
};
