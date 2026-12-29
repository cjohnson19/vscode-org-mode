// Records what Emacs does for the command cases the core tests replay.
//
//   node scripts/org-command-oracle.js [AREA...]
//     For each test/fixtures/commands/AREA.cases.json (all of them without
//     arguments), runs every case in Emacs and writes AREA.expected.json
//     beside it. Run after adding or editing a case. Most case files are
//     written by scripts/generate-cases.js: edit the generator, not the file.
//
// Needs `emacs` on PATH. Set ORG_LISP_DIR to the lisp/ directory of an Org
// checkout to use that Org instead of the one bundled with Emacs. The case
// format is described in scripts/org-command-oracle.el.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const fixtureDir = path.resolve(__dirname, '..', 'test', 'fixtures', 'commands');
const script = path.join(__dirname, 'org-command-oracle.el');
const SUFFIX = '.cases.json';

function duplicates(names) {
    return names.filter((name, index) => names.indexOf(name) !== index);
}

function record(area) {
    const casesFile = path.join(fixtureDir, area + SUFFIX);
    const expectedFile = path.join(fixtureDir, `${area}.expected.json`);
    const repeated = duplicates(JSON.parse(fs.readFileSync(casesFile, 'utf8')).map(({ name }) => name));
    if (repeated.length > 0) {
        throw new Error(`${area}: duplicate case names: ${repeated.join(', ')}`);
    }
    const loadPath = process.env.ORG_LISP_DIR ? ['-L', process.env.ORG_LISP_DIR] : [];
    const result = spawnSync(
        'emacs',
        ['--batch', '-Q', ...loadPath, '-l', script, casesFile, expectedFile],
        { encoding: 'utf8', maxBuffer: 1 << 30 },
    );
    if (result.error || result.status !== 0) {
        throw new Error(`emacs failed for ${area}: ${result.error || result.stderr}`);
    }
    const expected = JSON.parse(fs.readFileSync(expectedFile, 'utf8'));
    fs.writeFileSync(expectedFile, JSON.stringify(expected, null, 2) + '\n');
    console.log(`${area}: ${Object.keys(expected).length} cases`);
}

const areas = process.argv.slice(2);
const all = fs.readdirSync(fixtureDir)
    .filter(name => name.endsWith(SUFFIX))
    .map(name => name.slice(0, -SUFFIX.length));
(areas.length > 0 ? areas : all).forEach(record);
