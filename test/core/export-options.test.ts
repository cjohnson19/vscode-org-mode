import * as assert from "assert";
import { configOf } from "../../src/core/config";
import { ExportError } from "../../src/core/export/data";
import { exportAs, exportFileName } from "../../src/core/export/export";
import { htmlBackend } from "../../src/core/export/html";
import {
  CORE_OPTIONS,
  defaultOptions,
  inBufferOptions,
  parseOptionLine,
  readLisp,
} from "../../src/core/export/options";
import { formatTimeString } from "../../src/core/export/time-format";

const body = (text: string, settings = {}): string =>
  exportAs(text, htmlBackend, { bodyOnly: true, ...settings });

suite("Export options", () => {
  test("Lisp values are read as Emacs reads them", () => {
    assert.strictEqual(readLisp("t"), true);
    assert.strictEqual(readLisp("nil"), false);
    assert.strictEqual(readLisp("3"), 3);
    assert.strictEqual(readLisp('"a b"'), "a b");
    assert.deepStrictEqual(readLisp('(not "LOGBOOK" x)'), ["not", "LOGBOOK", "x"]);
  });

  test("an OPTIONS line gives the items it names", () => {
    assert.deepStrictEqual(
      parseOptionLine('toc:2 num:nil H:4 d:("A" "B") ^:{} unknown:t', CORE_OPTIONS),
      {
        withToc: 2,
        sectionNumbers: false,
        headlineLevels: 4,
        withDrawers: ["A", "B"],
        withSubSuperscript: "{}",
      },
    );
  });

  test("an item without a value is skipped", () => {
    assert.deepStrictEqual(parseOptionLine("toc: num:nil", CORE_OPTIONS), {
      sectionNumbers: false,
    });
  });

  test("the defaults are those of Org", () => {
    const options = defaultOptions(CORE_OPTIONS);
    assert.strictEqual(options.headlineLevels, 3);
    assert.strictEqual(options.withToc, true);
    assert.strictEqual(options.sectionNumbers, true);
    assert.strictEqual(options.withTodoKeywords, true);
    assert.strictEqual(options.withPriority, false);
    assert.deepStrictEqual(options.excludeTags, ["noexport"]);
    assert.deepStrictEqual(options.selectTags, ["export"]);
  });

  test("keywords of the file are joined or split by their kind", () => {
    const options = inBufferOptions(
      { TITLE: ["One", "two"], EXCLUDE_TAGS: ["a b", "c"], LANGUAGE: ["de", "fr"] },
      CORE_OPTIONS,
    );
    assert.strictEqual(options.title, "One\ntwo");
    assert.deepStrictEqual(options.excludeTags, ["a", "b", "c"]);
    assert.strictEqual(options.language, "fr");
  });

  test("options from the settings apply until the file says otherwise", () => {
    const config = configOf({ exportOptions: "toc:nil num:nil" });
    assert.strictEqual(
      body("* One\n", { config }),
      '<div id="outline-container-org0000001" class="outline-2">\n<h2 id="org0000001">One</h2>\n</div>\n',
    );
    assert.ok(
      body("#+OPTIONS: num:t\n* One\n", { config }).includes("section-number-2"),
    );
  });

  test("author and email come from the settings", () => {
    const html = exportAs("#+OPTIONS: email:t\nText.\n", htmlBackend, {
      config: configOf({ exportAuthor: "Ada", exportEmail: "ada@example.org" }),
    });
    assert.ok(html.includes('<p class="author">Author: Ada</p>'));
    assert.ok(html.includes('<a href="mailto:ada@example.org">ada@example.org</a>'));
  });

  test("generated ids count up from one in every export", () => {
    const text = "* One\n* Two\n";
    assert.strictEqual(body(text), body(text));
    assert.deepStrictEqual(body(text).match(/id="org\d{7}"/g), [
      'id="org0000001"',
      'id="org0000002"',
    ]);
  });
});

