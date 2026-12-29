import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as textmate from "vscode-textmate";

// Loaded without its typings, which need the DOM library this project does not compile with.
interface Oniguruma {
  loadWASM(data: ArrayBuffer): Promise<void>;
  OnigScanner: new (patterns: string[]) => textmate.OnigScanner;
  OnigString: new (text: string) => textmate.OnigString;
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const oniguruma: Oniguruma = require("vscode-oniguruma");

// Compiled tests run from out/test/core; the grammar stays in the source tree.
const root = path.resolve(__dirname, "../../..");
const grammarFile = path.join(root, "syntaxes", "org.tmLanguage.json");

let grammar: textmate.IGrammar;

interface Token {
  text: string;
  /** Scopes from the outermost in, without the grammar's own `source.org`. */
  scopes: string[];
}

const tokenize = (text: string): Token[] =>
  text.split("\n").reduce<{ stack: textmate.StateStack; tokens: Token[] }>(
    ({ stack, tokens }, line) => {
      const result = grammar.tokenizeLine(line, stack);
      return {
        stack: result.ruleStack,
        tokens: tokens.concat(
          result.tokens.map((token) => ({
            text: line.slice(token.startIndex, token.endIndex),
            scopes: token.scopes.filter((scope) => scope !== "source.org"),
          })),
        ),
      };
    },
    { stack: textmate.INITIAL, tokens: [] },
  ).tokens;

/** The scopes of the token that is exactly `text`; with `nth`, of a later one. */
const scopesOf = (source: string, text: string, nth = 0): string[] => {
  const matches = tokenize(source).filter((token) => token.text === text);
  assert.ok(matches.length > nth, `no token ${JSON.stringify(text)} in ${JSON.stringify(source)}`);
  return matches[nth].scopes;
};

/** The innermost scope of the token that is exactly `text`. */
const scopeOf = (source: string, text: string, nth = 0): string | undefined =>
  scopesOf(source, text, nth).slice(-1)[0];

/** True when no part of `source` has any scope beyond the grammar's own. */
const isPlain = (source: string): boolean =>
  tokenize(source).every((token) => token.scopes.length === 0);

const scopeNames = (source: string): string[] =>
  tokenize(source).reduce<string[]>((all, token) => all.concat(token.scopes), []);

suiteSetup(async () => {
  const wasm = fs.readFileSync(
    path.join(path.dirname(require.resolve("vscode-oniguruma")), "onig.wasm"),
  );
  await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const registry = new textmate.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns: string[]) => new oniguruma.OnigScanner(patterns),
      createOnigString: (text: string) => new oniguruma.OnigString(text),
    }),
    // Embedded languages get an empty grammar: a rule whose only include
    // cannot be resolved is dropped, which VS Code's bundled grammars prevent.
    loadGrammar: async (scopeName: string) =>
      scopeName === "source.org"
        ? textmate.parseRawGrammar(fs.readFileSync(grammarFile, "utf8"), grammarFile)
        : ({ scopeName, patterns: [], repository: {} } as unknown as textmate.IRawGrammar),
  });
  grammar = await registry.loadGrammar("source.org");
});

suite("grammar file", () => {
  test("is what the generator makes of the template", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { buildGrammar } = require(path.join(root, "syntaxes", "populate-syntax.js"));
    assert.strictEqual(
      fs.readFileSync(grammarFile, "utf8"),
      buildGrammar(),
      "run npm run generate-syntax",
    );
  });
});

