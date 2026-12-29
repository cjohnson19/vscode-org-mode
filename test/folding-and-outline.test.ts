import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { Headline } from "../src/core/element-types";
import { foldingRanges } from "../src/core/folding";
import { OutlineSymbol, outlineSymbols } from "../src/core/outline";
import { parsedDocument } from "../src/org-document";

// Compiled tests run from out/test; the fixtures stay in the source tree.
const fixtureDir = path.resolve(__dirname, "../../test/fixtures/org-element");

async function openOrgText(content: string): Promise<vscode.TextDocument> {
  await vscode.extensions.getExtension("vscode-org-mode.org-mode")!.activate();
  return vscode.workspace.openTextDocument({ language: "org", content });
}

const openOrgDoc = (...lines: string[]): Promise<vscode.TextDocument> =>
  openOrgText(lines.join("\n") + "\n");

const providedFolds = async (document: vscode.TextDocument) =>
  (
    await vscode.commands.executeCommand<vscode.FoldingRange[]>(
      "vscode.executeFoldingRangeProvider",
      document.uri,
    )
  ).map(({ start, end }) => [start, end]);

const providedSymbols = (document: vscode.TextDocument) =>
  vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
    "vscode.executeDocumentSymbolProvider",
    document.uri,
  );

const names = (
  symbols: readonly (OutlineSymbol | vscode.DocumentSymbol)[],
): string[] =>
  symbols.flatMap((symbol) => [symbol.name, ...names(symbol.children)]);

const corners = ({ start, end }: vscode.Range): number[] => [
  start.line,
  start.character,
  end.line,
  end.character,
];

const DOCUMENT = [
  "* TODO Plan :work:",
  ":PROPERTIES:",
  ":ID: x",
  ":END:",
  "- item",
  "  more",
  "#+begin_src sh",
  "echo",
  "#+end_src",
  "",
  "",
  "** Child",
  "text",
  "* Later",
];

suite("Folding and outline provider", () => {
  test("folds subtrees, drawers, list items and blocks", async () => {
    const document = await openOrgDoc(...DOCUMENT);
    assert.deepStrictEqual(await providedFolds(document), [
      [0, 12],
      [1, 3],
      [4, 5],
      [6, 8],
      [11, 12],
    ]);
  });

  test("outlines headings as a tree with their blocks", async () => {
    const document = await openOrgDoc(...DOCUMENT);
    const symbols = await providedSymbols(document);
    const [plan, later] = symbols;
    const [block, child] = plan.children;

    assert.deepStrictEqual(
      [plan, block, child, later].map(({ name, detail, kind }) => [
        name,
        detail,
        kind,
      ]),
      [
        ["Plan", "TODO :work:", vscode.SymbolKind.Constant],
        ["src sh", "", vscode.SymbolKind.Number],
        ["Child", "", vscode.SymbolKind.Constant],
        ["Later", "", vscode.SymbolKind.Constant],
      ],
    );
    assert.strictEqual(symbols.length, 2);
    assert.strictEqual(plan.children.length, 2);

    assert.deepStrictEqual(corners(plan.range), [0, 0, 12, 4]);
    assert.deepStrictEqual(corners(plan.selectionRange), [0, 0, 0, 18]);
    assert.deepStrictEqual(corners(block.range), [6, 0, 8, 9]);
    assert.deepStrictEqual(corners(child.range), [11, 0, 12, 4]);
    assert.deepStrictEqual(corners(later.range), [13, 0, 14, 0]);
  });

  test("parses a document once per version and keyword setting", async () => {
    const document = await openOrgDoc("* WAIT for a reply");
    const todoKeyword = (): string | null =>
      (parsedDocument(document).tree.children[0] as Headline).todoKeyword;
    const settings = vscode.workspace.getConfiguration("org");

    assert.strictEqual(parsedDocument(document), parsedDocument(document));
    assert.strictEqual(todoKeyword(), null);
    await settings.update(
      "todoKeywords",
      ["TODO", "WAIT", "DONE"],
      vscode.ConfigurationTarget.Global,
    );
    try {
      assert.strictEqual(todoKeyword(), "WAIT");
    } finally {
      await settings.update(
        "todoKeywords",
        undefined,
        vscode.ConfigurationTarget.Global,
      );
    }
  });
});

// VS Code drops a provider's whole answer when it rejects one entry, such as
// a symbol with an empty name, so check it takes everything the fixtures hold.
suite("Folding and outline provider on the parser fixtures", () => {
  fs.readdirSync(fixtureDir)
    .filter((name) => name.endsWith(".org"))
    .forEach((name) =>
      test(name, async () => {
        const text = fs.readFileSync(path.join(fixtureDir, name), "utf8");
        const document = await openOrgText(text);
        const { src, tree } = parsedDocument(document);
        // VS Code keeps the first of the ranges that start on one line.
        const starts = new Set<number>();
        const folds = foldingRanges(src, tree)
          .filter(({ start }) => !starts.has(start) && starts.add(start))
          .map(({ start, end }) => [start, end]);

        assert.deepStrictEqual(await providedFolds(document), folds);
        assert.deepStrictEqual(
          names((await providedSymbols(document)) ?? []),
          names(outlineSymbols(src, tree)),
        );
      }),
    );
});
