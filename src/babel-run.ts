import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { BabelDocument, BlockInfo } from "./core/babel/blocks";
import {
  Finished,
  abortedMessage,
  confirmationPrompt,
  disabledMessage,
  evaluationPolicy,
  finishExecution,
  prepareExecution,
  resultValue,
} from "./core/babel/execute";
import { Environment, ExecutionPlan } from "./core/babel/languages";
import { BabelValue } from "./core/babel/values";

/** What a finished program left behind. */
export interface RunOutput {
  /** The result: the plan's result file when it names one, else standard output. */
  result: string;
  stderr: string;
  /** The exit code; null when the program was killed or could not start. */
  exitCode: number | null;
}

/** The part of running a block that needs the machine, so tests can stand in for it. */
export interface BabelHost {
  environment: Environment;
  /** Asks the user whether a block may run; `org-confirm-babel-evaluate`. */
  confirm(prompt: string): Promise<boolean>;
  run(plan: ExecutionPlan, directory: string): Promise<RunOutput>;
}

/** `org-babel-temporary-directory`, made when first needed and removed with `dispose`. */
export class TemporaryDirectory {
  private directory: string | undefined;
  private count = 0;

  path(): string {
    if (this.directory === undefined || !fs.existsSync(this.directory)) {
      this.directory = fs.mkdtempSync(path.join(os.tmpdir(), "babel-"));
    }
    return this.directory;
  }

  file(prefix: string): string {
    this.count += 1;
    return path.join(this.path(), `${prefix}${process.pid}-${this.count}`);
  }

  dispose(): void {
    if (this.directory !== undefined) {
      fs.rmSync(this.directory, { recursive: true, force: true });
      this.directory = undefined;
    }
  }
}

const readIfPresent = (file: string): string =>
  fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";

/**
 * `org-babel-eval`: writes the plan's files, runs its command through the
 * system shell in `directory` with the plan's text on standard input, and
 * gives back what the program printed or left in its result file.
 */
export function runPlan(plan: ExecutionPlan, directory: string): Promise<RunOutput> {
  plan.files.forEach(({ path: file, text, executable }) =>
    fs.writeFileSync(file, text, { mode: executable ? 0o755 : 0o644 }),
  );
  return new Promise((resolve) => {
    const child = spawn(plan.command, { cwd: directory, shell: true });
    const chunks: { stdout: Buffer[]; stderr: Buffer[] } = { stdout: [], stderr: [] };
    const finish = (exitCode: number | null, failure = "") => {
      const stdout = Buffer.concat(chunks.stdout).toString("utf8");
      resolve({
        result: plan.resultFile === null ? stdout : readIfPresent(plan.resultFile),
        stderr: Buffer.concat(chunks.stderr).toString("utf8") + failure,
        exitCode,
      });
    };
    child.stdout.on("data", (chunk: Buffer) => chunks.stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => chunks.stderr.push(chunk));
    child.on("error", (error) => finish(null, `${error.message}\n`));
    child.on("close", (code) => finish(code));
    child.stdin.on("error", () => undefined);
    child.stdin.end(plan.stdin);
  });
}

/** A host that runs blocks on this machine, asking with `confirm` first. */
export const nodeHost = (
  temporary: TemporaryDirectory,
  confirm: (prompt: string) => Promise<boolean>,
): BabelHost => ({
  environment: {
    tempFile: (prefix) => temporary.file(prefix),
    shell: process.env.SHELL || "/bin/sh",
  },
  confirm,
  run: runPlan,
});

export type Evaluation =
  | { outcome: "disabled" | "aborted"; message: string }
  | {
      outcome: "ran";
      value: BabelValue;
      output: RunOutput;
      /** The directory the block ran in: `:dir`, else the Org file's. */
      directory: string;
    };

const expandHome = (directory: string): string =>
  directory === "~" || directory.startsWith("~/")
    ? path.join(os.homedir(), directory.slice(1))
    : directory;

/**
 * `org-babel-execute-src-block` up to the result: runs the block only when
 * `:eval` and the confirmation setting allow it, asking through the host
 * when they say to ask. Throws for a block the port cannot run.
 */
export async function evaluateBlock(
  doc: BabelDocument,
  info: BlockInfo,
  host: BabelHost,
  orgDirectory: string,
): Promise<Evaluation> {
  const policy = evaluationPolicy(doc, info);
  if (policy === "never") return { outcome: "disabled", message: disabledMessage(info) };
  if (policy === "query" && !(await host.confirm(confirmationPrompt(info)))) {
    return { outcome: "aborted", message: abortedMessage(info) };
  }
  const prepared = prepareExecution(doc, info, host.environment);
  const directory =
    prepared.directory === null
      ? orgDirectory
      : path.resolve(orgDirectory, expandHome(prepared.directory));
  if (prepared.makeDirectory) fs.mkdirSync(directory, { recursive: true });
  const output = await host.run(prepared.plan, directory);
  return {
    outcome: "ran",
    value: resultValue(prepared, info, output.result),
    output,
    directory,
  };
}

/**
 * The end of `org-babel-execute-src-block` for a value from `evaluateBlock`:
 * writes the `:file` of a file result and gives the changes that insert the
 * result into `doc`, which may have been edited since the block started.
 */
export function insertEvaluation(
  doc: BabelDocument,
  info: BlockInfo,
  value: BabelValue,
  directory: string,
  orgDirectory: string,
): Finished {
  const linkPath = (file: string): string =>
    path.resolve(directory) === path.resolve(orgDirectory)
      ? file
      : path.relative(orgDirectory, path.resolve(directory, file));
  const finished = finishExecution(doc, info, value, linkPath);
  if (finished.file !== null) {
    fs.writeFileSync(path.resolve(directory, finished.file.path), finished.file.text);
  }
  return finished;
}

/** `org-babel-eval-error-notify`: what to say about a run that failed or wrote errors. */
export const failureOf = (output: RunOutput): string | null => {
  if (output.exitCode === null) return "Babel evaluation exited abnormally";
  return output.exitCode !== 0 || output.stderr !== ""
    ? `Babel evaluation exited with code ${output.exitCode}`
    : null;
};
