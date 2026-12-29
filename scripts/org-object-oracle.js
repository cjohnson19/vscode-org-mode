// Records what Emacs makes of the inline objects in the object fixtures.
//
//   node scripts/org-object-oracle.js
//     Rewrites test/fixtures/org-objects/*.objects.jsonl from the .org files
//     beside them. Run after adding or editing a fixture.
//
// Needs `emacs` on PATH. Set ORG_LISP_DIR to the lisp/ directory of an Org
// checkout to use that Org instead of the one bundled with Emacs.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const fixtureDir = path.resolve(__dirname, '..', 'test', 'fixtures', 'org-objects');
const dumpScript = path.join(__dirname, 'org-object-dump.el');

const fixtures = fs.readdirSync(fixtureDir).filter(name => name.endsWith('.org'));
const loadPath = process.env.ORG_LISP_DIR ? ['-L', process.env.ORG_LISP_DIR] : [];
const result = spawnSync(
    'emacs',
    ['--batch', '-Q', ...loadPath, '-l', dumpScript, ...fixtures.map(name => path.join(fixtureDir, name))],
    { encoding: 'utf8', maxBuffer: 1 << 30 },
);
if (result.error || result.status !== 0) {
    throw new Error(`emacs failed: ${result.error || result.stderr}`);
}
const dumps = result.stdout.split('\n').filter(Boolean).reduce((all, line) => {
    if (line.startsWith('{"oracle"')) {
        all.push([line]);
    } else {
        all[all.length - 1].push(line);
    }
    return all;
}, []);
dumps.forEach((lines, index) => {
    if (JSON.parse(lines[0]).error) {
        throw new Error(`${fixtures[index]}: ${JSON.parse(lines[0]).error}`);
    }
    fs.writeFileSync(
        path.join(fixtureDir, fixtures[index].replace(/\.org$/, '.objects.jsonl')),
        lines.join('\n') + '\n',
    );
    console.log(`${fixtures[index]}: ${lines.length - 1} objects`);
});
