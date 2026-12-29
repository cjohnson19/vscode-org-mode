// Records the agenda views Emacs builds for the cases the core tests replay.
//
//   node scripts/org-agenda-oracle.js
//     Runs every case of test/fixtures/agenda/cases.json in Emacs, with the
//     .org files beside it as agenda files, and writes expected.json there.
//     Run after adding or editing a case or a fixture.
//
// Needs `emacs` on PATH. Set ORG_LISP_DIR to the lisp/ directory of an Org
// checkout to use that Org instead of the one bundled with Emacs. The case
// format is described in scripts/org-agenda-oracle.el.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const fixtureDir = path.resolve(__dirname, '..', 'test', 'fixtures', 'agenda');
const casesFile = path.join(fixtureDir, 'cases.json');
const expectedFile = path.join(fixtureDir, 'expected.json');
const script = path.join(__dirname, 'org-agenda-oracle.el');

const names = JSON.parse(fs.readFileSync(casesFile, 'utf8')).map(({ name }) => name);
const repeated = names.filter((name, index) => names.indexOf(name) !== index);
if (repeated.length > 0) {
    throw new Error(`duplicate case names: ${repeated.join(', ')}`);
}
const loadPath = process.env.ORG_LISP_DIR ? ['-L', process.env.ORG_LISP_DIR] : [];
const result = spawnSync(
    'emacs',
    ['--batch', '-Q', ...loadPath, '-l', script, casesFile, expectedFile],
    { encoding: 'utf8', maxBuffer: 1 << 30 },
);
if (result.error || result.status !== 0) {
    throw new Error(`emacs failed: ${result.error || result.stderr}`);
}
const expected = JSON.parse(fs.readFileSync(expectedFile, 'utf8'));
fs.writeFileSync(expectedFile, JSON.stringify(expected, null, 1) + '\n');
const failed = Object.keys(expected).filter(name => expected[name].error);
failed.forEach(name => console.error(`${name}: ${expected[name].error}`));
console.log(`${Object.keys(expected).length} cases, ${failed.length} failed in Emacs`);
