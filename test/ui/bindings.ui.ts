import * as assert from "assert";
import { FIXTURES, Fixture, contextIn, contextOf, enter } from "./fixtures";
import { Binding, bindings } from "./manifest";
import { workbench } from "./session";
import { KeyContext, holds, testsOf, valueIn } from "./when";

interface Case {
  key: string;
  fixture: Fixture;
  context: KeyContext;
  /** The binding VS Code should run: the last of the key's whose when clause holds. */
  expected: Binding | undefined;
}

const PLACES = FIXTURES.map((fixture) => ({ fixture, context: contextOf(fixture) }));

/**
 * One case for every way the fixtures answer the tests that the when clauses
 * of a key's bindings make, in the first fixture that answers them so.
 */
const casesOf = (key: string): Case[] => {
  const own = bindings.filter((binding) => binding.key === key);
  const tests = [...new Set(own.flatMap(({ when }) => testsOf(when)))];
  return PLACES.map(({ fixture, context }) => ({
    key,
    fixture,
    context,
    expected: own.filter(({ when }) => holds(when, valueIn(context))).pop(),
    answers: tests.map((test) => holds(test, valueIn(context))).join(),
  })).filter(
    ({ answers }, index, all) => all.findIndex((other) => other.answers === answers) === index,
  );
};

const CASES = [...new Set(bindings.map(({ key }) => key))].flatMap(casesOf);

const defaults = (settings: Record<string, unknown> = {}): Record<string, unknown> =>
  Object.keys(settings).reduce((cleared, key) => ({ ...cleared, [key]: null }), {});

const describe = ({ key, command, when }: Binding): string => `${key} ${command} when ${when}`;

suite("Keys pressed in VS Code", function () {
  this.timeout(20000);

  PLACES.forEach(({ fixture }) => {
    suite(`in ${fixture.name}`, () => {
      suiteSetup(() => workbench().configure(fixture.settings ?? {}));
      suiteTeardown(() => workbench().configure(defaults(fixture.settings)));

      CASES.filter((entry) => entry.fixture === fixture).forEach(({ key, context, expected }) => {
        test(expected ? `${key} runs ${expected.command}` : `${key} is not Org's`, async () => {
          const state = await enter(workbench(), fixture);
          assert.deepStrictEqual(
            contextIn(fixture, state),
            context,
            "the fixture is not where it says it is",
          );
          const { command } = await workbench().press(key);
          await workbench().rest();
          if (expected) assert.strictEqual(command, expected.command);
          else assert.ok(!command?.startsWith("org."), `it ran ${command}`);
        });
      });
    });
  });

  test("every binding is the one that runs somewhere", () => {
    const run = new Set(CASES.map(({ expected }) => expected));
    assert.deepStrictEqual(
      bindings.filter((binding) => !run.has(binding)).map(describe),
      [],
    );
  });

  test("every fixture is somewhere a key is pressed", () => {
    const used = new Set(CASES.map(({ fixture }) => fixture));
    assert.deepStrictEqual(
      FIXTURES.filter((fixture) => !used.has(fixture)).map(({ name }) => name),
      [],
    );
  });
});
