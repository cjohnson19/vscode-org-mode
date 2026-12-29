import { TextChange } from "../edit";
import { BabelDocument, BlockInfo } from "./blocks";
import { hasParam, paramText, resultParams, resultType } from "./header-args";
import {
  Environment,
  ExecutionPlan,
  languageOf,
  programOf,
  shellText,
} from "./languages";
import { expandNoweb, nowebAllowed } from "./noweb";
import { insertResult } from "./results";
import { BabelValue, isList } from "./values";
import { resolveReference, resolveVariables, withColumnNames } from "./vars";

/** Something that keeps a block from running, worded for the user. */
export class BabelError extends Error {}

export type EvaluationPolicy = "never" | "query" | "run";

/**
 * `org-babel-check-confirm-evaluate`: `:eval no` and `never` forbid a block,
 * `:eval query` and the `org.babel.confirmEvaluate` setting ask first.
 */
export const evaluationPolicy = (
  doc: BabelDocument,
  info: BlockInfo,
): EvaluationPolicy => {
  const evaluate =
    paramText(info.params, "eval") ?? (hasParam(info.params, "noeval") ? "no" : null);
  if (evaluate === "no" || evaluate === "never") return "never";
  return evaluate === "query" || doc.config.get("babel.confirmEvaluate", true)
    ? "query"
    : "run";
};

const described = (info: BlockInfo): string =>
  `${info.language} code block${info.name === null ? " " : ` (${info.name}) `}`;

export const confirmationPrompt = (info: BlockInfo): string =>
  `Evaluate this ${described(info)}on your system? `;

export const disabledMessage = (info: BlockInfo): string =>
  `Evaluation of this ${described(info)}is disabled.`;

export const abortedMessage = (info: BlockInfo): string =>
  `Evaluation of this ${described(info)}is aborted.`;

/** `org-src-coderef-regexp` with the default label format. */
const CODEREF = /[ \t]*\(ref:[-a-zA-Z0-9_][-a-zA-Z0-9_ ]*\)[ \t]*$/gm;

export const removeCoderefs = (body: string): string => body.replace(CODEREF, "");

/** `org-babel--expand-body`: noweb references expanded and code references removed. */
export const evaluatedBody = (doc: BabelDocument, info: BlockInfo): string =>
  removeCoderefs(
    nowebAllowed(info.params, "eval") ? expandNoweb(doc, info) : info.body,
  );

export interface Prepared {
  plan: ExecutionPlan;
  /** `:dir`, to run the block in; null for the directory of the Org file. */
  directory: string | null;
  /** Whether `:mkdirp` asks for that directory to be made. */
  makeDirectory: boolean;
  columnNames: Record<string, BabelValue>;
}

/**
 * What `org-babel-execute-src-block` does before the language takes over:
 * the body expanded, the variables resolved, the plan for the block's
 * language. Throws a `BabelError` for what the port cannot run.
 */
export const prepareExecution = (
  doc: BabelDocument,
  info: BlockInfo,
  environment: Environment,
): Prepared => {
  const { params, language } = info;
  if (language === null) {
    throw new BabelError("This code block has no language, so it cannot be run");
  }
  const commands = doc.config.get<Record<string, string>>("babel.commands", {});
  const backend = languageOf(language, commands);
  if (backend === null) {
    throw new BabelError(`No org-babel-execute function for ${language}!`);
  }
  if ((paramText(params, "session") ?? "none") !== "none") {
    throw new BabelError("Sessions are not supported; remove :session to run this block");
  }
  if (hasParam(params, "post")) {
    throw new BabelError("The :post header argument is not supported");
  }
  const { variables, columnNames } = resolveVariables(doc, params);
  const stdin = paramText(params, "stdin");
  const directory = paramText(params, "dir");
  return {
    plan: backend.plan({
      body: evaluatedBody(doc, info),
      params,
      variables,
      program: programOf(language, backend, params, commands, environment.shell),
      stdin: stdin === null ? null : shellText(resolveReference(doc, stdin), "\t", null),
      environment,
    }),
    directory,
    makeDirectory:
      directory !== null && !["no", "nil", null].includes(paramText(params, "mkdirp")),
    columnNames,
  };
};

/** The value of a finished run: what the program wrote, read as its language reads it. */
export const resultValue = (
  prepared: Prepared,
  info: BlockInfo,
  raw: string,
): BabelValue => {
  const words = resultParams(info.params);
  const value = withColumnNames(prepared.plan.read(raw), info.params, prepared.columnNames);
  const tabular = words.includes("vector") || words.includes("table");
  return resultType(info.params) === "value" && tabular && !isList(value) && value !== null
    ? [[value]]
    : value;
};

export interface Finished {
  changes: TextChange[];
  message: string;
  /** For `:results file`: the file named by `:file` and what to write to it. */
  file: { path: string; text: string } | null;
}

/**
 * The end of `org-babel-execute-src-block`: with `:results file` the value
 * goes to `:file` and a link to it is the result; `:results none` inserts
 * nothing. `linkPath` gives the path to write in the link for `:file`.
 */
export const finishExecution = (
  doc: BabelDocument,
  info: BlockInfo,
  value: BabelValue,
  linkPath: (file: string) => string = (file) => file,
): Finished => {
  const words = resultParams(info.params);
  const path = words.includes("file") ? paramText(info.params, "file") : null;
  const written =
    path !== null && value !== null && !words.includes("link") && !words.includes("graphics")
      ? { path, text: shellText(value, paramText(info.params, "sep") ?? "\t", null) }
      : null;
  if (words.includes("none")) {
    return { changes: [], message: "result silenced", file: written };
  }
  const result = path === null ? value : linkPath(path);
  return { ...insertResult(doc, info, result, words), file: written };
};