suite("Export setup files", () => {
  const FILES: Record<string, string> = {
    "/doc/setup.org": [
      "#+OPTIONS: toc:nil num:nil",
      "#+MACRO: version 9.8",
      "#+TODO: REVIEW | DONE",
      "#+HTML: <p>not content of the document</p>",
      "Text of the setup file.",
      "#+SETUPFILE: more/inner.org",
    ].join("\n"),
    "/doc/more/inner.org": "#+MACRO: who Org\n#+SETUPFILE: ../setup.org\n",
  };
  const readSetupFile = (name: string, relativeTo: string | null) => {
    const directory = (relativeTo ?? "/doc/main.org").replace(/[^/]*$/, "");
    const path = name.startsWith("../") ? `/doc/${name.slice(3)}` : directory + name;
    return path in FILES ? { path, text: FILES[path] } : null;
  };

  test("a setup file gives its options, macros and TODO keywords", () => {
    assert.strictEqual(
      body('#+SETUPFILE: "setup.org"\n* REVIEW {{{who}}} {{{version}}}\n', { readSetupFile }),
      [
        '<div id="outline-container-org0000001" class="outline-2">',
        '<h2 id="org0000001"><span class="todo REVIEW">REVIEW</span> Org 9.8</h2>',
        "</div>",
        "",
      ].join("\n"),
    );
  });

  test("lines after the setup file override it, lines before it do not", () => {
    const numbered = (text: string) =>
      body(text, { readSetupFile }).includes("section-number-2");
    assert.ok(numbered("#+SETUPFILE: setup.org\n#+OPTIONS: num:t\n* One\n"));
    assert.ok(!numbered("#+OPTIONS: num:t\n#+SETUPFILE: setup.org\n* One\n"));
  });

  test("a setup file that cannot be read is skipped", () => {
    assert.strictEqual(
      body("#+SETUPFILE: missing.org\nText.\n", { readSetupFile }),
      "<p>\nText.\n</p>\n",
    );
    assert.strictEqual(body("#+SETUPFILE: setup.org\nText.\n"), "<p>\nText.\n</p>\n");
  });
});

suite("Export scope", () => {
  const DOCUMENT = "* One\nHidden body.\n** Hidden child\n* Two\nShown.\n";

  test("visible only leaves out the folded lines", () => {
    const html = body(DOCUMENT, { hiddenLines: [{ from: 1, to: 3 }] });
    assert.ok(!html.includes("Hidden"), html);
    assert.ok(html.includes("One") && html.includes("Shown."), html);
  });

  test("a subtree is found after hidden lines are removed", () => {
    const html = body(DOCUMENT, {
      hiddenLines: [{ from: 1, to: 3 }],
      subtreeAt: DOCUMENT.indexOf("Shown"),
    });
    assert.strictEqual(html, "<p>\nShown.\n</p>\n");
  });

  test("line ends of Windows export as those of Unix", () => {
    const text = "* One\r\nFirst.\r\n* Two\r\nSecond\r\nline.\r\n";
    assert.strictEqual(
      body(text, { subtreeAt: text.indexOf("Second") }),
      "<p>\nSecond\nline.\n</p>\n",
    );
  });

  test("a subtree export before the first heading aborts", () => {
    assert.throws(
      () => body("Text.\n* One\n", { subtreeAt: 0 }),
      (error) => error instanceof ExportError && /Before first headline/.test(error.message),
    );
  });

  test("EXPORT_FILE_NAME names the output without its extension", () => {
    const text =
      "#+EXPORT_FILE_NAME: out/page.html\n* One\n:PROPERTIES:\n:EXPORT_FILE_NAME: part\n:END:\nBody\n* Two\n";
    assert.strictEqual(exportFileName(text), "out/page");
    assert.strictEqual(exportFileName(text, text.indexOf("Body")), "part");
    assert.strictEqual(exportFileName(text, text.indexOf("* Two")), "out/page");
    assert.strictEqual(exportFileName("* One\n"), null);
  });
});

suite("Export time formats", () => {
  const time = { year: 2026, month: 3, day: 4, hour: 9, minute: 5 };

  test("the directives Org's own formats use", () => {
    assert.strictEqual(formatTimeString("%Y-%m-%d %a %H:%M", time), "2026-03-04 Wed 09:05");
    assert.strictEqual(formatTimeString("%A %e %B %y, %I:%M %p", time), "Wednesday  4 March 26, 09:05 AM");
    assert.strictEqual(formatTimeString("%F %R %j %%", time), "2026-03-04 09:05 063 %");
  });
});
