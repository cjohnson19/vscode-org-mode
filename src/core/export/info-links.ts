// Generated from `org-info-emacs-documents` and `org-info-other-documents`
// of Org 9.7.11 (ol-info.el); do not edit by hand.

const EMACS_DOCUMENTS = new Set([
  "ada-mode", "auth", "autotype", "bovine", "calc", "ccmode", "cl", "dbus", "dired-x",
  "ebrowse", "ede", "ediff", "edt", "efaq-w32", "efaq", "eglot", "eieio", "eintr",
  "elisp", "emacs-gnutls", "emacs-mime", "emacs", "epa", "erc", "ert", "eshell",
  "eudc", "eww", "flymake", "forms", "gnus", "htmlfontify", "idlwave", "ido", "info",
  "mairix-el", "message", "mh-e", "modus-themes", "newsticker", "nxml-mode",
  "octave-mode", "org", "pcl-cvs", "pgg", "rcirc", "reftex", "remember", "sasl", "sc",
  "semantic", "ses", "sieve", "smtpmail", "speedbar", "srecode", "todo-mode", "tramp",
  "transient", "url", "use-package", "vhdl-mode", "vip", "viper", "vtable", "widget",
  "wisent", "woman",
]);

const OTHER_DOCUMENTS: Record<string, string> = {
  dir: "https://www.gnu.org/manual/manual.html",
  libc: "https://www.gnu.org/software/libc/manual/html_mono/libc.html",
  make: "https://www.gnu.org/software/make/manual/make.html",
};

/** `org-info-map-html-url`: where the HTML of the Info manual `file` is. */
const manualUrl = (file: string): string => {
  if (file in OTHER_DOCUMENTS) return OTHER_DOCUMENTS[file];
  return EMACS_DOCUMENTS.has(file)
    ? `https://www.gnu.org/software/emacs/manual/html_mono/${file}.html`
    : `${file}.html`;
};

/** `org-info--expand-node-name`: the anchor Texinfo gives the node in HTML. */
const nodeAnchor = (node: string): string => {
  const expanded = node
    .trim()
    .replace(/([ \t\n\r]+)|([^a-zA-Z0-9])/g, (char: string, blank?: string) =>
      blank ? "-" : `_${`000${char.charCodeAt(0).toString(16)}`.slice(-4)}`,
    );
  return /^[0-9]/.test(expanded) ? `g_t${expanded}` : expanded;
};

/** The address `org-info-export` gives the `info:` link to `path`. */
export const infoUrl = (path: string): string => {
  const match = /^([^#:]*)(?:[#:]:?([\s\S]*))?$/.exec(path);
  const file = match?.[1].trim() || "dir";
  const node = match?.[2]?.trim() || "Top";
  return `${manualUrl(file)}#${nodeAnchor(node)}`;
};
