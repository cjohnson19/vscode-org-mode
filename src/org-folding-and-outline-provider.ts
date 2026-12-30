import {
  DocumentSymbol,
  DocumentSymbolProvider,
  FoldingRange,
  FoldingRangeProvider,
  Range,
  SymbolKind,
  TextDocument,
} from "vscode";
import { foldingRanges } from "./core/folding";
import { OutlineSymbol, outlineSymbols } from "./core/outline";
import { rangesWithRuns } from "./core/sparse-folds";
import { parsedDocument } from "./org-document";
import { onDidChangeSparseView, sparseRuns } from "./sparse-view";

const SYMBOL_KINDS: Record<OutlineSymbol["kind"], SymbolKind> = {
  heading: SymbolKind.Constant,
  block: SymbolKind.Number,
};

const documentSymbol = (
  document: TextDocument,
  symbol: OutlineSymbol,
): DocumentSymbol => {
  const result = new DocumentSymbol(
    symbol.name,
    symbol.detail,
    SYMBOL_KINDS[symbol.kind],
    new Range(
      document.positionAt(symbol.begin),
      document.positionAt(symbol.end),
    ),
    new Range(
      document.positionAt(symbol.nameBegin),
      document.positionAt(symbol.nameEnd),
    ),
  );
  result.children = symbol.children.map((child) =>
    documentSymbol(document, child),
  );
  return result;
};

export class OrgFoldingAndOutlineProvider
  implements FoldingRangeProvider, DocumentSymbolProvider
{
  public readonly onDidChangeFoldingRanges = onDidChangeSparseView;

  public provideFoldingRanges(document: TextDocument): FoldingRange[] {
    const { src, tree } = parsedDocument(document);
    return rangesWithRuns(foldingRanges(src, tree), sparseRuns(document)).map(
      ({ start, end }) => new FoldingRange(start, end),
    );
  }

  public provideDocumentSymbols(document: TextDocument): DocumentSymbol[] {
    const { src, tree } = parsedDocument(document);
    return outlineSymbols(src, tree).map((symbol) =>
      documentSymbol(document, symbol),
    );
  }
}
