import * as assert from "assert";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  BabelHost,
  TemporaryDirectory,
  evaluateBlock,
  failureOf,
  insertEvaluation,
  nodeHost,
} from "../../src/babel-run";
import { blockInfo, srcBlockAt } from "../../src/core/babel/blocks";
import { prepareExecution } from "../../src/core/babel/execute";
import { applyChanges, configOf, createContext, shiftOffset } from "../../src/core/edit";
import { documentOf } from "./support/babel";
import { OracleCase, mark, oracleCases, unmark } from "./support/oracle";

const present = (program: string): boolean =>
  spawnSync("sh", ["-c", `command -v ${program}`]).status === 0;

const temporary = new TemporaryDirectory();
const allow = async () => true;
const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "babel-test-"));

const NO_CONFIRMATION = { "babel.confirmEvaluate": false };

const blockAt = (input: string, config: Record<string, unknown> = NO_CONFIRMATION) => {
  const { text, cursor, selection } = unmark(input);
  const ctx = createContext(text, { cursor, selection, config: configOf(config) });
  const doc = documentOf(ctx);
  const block = srcBlockAt(ctx.src, ctx.tree, cursor);
  assert.ok(block, "no source block at the cursor");
  return { text, cursor, doc, info: blockInfo(doc, block) };
};

/** Runs the block at the cursor and gives the text with its result inserted, cursor marked. */
const executed = async (
  input: string,
  host: BabelHost,
  config?: Record<string, unknown>,
): Promise<{ output: string; outcome: string; message: string }> => {
  const { text, cursor, doc, info } = blockAt(input, config);
  const evaluation = await evaluateBlock(doc, info, host, workDirectory);
  if (evaluation.outcome !== "ran") {
    return { output: mark(text, cursor), ...evaluation };
  }
  const finished = insertEvaluation(
    doc,
    info,
    evaluation.value,
    evaluation.directory,
    workDirectory,
  );
  return {
    output: mark(applyChanges(text, finished.changes), shiftOffset(finished.changes, cursor)),
    outcome: "ran",
    message: failureOf(evaluation.output) ?? finished.message,
  };
};

suite("Babel execution agrees with Emacs", function () {
  this.timeout(20000);

  suiteTeardown(() => {
    temporary.dispose();
    fs.rmSync(workDirectory, { recursive: true, force: true });
  });

  oracleCases("babel-execute").forEach((entry: OracleCase) =>
    test(entry.name, async function () {
      const program = String(entry.args?.[0]);
      if (!present(program)) return this.skip();
      const { output } = await executed(entry.input, nodeHost(temporary, allow));
      if (entry.differs) {
        assert.notStrictEqual(output, entry.output, "now agrees with Emacs: drop `differs`");
      } else {
        assert.strictEqual(output, entry.output);
      }
    }),
  );
});

suite("Babel evaluation is confirmed first", () => {
  const BLOCK = "#+begin_src sh\n‸echo hi\n#+end_src\n";
  const NAMED = "#+NAME: greet\n#+begin_src sh :eval query\n‸echo hi\n#+end_src\n";

  /** A host that records what it was asked and what it ran, and prints "ran". */
  const recording = (answer: boolean) => {
    const asked: string[] = [];
    const commands: string[] = [];
    const host: BabelHost = {
      environment: { tempFile: (prefix) => `/tmp/${prefix}x`, shell: "/bin/sh" },
      confirm: async (prompt) => {
        asked.push(prompt);
        return answer;
      },
      run: async (plan) => {
        commands.push(plan.command);
        return { result: "ran\n", stderr: "", exitCode: 0 };
      },
    };
    return { host, asked, commands };
  };

  test("asks by default and runs on yes", async () => {
    const { host, asked, commands } = recording(true);
    const { output } = await executed(BLOCK, host, {});
    assert.deepStrictEqual(asked, ["Evaluate this sh code block on your system? "]);
    assert.deepStrictEqual(commands, ["sh"]);
    assert.strictEqual(output, `${BLOCK}\n#+RESULTS:\n: ran\n`);
  });

  test("does not run when the answer is no", async () => {
    const { host, commands } = recording(false);
    const { output, outcome, message } = await executed(BLOCK, host, {});
    assert.deepStrictEqual(commands, []);
    assert.strictEqual(outcome, "aborted");
    assert.strictEqual(message, "Evaluation of this sh code block is aborted.");
    assert.strictEqual(output, BLOCK);
  });

  test("runs without asking when the setting is off", async () => {
    const { host, asked, commands } = recording(false);
    await executed(BLOCK, host, NO_CONFIRMATION);
    assert.deepStrictEqual(asked, []);
    assert.deepStrictEqual(commands, ["sh"]);
  });

  test(":eval query asks even when the setting is off, naming the block", async () => {
    const { host, asked, commands } = recording(false);
    const { message } = await executed(NAMED, host, NO_CONFIRMATION);
    assert.deepStrictEqual(asked, ["Evaluate this sh code block (greet) on your system? "]);
    assert.deepStrictEqual(commands, []);
    assert.strictEqual(message, "Evaluation of this sh code block (greet) is aborted.");
  });

  ["no", "never"].forEach((value) =>
    test(`:eval ${value} never runs or asks`, async () => {
      const { host, asked, commands } = recording(true);
      const { outcome, message } = await executed(
        `#+begin_src sh :eval ${value}\n‸echo hi\n#+end_src\n`,
        host,
        NO_CONFIRMATION,
      );
      assert.deepStrictEqual([asked, commands], [[], []]);
      assert.strictEqual(outcome, "disabled");
      assert.strictEqual(message, "Evaluation of this sh code block is disabled.");
    }),
  );

  test(":noeval counts as :eval no", async () => {
    const { host, commands } = recording(true);
    const { outcome } = await executed(
      "#+begin_src sh :noeval\n‸echo hi\n#+end_src\n",
      host,
      NO_CONFIRMATION,
    );
    assert.deepStrictEqual(commands, []);
    assert.strictEqual(outcome, "disabled");
  });

  test("a file property can forbid evaluation", async () => {
    const { host, commands } = recording(true);
    const { outcome } = await executed(
      `#+PROPERTY: header-args :eval never\n\n${BLOCK}`,
      host,
      NO_CONFIRMATION,
    );
    assert.deepStrictEqual(commands, []);
    assert.strictEqual(outcome, "disabled");
  });
});