suite("grammar: headlines", () => {
  test("scopes each level, cycling after eight", () => {
    [1, 2, 3, 4, 5, 6, 7, 8].forEach((level) =>
      assert.deepStrictEqual(scopesOf(`${"*".repeat(level)} Title`, "Title"), [
        `markup.heading.${level}.org`,
      ]),
    );
    assert.deepStrictEqual(scopesOf(`${"*".repeat(9)} Title`, "Title"), ["markup.heading.1.org"]);
    assert.deepStrictEqual(scopesOf(`${"*".repeat(18)} Title`, "Title"), ["markup.heading.2.org"]);
  });

  test("marks the stars", () => {
    assert.strictEqual(scopeOf("*** Title", "***"), "punctuation.definition.heading.org");
  });

  test("needs stars at column 0 followed by a space", () => {
    assert.ok(isPlain("*Title"));
    assert.ok(isPlain("*"));
    assert.ok(isPlain("**"));
    assert.ok(isPlain("text * more"));
    ["a ** b", " * Item", " ** Indented", "*\tTitle"].forEach((line) =>
      assert.ok(!scopeNames(line).some((scope) => scope.startsWith("markup.heading")), line),
    );
  });

  test("accepts a headline with nothing after the space", () => {
    assert.strictEqual(scopeOf("** ", "**"), "punctuation.definition.heading.org");
  });

  test("scopes the default TODO keywords only right after the stars", () => {
    assert.strictEqual(scopeOf("* TODO Buy milk", "TODO"), "keyword.other.todo.org");
    assert.strictEqual(scopeOf("* DONE Buy milk", "DONE"), "keyword.other.done.org");
    assert.deepStrictEqual(scopesOf("* Buy TODO list", "Buy TODO list"), ["markup.heading.1.org"]);
    assert.deepStrictEqual(scopesOf("* TODOS", "TODOS"), ["markup.heading.1.org"]);
    assert.deepStrictEqual(scopesOf("* NASA and HTML", "NASA and HTML"), ["markup.heading.1.org"]);
  });

  test("scopes priority cookies, COMMENT and tags", () => {
    const line = "** TODO [#A] COMMENT Title :work:@home:";
    assert.strictEqual(scopeOf(line, "[#A]"), "keyword.control.priority.org");
    assert.strictEqual(scopeOf(line, "COMMENT"), "keyword.other.comment.org");
    assert.strictEqual(scopeOf(line, "work"), "entity.name.tag.org");
    assert.strictEqual(scopeOf(line, "@home"), "entity.name.tag.org");
    assert.strictEqual(scopeOf(line, ":"), "punctuation.separator.tag.org");
    assert.deepStrictEqual(scopesOf(line, "Title"), ["markup.heading.2.org"]);
    assert.strictEqual(scopeOf("* [#B] No keyword", "[#B]"), "keyword.control.priority.org");
  });

  test("leaves a priority cookie or tag-like text in the title alone", () => {
    assert.deepStrictEqual(scopesOf("* Title [#A] here", "Title [#A] here"), [
      "markup.heading.1.org",
    ]);
    assert.deepStrictEqual(scopesOf("* Title :not a tag", "Title :not a tag"), [
      "markup.heading.1.org",
    ]);
    assert.deepStrictEqual(scopesOf("* Title :tag: more", "Title :tag: more"), [
      "markup.heading.1.org",
    ]);
  });

  test("scopes statistics cookies by whether they are complete", () => {
    assert.strictEqual(scopeOf("* Tasks [2/5]", "[2/5]"), "constant.numeric.statistics.todo.org");
    assert.strictEqual(scopeOf("* Tasks [40%]", "[40%]"), "constant.numeric.statistics.todo.org");
    assert.strictEqual(scopeOf("* Tasks [/]", "[/]"), "constant.numeric.statistics.todo.org");
    assert.strictEqual(scopeOf("* Tasks [5/5]", "[5/5]"), "constant.numeric.statistics.done.org");
    assert.strictEqual(scopeOf("* Tasks [100%]", "[100%]"), "constant.numeric.statistics.done.org");
    assert.strictEqual(scopeOf("- [ ] item [1/2]", "[1/2]"), "constant.numeric.statistics.todo.org");
  });

  test("applies inline markup in the title", () => {
    assert.deepStrictEqual(scopesOf("* A *bold* title", "bold"), [
      "markup.heading.1.org",
      "markup.bold.org",
    ]);
    assert.deepStrictEqual(scopesOf("* Due <2027-01-05 Tue>", "<2027-01-05 Tue>"), [
      "markup.heading.1.org",
      "constant.numeric.timestamp.active.org",
    ]);
  });
});

