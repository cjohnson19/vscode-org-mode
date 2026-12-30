import { Workbench, launch } from "./workbench";

const running: { workbench?: Workbench } = {};

suiteSetup(async function () {
  this.timeout(600000);
  running.workbench = await launch();
});

suiteTeardown(async function () {
  this.timeout(60000);
  await running.workbench?.close();
});

/** The one VS Code that all the key-press suites share. */
export const workbench = (): Workbench => {
  if (running.workbench === undefined) throw new Error("VS Code is not running");
  return running.workbench;
};
