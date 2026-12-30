import * as assert from "assert";
import { asciiBackend } from "../../src/core/export/ascii";
import { configOf } from "../../src/core/config";
import { Backend } from "../../src/core/export/data";
import { exportAs } from "../../src/core/export/export";
import { htmlBackend } from "../../src/core/export/html";
import { mdBackend } from "../../src/core/export/md";

const entries = ({ menu }: Backend): string[] =>
  menu.actions.map(
    ({ key, target, options }) =>
      `${menu.key} ${key} ${target}${options ? ` ${JSON.stringify(options)}` : ""}`,
  );

suite("Export dispatcher entries", () => {
  test("Markdown has Org's keys", () => {
    assert.strictEqual(mdBackend.menu.label, "Export to Markdown");
    assert.deepStrictEqual(entries(mdBackend), ["m M buffer", "m m file", "m o open"]);
  });

  test("plain text has Org's keys, one pair for each charset", () => {
    assert.strictEqual(asciiBackend.menu.label, "Export to Plain Text");
    assert.deepStrictEqual(entries(asciiBackend), [
      't A buffer {"asciiCharset":"ascii"}',
      't a file {"asciiCharset":"ascii"}',
      't L buffer {"asciiCharset":"latin1"}',
      't l file {"asciiCharset":"latin1"}',
      't U buffer {"asciiCharset":"utf-8"}',
      't u file {"asciiCharset":"utf-8"}',
    ]);
  });

  test("no two entries share their keys", () => {
    const keys = [htmlBackend, mdBackend, asciiBackend].flatMap(({ menu }) =>
      menu.actions.map(({ key }) => menu.key + key),
    );
    assert.strictEqual(new Set(keys).size, keys.length);
  });

  test("the options of an entry win over the settings", () => {
    const [, , , , utf8] = asciiBackend.menu.actions;
    const config = configOf({ exportAsciiCharset: "latin1" });
    const text = "\\alpha -- \\copy\n";
    assert.strictEqual(exportAs(text, asciiBackend, { bodyOnly: true, config }), "alpha -- ©\n");
    assert.strictEqual(
      exportAs(text, asciiBackend, { bodyOnly: true, config, options: utf8.options }),
      "α – ©\n",
    );
  });

  test("files get the extension of their back-end", () => {
    assert.deepStrictEqual(
      [mdBackend, asciiBackend].map(({ extension, languageId }) => [extension, languageId]),
      [
        ["md", "markdown"],
        ["txt", "plaintext"],
      ],
    );
  });

  test("the plain text settings set Org's variables", () => {
    const config = configOf({
      exportAsciiCharset: "utf-8",
      exportAsciiTextWidth: 20,
      exportAsciiLinksToNotes: false,
    });
    const text = "One two three -- four five six seven. See [[https://orgmode.org][Org]].\n";
    assert.strictEqual(
      exportAs(text, asciiBackend, { bodyOnly: true, config }),
      "One two three – four\nfive six seven. See\n[Org]\n(<https://orgmode.org>).\n",
    );
    assert.strictEqual(
      exportAs(text, asciiBackend, { bodyOnly: true }),
      "One two three -- four five six seven. See [Org].\n\n\n[Org] <https://orgmode.org>\n",
    );
  });

  test("the Markdown settings set Org's variables", () => {
    const text = "#+OPTIONS: toc:nil\n* Heading\nSome *bold* text.\n";
    const config = configOf({
      exportMarkdownHeadlineStyle: "setext",
      exportMarkdownToplevelHlevel: 2,
    });
    assert.strictEqual(
      exportAs(text, mdBackend, { bodyOnly: true, config }),
      "\n\nHeading\n-------\n\nSome **bold** text.\n\n",
    );
    assert.strictEqual(
      exportAs(text, mdBackend, { bodyOnly: true }),
      "\n\n# Heading\n\nSome **bold** text.\n\n",
    );
  });
});