suite("grammar: timestamps", () => {
  test("scopes active and inactive stamps", () => {
    assert.strictEqual(scopeOf("on <2027-01-05 Tue>", "<2027-01-05 Tue>"), "constant.numeric.timestamp.active.org");
    assert.strictEqual(scopeOf("on [2027-01-05 Tue]", "[2027-01-05 Tue]"), "constant.numeric.timestamp.inactive.org");
    assert.strictEqual(scopeOf("on [2027-01-05]", "[2027-01-05]"), "constant.numeric.timestamp.inactive.org");
  });

  test("scopes times, repeaters and warning delays", () => {
    [
      "<2027-01-05 Tue 09:05>",
      "<2027-01-05 Tue 10:00-11:30>",
      "<2027-01-05 Tue +1w>",
      "<2027-01-05 Tue .+2d>",
      "<2027-01-05 Tue ++1m -3d>",
    ].forEach((stamp) =>
      assert.strictEqual(scopeOf(`x ${stamp} y`, stamp), "constant.numeric.timestamp.active.org"),
    );
  });

  test("scopes a range as one unit", () => {
    const line = "<2027-01-05 Tue>--<2027-01-06 Wed>";
    assert.deepStrictEqual(scopesOf(line, "<2027-01-05 Tue>"), [
      "meta.timestamp.range.org",
      "constant.numeric.timestamp.active.org",
    ]);
    assert.strictEqual(scopeOf(line, "--"), "punctuation.separator.range.org");
    assert.deepStrictEqual(scopesOf(line, "<2027-01-06 Wed>"), [
      "meta.timestamp.range.org",
      "constant.numeric.timestamp.active.org",
    ]);
  });

  test("scopes diary sexps", () => {
    assert.strictEqual(
      scopeOf("<%%(diary-float t 4 2)>", "<%%(diary-float t 4 2)>"),
      "constant.numeric.timestamp.sexp.org",
    );
  });

  test("ignores dates Org does not read as timestamps", () => {
    assert.ok(isPlain("on <2027-1-5 Tue> and [2027-1-5]"));
    assert.ok(isPlain("on <27-01-05 Tue>"));
    assert.ok(isPlain("on 2027-01-05 Tue"));
    assert.ok(isPlain("on <Tue 2027-01-05>"));
  });
});

suite("grammar: planning and clock lines", () => {
  test("scopes planning keywords and their stamps", () => {
    const line = "SCHEDULED: <2027-01-05 Tue> DEADLINE: <2027-01-08 Fri -3d>";
    assert.deepStrictEqual(scopesOf(line, "SCHEDULED:"), ["meta.planning.org", "keyword.other.planning.org"]);
    assert.deepStrictEqual(scopesOf(line, "DEADLINE:"), ["meta.planning.org", "keyword.other.planning.org"]);
    assert.strictEqual(scopeOf(line, "<2027-01-08 Fri -3d>"), "constant.numeric.timestamp.active.org");
    assert.strictEqual(scopeOf("  CLOSED: [2027-01-05 Tue 09:05]", "CLOSED:"), "keyword.other.planning.org");
    assert.strictEqual(
      scopeOf("  CLOSED: [2027-01-05 Tue 09:05]", "[2027-01-05 Tue 09:05]"),
      "constant.numeric.timestamp.inactive.org",
    );
  });

  test("leaves planning words inside a sentence alone", () => {
    assert.ok(isPlain("The DEADLINE: is tomorrow"));
    assert.ok(isPlain("scheduled: soon"));
  });

  test("scopes CLOCK lines with their duration", () => {
    const line = "CLOCK: [2027-01-05 Tue 09:05]--[2027-01-05 Tue 09:10] =>  0:05";
    assert.deepStrictEqual(scopesOf(line, "CLOCK:"), ["meta.clock.org", "keyword.other.clock.org"]);
    assert.strictEqual(scopeOf(line, "[2027-01-05 Tue 09:10]"), "constant.numeric.timestamp.inactive.org");
    assert.strictEqual(scopeOf(line, "=>"), "keyword.operator.duration.org");
    assert.strictEqual(scopeOf(line, "0:05"), "constant.numeric.duration.org");
    assert.strictEqual(scopeOf("CLOCK: [2027-01-05 Tue 09:05]", "CLOCK:"), "keyword.other.clock.org");
  });
});

