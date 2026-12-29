import { lastTextLine } from "../element-lines";
import { OrgElement } from "../element-types";
import { lineAt } from "../source";
import { flattenElements } from "../traverse";
import {
  BabelDocument,
  elementName,
  inSkippedHeading,
  preservesIndentation,
  rawBody,
  removeIndentation,
  unescapeCode,
} from "./blocks";
import { Param, paramText, varAssignments } from "./header-args";
import { tableToLisp } from "./table";
import {
  BabelValue,
  HLINE,
  isHline,
  isList,
  lispNumber,
  readCell,
  readLispData,
} from "./values";

export interface Variable {
  name: string;
  value: BabelValue;
}

/** A `:var` the port cannot give a value: Lisp to evaluate, a block to run, a missing name. */
export class VariableError extends Error {}

const elementLines = (doc: BabelDocument, element: OrgElement): string[] =>
  doc.src.lines.slice(
    lineAt(doc.src, element.postAffiliated),
    lastTextLine(doc.src, element) + 1,
  );

/** `org-list-to-lisp` for one item: its text up to any nested list, bullet and indentation gone. */
const itemText = (doc: BabelDocument, item: OrgElement): string => {
  const { src } = doc;
  const first = lineAt(src, item.begin);
  const nested = item.children.find((child) => child.type === "plain-list");
  const end = nested ? lineAt(src, nested.begin) : lastTextLine(src, item) + 1;
  const [head, ...rest] = src.lines.slice(first, end);
  const bullet = /^[ \t]*\S+[ \t]*/.exec(head)?.[0] ?? "";
  return removeIndentation(
    [" ".repeat(bullet.length) + head.slice(bullet.length), ...rest].join("\n"),
  );
};

/** `org-babel-read-element` for the kinds of named data a variable can point at. */
const elementValue = (
  doc: BabelDocument,
  element: OrgElement,
  ref: string,
): BabelValue => {
  switch (element.type) {
    case "table":
      return tableToLisp(elementLines(doc, element)).map((row) =>
        isHline(row) ? HLINE : row.map(readCell),
      );
    case "plain-list":
      return element.children.map((item) => readCell(itemText(doc, item)));
    case "fixed-width": {
      const text = elementLines(doc, element)
        .map((line) => line.replace(/^[ \t]*: ?/, ""))
        .join("\n")
        .trim();
      return lispNumber(text) ?? text;
    }
    case "example-block":
    case "export-block": {
      const body = rawBody(doc.src, element);
      const value = body === "" ? "" : `${unescapeCode(body)}\n`;
      return preservesIndentation(doc, element) ? value : removeIndentation(value);
    }
    case "paragraph":
      return `${elementLines(doc, element).join("\n")}\n`;
    case "src-block":
      throw new VariableError(
        `Reference "${ref}" names a source block; running one block for another is not supported`,
      );
    default:
      throw new VariableError(`Reference "${ref}" names a ${element.type}, which cannot be read`);
  }
};

/** `org-babel-ref-resolve` for plain names: the value of the element `#+NAME:`d `ref`. */
export const resolveReference = (doc: BabelDocument, ref: string): BabelValue => {
  if (/[[(]/.test(ref)) {
    throw new VariableError(
      `Reference "${ref}" uses an index or arguments, which are not supported`,
    );
  }
  const element = flattenElements(doc.tree).find(
    (candidate) =>
      candidate.postAffiliated > candidate.begin &&
      elementName(doc.src, candidate) === ref &&
      !inSkippedHeading(doc, candidate.begin),
  );
  if (element === undefined) {
    throw new VariableError(`Reference "${ref}" not found in this buffer`);
  }
  return elementValue(doc, element, ref);
};

/** `org-babel-ref-parse`: a literal number, string or quoted list, else a named element. */
const variableOf = (doc: BabelDocument, assignment: string): Variable => {
  const split = assignment.indexOf("=");
  const name = assignment.slice(0, split).trim();
  const ref = assignment.slice(split + 1).trim();
  const number = lispNumber(ref);
  if (number !== null) return { name, value: number };
  if (/^['`]/.test(ref)) {
    const data = readLispData(ref);
    if (data === undefined) {
      throw new VariableError(`Cannot read the Lisp value of variable "${name}"`);
    }
    return { name, value: data };
  }
  if (/^[([]/.test(ref)) {
    throw new VariableError(
      `Variable "${name}" is set by a Lisp expression, which cannot be evaluated outside Emacs`,
    );
  }
  if (ref.startsWith('"') && ref.endsWith('"') && ref.length >= 2) {
    return { name, value: readLispData(ref) as string };
  }
  return { name, value: resolveReference(doc, ref) };
};

type Rows = BabelValue[];

const hasAutoColumnNames = (rows: Rows): boolean =>
  rows.length > 1 &&
  !isHline(rows[0]) &&
  isHline(rows[1]) &&
  !rows.slice(2).some(isHline);

/** `org-babel-get-colnames`: the table less its header, and the header. */
const splitColumnNames = (rows: Rows): { rows: Rows; names: BabelValue } => {
  const body = rows.slice(rows.findIndex((row) => !isHline(row)));
  return { rows: body.slice(isHline(body[1]) ? 2 : 1), names: body[0] };
};

export interface Variables {
  variables: Variable[];
  /** The header row taken off each table variable, by variable name. */
  columnNames: Record<string, BabelValue>;
}

/**
 * `org-babel-process-params` for `:var`: values resolved, then tables
 * disassembled: header rows come off as `:colnames` says, and rules go
 * unless `:hlines yes` keeps them.
 */
export const resolveVariables = (
  doc: BabelDocument,
  params: Param[],
): Variables => {
  const colnames = paramText(params, "colnames");
  const hlines = paramText(params, "hlines");
  return varAssignments(params)
    .filter((assignment) => assignment.includes("="))
    .map((assignment) => variableOf(doc, assignment))
    .reduce<Variables>(
      (acc, { name, value }) => {
        if (!isList(value)) {
          return { ...acc, variables: [...acc.variables, { name, value }] };
        }
        const takesNames =
          colnames !== "no" && (colnames !== null || hasAutoColumnNames(value));
        const split = takesNames ? splitColumnNames(value) : null;
        const rows = split ? split.rows : value;
        const kept = hlines !== null && hlines !== "yes" ? rows.filter((row) => !isHline(row)) : rows;
        return {
          variables: [...acc.variables, { name, value: kept }],
          columnNames: split
            ? { ...acc.columnNames, [name]: split.names }
            : acc.columnNames,
        };
      },
      { variables: [], columnNames: {} },
    );
};

/**
 * `org-babel-reassemble-table`: with `:colnames` set, a table result gets
 * back the header row that came off the last table variable. Headers taken
 * off because the table had a rule under its first row stay off.
 */
export const withColumnNames = (
  result: BabelValue,
  params: Param[],
  columnNames: Record<string, BabelValue>,
): BabelValue => {
  const names = Object.values(columnNames).slice(-1)[0];
  if (
    paramText(params, "colnames") === null ||
    names === undefined ||
    !isList(names) ||
    !isList(result) ||
    !isList(result[0]) ||
    result[0].length !== names.length
  ) {
    return result;
  }
  return [names, HLINE, ...result];
};