suite("Babel execution plans", () => {
  const environment = { tempFile: (prefix: string) => `/tmp/babel/${prefix}1`, shell: "/bin/zsh" };
  const planOf = (input: string, config?: Record<string, unknown>) => {
    const { doc, info } = blockAt(input, config);
    return prepareExecution(doc, info, environment);
  };
  const failure = (input: string): string => {
    try {
      planOf(input);
    } catch (error) {
      return (error as Error).message;
    }
    return "";
  };

  test("a shell block runs in the user's shell", () =>
    assert.strictEqual(planOf("#+begin_src shell\n‸echo hi\n#+end_src\n").plan.command, "/bin/zsh"));

  test("the commands setting names the program", () => {
    const config = { "babel.commands": { python: "/opt/python", lua: "lua -" } };
    assert.strictEqual(
      planOf("#+begin_src python\n‸return 1\n#+end_src\n", config).plan.command,
      "/opt/python",
    );
    const lua = planOf("#+begin_src lua\n‸print(1)\n#+end_src\n", config).plan;
    assert.deepStrictEqual([lua.command, lua.stdin], ["lua -", "print(1)\n"]);
  });

  test("a header argument names the program for one block", () => {
    const python = planOf("#+begin_src python :python python3.12\n‸return 1\n#+end_src\n");
    const js = planOf("#+begin_src js :cmd deno\n‸return 1\n#+end_src\n");
    assert.strictEqual(python.plan.command, "python3.12");
    assert.strictEqual(js.plan.command, "deno '/tmp/babel/js-script-1'");
  });

  test(":dir and :mkdirp", () => {
    const prepared = planOf("#+begin_src sh :dir build/out :mkdirp yes\n‸pwd\n#+end_src\n");
    assert.deepStrictEqual([prepared.directory, prepared.makeDirectory], ["build/out", true]);
    assert.strictEqual(planOf("#+begin_src sh :dir /tmp\n‸pwd\n#+end_src\n").makeDirectory, false);
  });

  test("ruby value wrapper", () => {
    const { plan } = planOf("#+begin_src ruby :var x=2\n‸x * 2\n#+end_src\n");
    assert.strictEqual(plan.command, "ruby");
    assert.strictEqual(plan.resultFile, "/tmp/babel/ruby-1");
    assert.strictEqual(
      plan.stdin,
      "\ndef main()\nx=2\nx * 2\nend\nresults = main()\n" +
        "File.open('/tmp/babel/ruby-1', 'w'){ |f| f.write((results.class == String) ? results : results.inspect) }\n\n",
    );
    assert.deepStrictEqual(plan.read("[[1, \"a\"], nil]"), [[{ number: "1" }, "a"], { hline: true }]);
  });

  test("perl output goes through standard input and tab-separated results", () => {
    const { plan } = planOf("#+begin_src perl :results output :var n=3\n‸print $n;\n#+end_src\n");
    assert.deepStrictEqual([plan.command, plan.stdin], ["perl", "my $n=q(3);\n\nprint $n;\n"]);
    const table = planOf("#+begin_src perl\n‸[[1, 2]]\n#+end_src\n").plan;
    assert.deepStrictEqual(table.read("a b\tc\n1\t2\n"), [
      ["a b", "c"],
      [{ number: "1" }, { number: "2" }],
    ]);
  });

  test("what the port cannot run is refused with a reason", () => {
    assert.strictEqual(
      failure("#+begin_src cobol\n‸x\n#+end_src\n"),
      "No org-babel-execute function for cobol!",
    );
    assert.match(failure("#+begin_src sh :session one\n‸x\n#+end_src\n"), /Sessions are not supported/);
    assert.match(failure("#+begin_src sh :var x=(+ 1 2)\n‸x\n#+end_src\n"), /Lisp expression/);
    assert.match(failure("#+begin_src sh :var x=missing\n‸x\n#+end_src\n"), /not found/);
    assert.match(failure("#+begin_src sh :var x=t[0]\n‸x\n#+end_src\n"), /index/);
    assert.match(failure("#+begin_src sh :post f(*this*)\n‸x\n#+end_src\n"), /:post/);
    assert.match(failure("#+begin_src\n‸x\n#+end_src\n"), /no language/);
  });
});