suite("grammar: drawers", () => {
  const drawer = ":PROPERTIES:\n:ID:       abc-123\n:header-args+: :results silent\n:EMPTY:\n:END:\nafter";

  test("scopes the property drawer's delimiters", () => {
    assert.deepStrictEqual(scopesOf(drawer, "PROPERTIES"), [
      "meta.drawer.properties.org",
      "entity.name.tag.drawer.org",
    ]);
    assert.deepStrictEqual(scopesOf(drawer, "END"), [
      "meta.drawer.properties.org",
      "entity.name.tag.drawer.org",
    ]);
    assert.deepStrictEqual(scopesOf(drawer, "after"), []);
  });

  test("scopes property keys and values", () => {
    assert.strictEqual(scopeOf(drawer, "ID"), "support.type.property-name.org");
    assert.strictEqual(scopeOf(drawer, "abc-123"), "string.unquoted.property-value.org");
    assert.strictEqual(scopeOf(drawer, "header-args+"), "support.type.property-name.org");
    assert.strictEqual(scopeOf(drawer, ":results silent"), "string.unquoted.property-value.org");
    assert.strictEqual(scopeOf(drawer, "EMPTY"), "support.type.property-name.org");
  });

  test("scopes other drawers and what they hold", () => {
    const logbook =
      "  :LOGBOOK:\n  CLOCK: [2027-01-05 Tue 09:05]\n  - Note taken on [2027-01-05 Tue 10:00]\n  :END:";
    assert.deepStrictEqual(scopesOf(logbook, "LOGBOOK"), ["meta.drawer.org", "entity.name.tag.drawer.org"]);
    assert.deepStrictEqual(scopesOf(logbook, "CLOCK:"), [
      "meta.drawer.org",
      "meta.clock.org",
      "keyword.other.clock.org",
    ]);
    assert.strictEqual(scopeOf(logbook, "[2027-01-05 Tue 10:00]"), "constant.numeric.timestamp.inactive.org");
    assert.strictEqual(scopeOf(logbook, "END"), "entity.name.tag.drawer.org");
  });

  test("does not take other colon lines for drawers", () => {
    assert.ok(isPlain(":NOT A DRAWER:"));
    assert.ok(isPlain(":unclosed"));
    assert.ok(isPlain("text :LOGBOOK:"));
    assert.ok(isPlain(":END:"));
  });

  test("ends a drawer at the next headline", () => {
    assert.deepStrictEqual(scopesOf(":LOGBOOK:\ntext\n* Heading", "Heading"), ["markup.heading.1.org"]);
  });
});

suite("grammar: tables", () => {
  test("scopes rows, separators and rules", () => {
    const table = "| Name | Qty |\n|------+-----|\n| Apples | 3 |";
    assert.deepStrictEqual(scopesOf(table, "|"), ["markup.table.org", "punctuation.separator.table.org"]);
    assert.deepStrictEqual(scopesOf(table, " Name "), ["markup.table.org"]);
    assert.deepStrictEqual(scopesOf(table, "|------+-----|"), [
      "markup.table.org",
      "punctuation.definition.table.rule.org",
    ]);
  });

  test("scopes alignment cookies and formulas in cells", () => {
    assert.strictEqual(scopeOf("| <r10> | <c> | <5> |", "<r10>"), "constant.language.cookie.org");
    assert.strictEqual(scopeOf("| <r10> | <c> | <5> |", "<c>"), "constant.language.cookie.org");
    assert.strictEqual(scopeOf("| <r10> | <c> | <5> |", "<5>"), "constant.language.cookie.org");
    assert.strictEqual(scopeOf("| 1 | =$1*2 |", "=$1*2 "), "string.other.formula.org");
    assert.strictEqual(scopeOf("| 1 | :=vsum(@1..@2) |", ":=vsum(@1..@2) "), "string.other.formula.org");
  });

  test("scopes #+TBLFM lines", () => {
    assert.strictEqual(scopeOf("#+TBLFM: $2=$1*2", "#+TBLFM:"), "keyword.other.meta.org");
    assert.strictEqual(scopeOf("#+TBLFM: $2=$1*2", "$2=$1*2"), "string.other.formula.org");
  });

  test("applies inline markup inside one cell only", () => {
    assert.deepStrictEqual(scopesOf("| *b* | x |", "b"), ["markup.table.org", "markup.bold.org"]);
    assert.ok(!scopeNames("| *a | b* |").includes("markup.bold.org"));
  });

  test("scopes indented tables and table.el borders", () => {
    assert.deepStrictEqual(scopesOf("  | a |", " a "), ["markup.table.org"]);
    assert.deepStrictEqual(scopesOf("+---+---+", "+---+---+"), [
      "markup.table.table-el.org",
      "punctuation.definition.table.rule.org",
    ]);
  });

  test("needs the bar at the start of the line", () => {
    assert.ok(isPlain("a | b | c"));
  });
});

