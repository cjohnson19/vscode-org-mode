// Records what Emacs exports for the cases the export tests replay.
//
//   node scripts/org-export-oracle.js [AREA...]
//     For each test/fixtures/export-html/AREA.cases.org (all of them without
//     arguments), exports every case with ox-html and writes
//     AREA.expected.json beside it. Run after adding or editing a case.
//
// A cases file is a list of Org documents, each introduced by a line
//   === name [| flag ...]
// The flags: `full` exports the whole page instead of the body only,
// `subtree` exports the subtree at the ‸ marker, `visible` gives the case to
// the port only (Emacs cannot fold in batch; the expected output is the one
// of the case named after `=`), `differs` marks a known difference.
//
// Needs `emacs` on PATH; runs the cases through scripts/org-command-oracle.el,
// whose ORG_LISP_DIR setting applies here too.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fixtureDir = path.resolve(__dirname, '..', 'test', 'fixtures', 'export-html');
const script = path.join(__dirname, 'org-command-oracle.el');
const SUFFIX = '.cases.org';
const TIME = '2026-12-28 10:00';
const VARS = {
    'user-full-name': '"Test Author"',
    'user-mail-address': '"test@example.org"',
};

function parseCases(text) {
    return text.split(/^=== /m).slice(1).map(block => {
        const newline = block.indexOf('\n');
        const [name, ...flags] = block.slice(0, newline).split('|').map(part => part.trim());
        return { name, flags, input: block.slice(newline + 1) };
    });
}

function form(flags) {
    const subtree = flags.includes('subtree') ? 't' : 'nil';
    const body = flags.includes('full') ? 'nil' : 't';
    return `(progn (require 'ox-html) (org-export-as 'html ${subtree} nil ${body}))`;
}

function record(area) {
    const cases = parseCases(fs.readFileSync(path.join(fixtureDir, area + SUFFIX), 'utf8'))
        .filter(({ flags }) => !flags.some(flag => flag.startsWith('visible')))
        .map(({ name, flags, input }) => ({ name, input, form: form(flags), time: TIME, vars: VARS }));
    const names = cases.map(({ name }) => name);
    const repeated = names.filter((name, index) => names.indexOf(name) !== index);
    if (repeated.length > 0) {
        throw new Error(`${area}: duplicate case names: ${repeated.join(', ')}`);
    }
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'org-export-oracle-'));
    const casesFile = path.join(work, 'cases.json');
    const resultFile = path.join(work, 'expected.json');
    fs.writeFileSync(casesFile, JSON.stringify(cases));
    const loadPath = process.env.ORG_LISP_DIR ? ['-L', process.env.ORG_LISP_DIR] : [];
    const result = spawnSync(
        'emacs',
        ['--batch', '-Q', ...loadPath, '-l', script, casesFile, resultFile],
        { encoding: 'utf8', maxBuffer: 1 << 30 },
    );
    if (result.error || result.status !== 0) {
        throw new Error(`emacs failed for ${area}: ${result.error || result.stderr}`);
    }
    const recorded = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    const expected = Object.fromEntries(Object.entries(recorded).map(([name, { value, error }]) =>
        [name, error === undefined ? { html: value } : { error }]));
    fs.writeFileSync(path.join(fixtureDir, `${area}.expected.json`), JSON.stringify(expected, null, 2) + '\n');
    fs.rmSync(work, { recursive: true });
    console.log(`${area}: ${Object.keys(expected).length} cases`);
}

const areas = process.argv.slice(2);
const all = fs.readdirSync(fixtureDir)
    .filter(name => name.endsWith(SUFFIX))
    .map(name => name.slice(0, -SUFFIX.length));
(areas.length > 0 ? areas : all).forEach(record);
