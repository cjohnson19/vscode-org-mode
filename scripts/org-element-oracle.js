// Checks src/core against Emacs, which is the reference for what Org syntax means.
//
//   node scripts/org-element-oracle.js generate
//     Rewrites test/fixtures/org-element/*.elements.jsonl from the .org files
//     beside them. Run after adding or editing a fixture.
//
//   node scripts/org-element-oracle.js diff FILE.org...
//     Parses each file with Emacs and with the compiled parser and lists the
//     elements they disagree on. Needs `npm run compile` first.
//
//   node scripts/org-element-oracle.js fuzz [COUNT] [SEED]
//     Does the same for COUNT random documents (default 500). Documents that
//     differ are kept in a temporary directory, which is printed.
//
// All three need `emacs` on PATH. Set ORG_LISP_DIR to the lisp/ directory of an
// Org checkout to use that Org instead of the one bundled with Emacs; the
// version in the output is then only right if that checkout has been built.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateDocuments } = require('./org-element-fuzz');

const root = path.resolve(__dirname, '..');
const fixtureDir = path.join(root, 'test', 'fixtures', 'org-element');
const dumpScript = path.join(__dirname, 'org-element-dump.el');
const MAX_SHOWN = 12;

// Returns one array of JSON lines per file, the header line first.
function emacsDump(files) {
    const loadPath = process.env.ORG_LISP_DIR ? ['-L', process.env.ORG_LISP_DIR] : [];
    const result = spawnSync(
        'emacs',
        ['--batch', '-Q', ...loadPath, '-l', dumpScript, ...files.map(file => path.resolve(file))],
        { encoding: 'utf8', maxBuffer: 1 << 30 },
    );
    if (result.error || result.status !== 0) {
        throw new Error(`emacs failed: ${result.error || result.stderr}`);
    }
    return result.stdout.split('\n').filter(Boolean).reduce((dumps, line) => {
        if (line.startsWith('{"oracle"')) {
            dumps.push([line]);
        } else {
            dumps[dumps.length - 1].push(line);
        }
        return dumps;
    }, []);
}

// Field order differs between the two sides, so compare with sorted keys.
function canonical(record) {
    return JSON.stringify(Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b))));
}

function generate() {
    const fixtures = fs.readdirSync(fixtureDir).filter(name => name.endsWith('.org'));
    const dumps = emacsDump(fixtures.map(name => path.join(fixtureDir, name)));
    const failed = dumps.filter(([header]) => JSON.parse(header).error);
    if (failed.length > 0) {
        throw new Error(`emacs could not parse a fixture: ${failed[0][0]}`);
    }
    fixtures.forEach((name, index) => {
        const golden = path.join(fixtureDir, name.replace(/\.org$/, '.elements.jsonl'));
        fs.writeFileSync(golden, dumps[index].join('\n') + '\n');
    });
    console.log(`Wrote ${fixtures.length} golden files with ${dumps[0][0]}`);
}

// Returns the lines describing how the two parses of `file` differ; none when they agree.
function differences(file, [header, ...expected], { parseOrg, elementRecord, flattenElements }) {
    if (JSON.parse(header).error) {
        return [`emacs failed: ${JSON.parse(header).error}`];
    }
    const text = fs.readFileSync(file, 'utf8');
    const ours = flattenElements(parseOrg(text)).map(node => canonical(elementRecord(node)));
    const theirs = expected.map(line => canonical(JSON.parse(line)));

    const ourSet = new Set(ours);
    const theirSet = new Set(theirs);
    const missing = theirs.filter(line => !ourSet.has(line));
    const extra = ours.filter(line => !theirSet.has(line));
    const reordered = missing.length === 0 && extra.length === 0 && ours.join('\n') !== theirs.join('\n');

    return [
        ...missing.slice(0, MAX_SHOWN).map(line => `emacs only: ${line}`),
        ...extra.slice(0, MAX_SHOWN).map(line => `ours only:  ${line}`),
        ...(reordered ? ['same elements, but in a different order or number'] : []),
    ];
}

// Returns the files that differ.
function diff(files, { quiet = false } = {}) {
    const parser = {
        ...require(path.join(root, 'out', 'src', 'core', 'parse')),
        ...require(path.join(root, 'out', 'src', 'core', 'traverse')),
    };
    const dumps = emacsDump(files);
    const differing = files.filter((file, index) => {
        const lines = differences(file, dumps[index], parser);
        if (!quiet) {
            console.log(`${file}: ${lines.length === 0 ? 'matches' : 'differs'}`);
            lines.forEach(line => console.log(`  ${line}`));
        }
        return lines.length > 0;
    });
    console.log(`${files.length - differing.length} of ${files.length} files match (${dumps[0][0]})`);
    process.exitCode = differing.length === 0 ? 0 : 1;
    return differing;
}

function fuzz(count, seed) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'org-element-fuzz-'));
    const files = generateDocuments(seed, count).map((text, index) => {
        const file = path.join(dir, `${seed}-${String(index).padStart(4, '0')}.org`);
        fs.writeFileSync(file, text);
        return file;
    });
    console.log(`Seed ${seed}`);
    const differing = diff(files, { quiet: true });
    files.filter(file => !differing.includes(file)).forEach(file => fs.unlinkSync(file));
    if (differing.length === 0) {
        fs.rmdirSync(dir);
    } else {
        console.log(`Differing documents are in ${dir}; pass them to the diff command for details`);
    }
}

const [command, ...args] = process.argv.slice(2);
if (command === 'generate') {
    generate();
} else if (command === 'diff' && args.length > 0) {
    diff(args);
} else if (command === 'fuzz') {
    fuzz(Number(args[0] || 500), Number(args[1] || Date.now() % 1000000));
} else {
    console.error('Usage: org-element-oracle.js generate | diff FILE.org... | fuzz [COUNT] [SEED]');
    process.exitCode = 2;
}