suite("grammar: lists", () => {
  test("scopes bullets of every kind", () => {
    ["- item", "+ item", "  * item"].forEach((line) =>
      assert.deepStrictEqual(scopesOf(line, line.trim()[0]), [
        "markup.list.unnumbered.org",
        "punctuation.definition.list.begin.org",
      ]),
    );
    assert.deepStrictEqual(scopesOf("1. item", "1."), [
      "markup.list.numbered.org",
      "punctuation.definition.list.begin.org",
    ]);
    assert.deepStrictEqual(scopesOf("  12) item", "12)"), [
      "markup.list.numbered.org",
      "punctuation.definition.list.begin.org",
    ]);
  });

  test("scopes checkboxes by state", () => {
    assert.strictEqual(scopeOf("- [ ] item", "[ ]"), "constant.language.checkbox.unchecked.org");
    assert.strictEqual(scopeOf("- [X] item", "[X]"), "constant.language.checkbox.checked.org");
    assert.strictEqual(scopeOf("  + [-] item", "[-]"), "constant.language.checkbox.partial.org");
    assert.strictEqual(scopeOf("1. [X] item", "[X]"), "constant.language.checkbox.checked.org");
  });

  test("scopes counter cookies", () => {
    assert.strictEqual(scopeOf("1. [@5] item", "[@5]"), "constant.numeric.counter.org");
    assert.strictEqual(scopeOf("1. [@5] [X] item", "[X]"), "constant.language.checkbox.checked.org");
  });

  test("scopes description terms", () => {
    const line = "- Term one :: its description";
    assert.deepStrictEqual(scopesOf(line, "Term one"), ["markup.list.unnumbered.org", "markup.bold.term.org"]);
    assert.strictEqual(scopeOf(line, "::"), "punctuation.separator.term.org");
    assert.deepStrictEqual(scopesOf(line, " its description"), []);
  });

  test("applies inline markup to the item's text", () => {
    assert.deepStrictEqual(scopesOf("- some *bold* text", "bold"), ["markup.bold.org"]);
  });

  test("does not take look-alikes for list items", () => {
    assert.ok(isPlain("-item"));
    assert.ok(isPlain("1.5 liters"));
    assert.ok(isPlain("a. item"));
    assert.ok(isPlain("text - dash"));
    assert.ok(isPlain("[ ] no bullet"));
    assert.ok(!scopeNames("- [x] lowercase").some((scope) => scope.includes("checkbox")));
    assert.ok(!scopeNames("- [ ]item").some((scope) => scope.includes("checkbox")));
    assert.ok(!scopeNames("1. Term :: text").some((scope) => scope.includes("term")));
  });

  test("scopes horizontal rules, not as list items", () => {
    assert.deepStrictEqual(scopesOf("-----", "-----"), ["meta.separator.org"]);
    assert.ok(isPlain("----"));
  });
});

suite("grammar: emphasis", () => {
  test("scopes each marker", () => {
    assert.deepStrictEqual(scopesOf("a *b* c", "b"), ["markup.bold.org"]);
    assert.deepStrictEqual(scopesOf("a /b/ c", "b"), ["markup.italic.org"]);
    assert.deepStrictEqual(scopesOf("a _b_ c", "b"), ["markup.underline.org"]);
    assert.deepStrictEqual(scopesOf("a +b+ c", "b"), ["markup.strikethrough.org"]);
    assert.deepStrictEqual(scopesOf("a ~b~ c", "b"), ["markup.inline.raw.code.org"]);
    assert.deepStrictEqual(scopesOf("a =b= c", "b"), ["markup.inline.raw.verbatim.org"]);
    assert.deepStrictEqual(scopesOf("a *b* c", "*"), ["markup.bold.org", "punctuation.definition.bold.org"]);
  });

  test("follows Org's rules for what may surround the markers", () => {
    assert.deepStrictEqual(scopesOf("(*b*)", "b"), ["markup.bold.org"]);
    assert.deepStrictEqual(scopesOf("\"*b*\"", "b"), ["markup.bold.org"]);
    assert.deepStrictEqual(scopesOf("-*b*-", "b"), ["markup.bold.org"]);
    assert.deepStrictEqual(scopesOf("*b*, then", "b"), ["markup.bold.org"]);
    assert.deepStrictEqual(scopesOf("*b* /i/", "b"), ["markup.bold.org"]);
    assert.deepStrictEqual(scopesOf("*b* /i/", "i"), ["markup.italic.org"]);
    assert.deepStrictEqual(scopesOf("*two words*", "two words"), ["markup.bold.org"]);
  });

  test("leaves markers inside words and around spaces alone", () => {
    assert.ok(isPlain("a*b*c"));
    assert.ok(isPlain("a *b*c"));
    assert.ok(isPlain("a * b * c"));
    assert.ok(isPlain("a *b * c"));
    assert.ok(isPlain("snake_case_name"));
    assert.ok(isPlain("1 + 2 + 3"));
    assert.ok(isPlain("path/to/file and a/b"));
    assert.ok(isPlain("x=1 and y=2"));
    assert.ok(isPlain("*unclosed"));
    assert.ok(isPlain("**"));
  });

  test("nests emphasis but keeps code and verbatim literal", () => {
    assert.deepStrictEqual(scopesOf("*bold /both/ bold*", "both"), ["markup.bold.org", "markup.italic.org"]);
    assert.deepStrictEqual(scopesOf("~code *x*~", "code *x*"), ["markup.inline.raw.code.org"]);
    assert.deepStrictEqual(scopesOf("=verb /y/=", "verb /y/"), ["markup.inline.raw.verbatim.org"]);
    assert.deepStrictEqual(scopesOf("*bold ~code~ bold*", "code"), ["markup.bold.org", "markup.inline.raw.code.org"]);
  });

  test("does not run past the end of the line", () => {
    assert.deepStrictEqual(scopesOf("a *b\nc* d", "c* d"), []);
  });

  test("bold at the start of a line is not a headline", () => {
    assert.deepStrictEqual(scopesOf("*bold* text", "bold"), ["markup.bold.org"]);
  });
});

