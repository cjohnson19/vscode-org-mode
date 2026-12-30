// What org-open-at-point hands to the code that opens a link.
const FORM = `(let (opened)
  (cl-letf (((symbol-function 'org-link-open)
             (lambda (link &optional _)
               (setq opened (org-element-property :raw-link link))))
            ((symbol-function 'org-offer-links-in-entry)
             (lambda (&rest _) (user-error "No link found"))))
    (org-open-at-point))
  opened)`;

const inputs = [
  "see https://exa‸mple.org/a?b=c#d now\n",
  "see ‸https://example.org.\n",
  "(https://example.org/x_(y)‸z)\n",
  "see <https://example.org/a ‸b> now\n",
  "‸<mailto:me@example.org>\n",
  "mail mailto:me@exa‸mple.org, please\n",
  "file:no‸tes.org::*Heading\n",
  "file:~/a/no‸tes.org::12\n",
  "<file:my no‸tes.org::some text>\n",
  "id:abc-‸123\n",
  "[[https://example.org][the si‸te]]\n",
  "[[*Head‸ing]]\n",
  "[[a\\[b\\]‸c]]\n",
  "[[file:a.org::x][https://exam‸ple.org]]\n",
  "* See https://exa‸mple.org :tag:\n",
  "* TODO [#A] <https://exa‸mple.org>\n",
  "- https://exa‸mple.org :: term\n",
  "- [ ] go to https://exa‸mple.org\n",
  "| a | https://exa‸mple.org |\n",
  "| a | [[https://example.org][x‸]] |\n",
  "*bold https://exa‸mple.org text*\n",
  "/https://exa‸mple.org/\n",
  "=https://exa‸mple.org=\n",
  "a footnote[fn:1: https://exa‸mple.org]\n",
  "[fn:1] https://exa‸mple.org\n",
  "# https://exa‸mple.org\n",
  "# <https://exa‸mple.org/x y>\n",
  "# [[https://example.org][the s‸ite]]\n",
  "#+begin_comment\nhttps://exa‸mple.org\n#+end_comment\n",
  "#+URL: https://exa‸mple.org\n",
  "#+CAPTION: https://exa‸mple.org\ntext\n",
  "* A\n:PROPERTIES:\n:URL: https://exa‸mple.org\n:END:\n",
  "* A\n:NOTE:\nhttps://exa‸mple.org\n:END:\n",
  "#+begin_quote\nhttps://exa‸mple.org\n#+end_quote\n",
  "#+begin_verse\nhttps://exa‸mple.org\n#+end_verse\n",
  "#+begin_example\nhttps://exa‸mple.org\n#+end_example\n",
  ": https://exa‸mple.org\n",
  "#+LINK: gh https://github.com/%s\n[[gh:a/‸b]]\n",
  "#+LINK: gh https://github.com/\ngh:a/‸b\n",
  "no link ‸here\n",
  "xhttps://exa‸mple.org\n",
  "elisp:(mes‸sage)\n",
  "slack:chan‸nel\n",
  "doi:10.1000/1‸82\n",
  "a <<<radio>>> and rad‸io\n",
  "see <https://example.org/a\nb‸c> now\n",
];
// Emacs finds nothing right behind a link; a cursor there can mean nothing else.
const behind = [
  "https://example.org/‸)\n",
  "https://example.org‸ now\n",
  "[[x]]‸\n",
  "<https://example.org>‸\n",
];

module.exports = [
  { label: "open", command: "open", form: FORM, inputs },
  { label: "behind", command: "open", form: FORM, inputs: behind, differs: true },
];