suite("grammar: links", () => {
  test("scopes bracket links with and without a description", () => {
    const line = "see [[file:notes.org::*Head][the notes]] and [[target]]";
    assert.deepStrictEqual(scopesOf(line, "file:notes.org::*Head"), ["meta.link.org", "markup.underline.link.org"]);
    assert.deepStrictEqual(scopesOf(line, "the notes"), ["meta.link.org", "string.other.link.title.org"]);
    assert.deepStrictEqual(scopesOf(line, "target"), ["meta.link.org", "markup.underline.link.org"]);
    assert.strictEqual(scopeOf(line, "[["), "punctuation.definition.link.begin.org");
    assert.strictEqual(scopeOf(line, "]["), "punctuation.separator.link.org");
    assert.strictEqual(scopeOf(line, "]]"), "punctuation.definition.link.end.org");
  });

  test("allows brackets in a description", () => {
    assert.deepStrictEqual(scopesOf("[[https://x.org][a [b] c]]", "a [b] c"), [
      "meta.link.org",
      "string.other.link.title.org",
    ]);
  });

  test("scopes angle and plain links", () => {
    assert.deepStrictEqual(scopesOf("go <https://example.com/a b> now", "https://example.com/a b"), [
      "meta.link.angle.org",
      "markup.underline.link.org",
    ]);
    assert.deepStrictEqual(scopesOf("go https://example.com/a_(b). Now", "https://example.com/a_(b)"), [
      "markup.underline.link.org",
    ]);
    assert.deepStrictEqual(scopesOf("mail mailto:me@example.com, ok", "mailto:me@example.com"), [
      "markup.underline.link.org",
    ]);
    assert.deepStrictEqual(scopesOf("open file:notes.org now", "file:notes.org"), ["markup.underline.link.org"]);
  });

  test("does not take other colons or brackets for links", () => {
    assert.ok(isPlain("note: this is text"));
    assert.ok(isPlain("unknown:scheme and a [single] bracket"));
    assert.ok(isPlain("[[]]"));
    assert.ok(isPlain("<not a link>"));
  });
});

suite("grammar: keywords and comments", () => {
  test("scopes keyword lines, indented or empty", () => {
    assert.strictEqual(scopeOf("#+OPTIONS: toc:nil", "#+OPTIONS"), "keyword.other.meta.org");
    assert.strictEqual(scopeOf("#+OPTIONS: toc:nil", "toc:nil"), "string.unquoted.meta.org");
    assert.strictEqual(scopeOf("  #+attr_html: :width 300", "#+attr_html"), "keyword.other.meta.org");
    assert.strictEqual(scopeOf("#+STARTUP:", "#+STARTUP"), "keyword.other.meta.org");
  });

  test("scopes the document title and info values apart", () => {
    assert.strictEqual(scopeOf("#+TITLE: My document", "My document"), "markup.heading.title.org");
    assert.strictEqual(scopeOf("#+title: My document", "#+title:"), "keyword.other.meta.org");
    assert.strictEqual(scopeOf("#+AUTHOR: Someone", "Someone"), "string.unquoted.document-info.org");
    assert.strictEqual(scopeOf("#+date: 2027", "2027"), "string.unquoted.document-info.org");
  });

  test("scopes the optional part of affiliated keywords", () => {
    assert.strictEqual(scopeOf("#+CAPTION[Short]: Long /caption/", "[Short]"), "variable.parameter.optional.org");
    assert.deepStrictEqual(scopesOf("#+CAPTION[Short]: Long /caption/", "caption"), [
      "meta.keyword.caption.org",
      "markup.italic.org",
    ]);
    assert.strictEqual(scopeOf("#+RESULTS[abc123]: name", "[abc123]"), "variable.parameter.optional.org");
    assert.strictEqual(scopeOf("#+RESULTS[abc123]: name", "name"), "string.unquoted.meta.org");
  });

  test("scopes comment lines only at the start of a line", () => {
    assert.deepStrictEqual(scopesOf("# a comment", " a comment"), ["comment.line.number-sign.org"]);
    assert.deepStrictEqual(scopesOf("  # indented", " indented"), ["comment.line.number-sign.org"]);
    assert.deepStrictEqual(scopesOf("#", "#"), [
      "comment.line.number-sign.org",
      "punctuation.definition.comment.org",
    ]);
    assert.ok(isPlain("text # not a comment"));
    assert.ok(isPlain("#not a comment"));
    assert.ok(isPlain("#+not a keyword"));
  });

  test("scopes fixed-width lines", () => {
    assert.deepStrictEqual(scopesOf(": literal *text*", " literal *text*"), ["markup.inline.raw.fixed-width.org"]);
    assert.deepStrictEqual(scopesOf("  : indented", " indented"), ["markup.inline.raw.fixed-width.org"]);
    assert.ok(isPlain(":not fixed"));
  });
});

suite("grammar: blocks", () => {
  const scopesInBlock = (name: string, extra = ""): string[] =>
    scopesOf(`#+begin_${name}${extra}\nsome *text*\n#+end_${name}`, "some *text*");

  test("scopes the delimiter lines", () => {
    const block = "#+BEGIN_QUOTE\ntext\n#+END_QUOTE\nafter";
    assert.deepStrictEqual(scopesOf(block, "#+BEGIN_QUOTE"), ["meta.block.quote.org", "keyword.control.block.org"]);
    assert.deepStrictEqual(scopesOf(block, "#+END_QUOTE"), ["meta.block.quote.org", "keyword.control.block.org"]);
    assert.deepStrictEqual(scopesOf(block, "after"), []);
  });

  test("keeps example, comment and export contents literal", () => {
    assert.deepStrictEqual(scopesInBlock("example"), ["meta.block.example.org", "markup.raw.block.org"]);
    assert.deepStrictEqual(scopesInBlock("comment"), ["meta.block.comment.org", "comment.block.org"]);
    assert.deepStrictEqual(scopesInBlock("export", " html"), [
      "meta.block.export.html.org",
      "meta.embedded.block.html",
    ]);
    assert.deepStrictEqual(scopesInBlock("export", " latex"), [
      "meta.block.export.latex.org",
      "meta.embedded.block.latex",
    ]);
    assert.deepStrictEqual(scopesInBlock("export", " ascii"), [
      "meta.block.export.unknown.org",
      "meta.embedded.block.unknown",
    ]);
  });

  test("keeps source contents for the embedded language", () => {
    assert.deepStrictEqual(scopesInBlock("src", " python :results output"), [
      "meta.block.source.python.org",
      "meta.embedded.block.python",
    ]);
    assert.deepStrictEqual(scopesInBlock("src"), [
      "meta.block.source.unknown.org",
      "meta.embedded.block.unknown",
    ]);
    assert.deepStrictEqual(scopesInBlock("src", " made-up-lang"), [
      "meta.block.source.unknown.org",
      "meta.embedded.block.unknown",
    ]);
  });

  test("tells languages apart whose names start alike", () => {
    assert.strictEqual(scopesInBlock("src", " c")[0], "meta.block.source.c.org");
    assert.strictEqual(scopesInBlock("src", " c++")[0], "meta.block.source.cpp.org");
    assert.strictEqual(scopesInBlock("src", " c#")[0], "meta.block.source.cs.org");
    assert.strictEqual(scopesInBlock("src", " css")[0], "meta.block.source.css.org");
  });

  test("scopes the language and header arguments", () => {
    const block = "  #+begin_src sh :results output\n  ls\n  #+end_src";
    assert.strictEqual(scopeOf(block, "sh"), "constant.other.language.org");
    assert.strictEqual(scopeOf(block, ":results output"), "string.other.header-args.org");
    assert.strictEqual(scopeOf(block, "#+end_src"), "keyword.control.block.org");
  });

  test("applies markup inside quote, verse, center and special blocks", () => {
    ["quote", "verse", "center", "note"].forEach((name) =>
      assert.ok(
        scopeNames(`#+begin_${name}\nsome *text*\n#+end_${name}`).includes("markup.bold.org"),
        name,
      ),
    );
    assert.deepStrictEqual(scopesOf("#+begin_quote\nwords\n#+end_quote", "words"), [
      "meta.block.quote.org",
      "markup.quote.org",
    ]);
  });

  test("marks comma escapes in literal blocks", () => {
    assert.strictEqual(scopeOf("#+begin_example\n,* not a heading\n#+end_example", ","), "constant.character.escape.org");
    assert.strictEqual(scopeOf("#+begin_src org\n,#+begin_quote\n#+end_src", ","), "constant.character.escape.org");
    assert.deepStrictEqual(scopesOf("#+begin_example\na, b\n#+end_example", "a, b"), [
      "meta.block.example.org",
      "markup.raw.block.org",
    ]);
  });

  test("starts a block right after paragraph text", () => {
    assert.deepStrictEqual(scopesOf("paragraph\n#+begin_example\n*raw*\n#+end_example", "*raw*"), [
      "meta.block.example.org",
      "markup.raw.block.org",
    ]);
  });

  test("ends a block at its own end line or the next headline", () => {
    const nested = "#+begin_example\n#+end_src\nstill *raw*\n#+end_example\n*bold*";
    assert.deepStrictEqual(scopesOf(nested, "still *raw*"), ["meta.block.example.org", "markup.raw.block.org"]);
    assert.deepStrictEqual(scopesOf(nested, "bold"), ["markup.bold.org"]);
    ["example", "src", "quote", "export"].forEach((name) =>
      assert.deepStrictEqual(scopesOf(`#+begin_${name}\ntext\n* Heading`, "Heading"), ["markup.heading.1.org"], name),
    );
  });

  test("scopes dynamic blocks", () => {
    const block = "#+BEGIN: clocktable :maxlevel 2\n| a |\n#+END:\nafter";
    assert.strictEqual(scopeOf(block, "#+BEGIN:"), "keyword.control.block.org");
    assert.strictEqual(scopeOf(block, "clocktable"), "entity.name.function.dynamic-block.org");
    assert.deepStrictEqual(scopesOf(block, " a "), ["meta.block.dynamic.org", "markup.table.org"]);
    assert.strictEqual(scopeOf(block, "#+END:"), "keyword.control.block.org");
    assert.deepStrictEqual(scopesOf(block, "after"), []);
  });

  test("needs the block keyword at the start of the line", () => {
    assert.ok(isPlain("text #+begin_example"));
    assert.ok(isPlain("#+begin_"));
  });
});

suite("grammar: other inline objects", () => {
  test("scopes footnotes, macros, targets, snippets and inline source", () => {
    assert.strictEqual(scopeOf("text[fn:1] more", "[fn:1]"), "markup.underline.link.footnote.org");
    assert.strictEqual(scopeOf("[fn:note] The definition", "[fn:note]"), "markup.underline.link.footnote.org");
    assert.strictEqual(scopeOf("a {{{title}}} b", "{{{title}}}"), "support.function.macro.org");
    assert.strictEqual(scopeOf("a <<anchor>> b", "<<anchor>>"), "entity.name.label.target.org");
    assert.strictEqual(scopeOf("a <<<radio>>> b", "<<<radio>>>"), "entity.name.label.radio-target.org");
    assert.strictEqual(scopeOf("a @@html:<b>@@ b", "@@html:<b>@@"), "markup.inline.raw.export-snippet.org");
    assert.strictEqual(scopeOf("a src_python{1+1} b", "src_python{1+1}"), "markup.inline.raw.src.org");
  });
});
