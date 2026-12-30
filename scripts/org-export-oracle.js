// Records what Emacs exports for the cases the export tests replay.
//
//   node scripts/org-export-oracle.js [BACKEND [AREA...]]
//     BACKEND is html, md or ascii; without one, every back-end is recorded.
//     For each test/fixtures/export-BACKEND/AREA.cases.org (all of them
//     without AREA), exports every case with that back-end and writes
//     AREA.expected.json beside it. Run after adding or editing a case.
//
//     md and ascii also export the documents written for html: the area
//     html/AREA is test/fixtures/export-html/AREA.cases.org, recorded into
//     test/fixtures/export-BACKEND/html/AREA.expected.json.
//
// A cases file is a list of Org documents, each introduced by a line
//   === name [| flag ...]
// The flags: `full` exports the whole document instead of the body only,
// `subtree` exports the subtree at the ‸ marker, `visible` gives the case to
// the port only (Emacs cannot fold in batch; the expected output is the one
// of the case named after `=`), `differs` marks a known difference, and
// `org-VARIABLE=VALUE` binds that variable of Org to the Lisp VALUE, which the
// port takes as the option of the same name. `differs` alone is about the
// back-end the file was written for; `NAME:differs` is about the back-end or
// the charset NAME.
//
// The expected file maps each case to its output by variant: the back-end
// itself, or each of its charsets for ascii.
//
// Needs `emacs` on PATH; runs the cases through scripts/org-command-oracle.el,
// whose ORG_LISP_DIR setting applies here too.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fixtureRoot = path.resolve(__dirname, '..', 'test', 'fixtures');
const script = path.join(__dirname, 'org-command-oracle.el');
const SUFFIX = '.cases.org';
const TIME = '2026-12-28 10:00';
const VARS = {
    'user-full-name': '"Test Author"',
    'user-mail-address': '"test@example.org"',
};
const SEPARATOR = '\t';
const HOME = '/home/test';

// Each variant of a back-end is the EXT-PLIST its export is called with.
const BACKENDS = {
    html: { feature: 'ox-html', variants: { html: 'nil' }, borrows: [] },
    md: { feature: 'ox-md', variants: { md: 'nil' }, borrows: ['html'] },
    ascii: {
        feature: 'ox-ascii',
        variants: {
            ascii: "'(:ascii-charset ascii)",
            latin1: "'(:ascii-charset latin1)",
            'utf-8': "'(:ascii-charset utf-8)",
        },
        borrows: ['html'],
    },
};

const fixtureDir = backend => path.join(fixtureRoot, `export-${backend}`);

function parseCases(text) {
    return text.split(/^=== /m).slice(1).map(block => {
        const newline = block.indexOf('\n');
        const [name, ...flags] = block.slice(0, newline).split('|').map(part => part.trim());
        return { name, flags, input: block.slice(newline + 1) };
    });
}

function form(backend, extPlist, flags) {
    const subtree = flags.includes('subtree') ? 't' : 'nil';
    const body = flags.includes('full') ? 'nil' : 't';
    return `(progn (require '${BACKENDS[backend].feature}) (org-export-as '${backend} ${subtree} nil ${body} ${extPlist}))`;
}

function variables(flags) {
    return Object.fromEntries(flags
        .map(flag => /^(org-[^=:]+)=(.*)$/.exec(flag))
        .filter(Boolean)
        .map(([, name, value]) => [name, `'${value}`]));
}

function areasOf(backend) {
    const own = fs.readdirSync(fixtureDir(backend))
        .filter(name => name.endsWith(SUFFIX))
        .map(name => name.slice(0, -SUFFIX.length));
    return [
        ...own,
        ...BACKENDS[backend].borrows.flatMap(other =>
            areasOf(other).filter(area => !area.includes('/')).map(area => `${other}/${area}`)),
    ];
}

function casesFile(backend, area) {
    const [owner, name] = area.includes('/') ? area.split('/') : [backend, area];
    return path.join(fixtureDir(owner), name + SUFFIX);
}

function withoutIds(output) {
    const seen = [];
    return JSON.stringify(output).replace(/org[0-9a-f]{7}/g, id => {
        if (!seen.includes(id)) seen.push(id);
        return `id-${seen.indexOf(id)}`;
    });
}

// Emacs draws ids at random: an output that differs from the recorded one in
// nothing else keeps the recorded one, so that only real changes show.
function keepingIds(expected, target) {
    const recorded = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')) : {};
    return Object.fromEntries(Object.entries(expected).map(([name, output]) => [
        name,
        recorded[name] && withoutIds(recorded[name]) === withoutIds(output) ? recorded[name] : output,
    ]));
}

function record(backend, area) {
    const { variants } = BACKENDS[backend];
    const documents = parseCases(fs.readFileSync(casesFile(backend, area), 'utf8'))
        .filter(({ flags }) => !flags.some(flag => flag.startsWith('visible')));
    const names = documents.map(({ name }) => name);
    const repeated = names.filter((name, index) => names.indexOf(name) !== index);
    if (repeated.length > 0) {
        throw new Error(`${backend} ${area}: duplicate case names: ${repeated.join(', ')}`);
    }
    const cases = documents.flatMap(({ name, flags, input }) =>
        Object.entries(variants).map(([variant, extPlist]) => ({
            name: variant + SEPARATOR + name,
            input,
            form: form(backend, extPlist, flags),
            time: TIME,
            vars: { ...VARS, ...variables(flags) },
        })));
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'org-export-oracle-'));
    const input = path.join(work, 'cases.json');
    const resultFile = path.join(work, 'expected.json');
    fs.writeFileSync(input, JSON.stringify(cases));
    const loadPath = process.env.ORG_LISP_DIR ? ['-L', process.env.ORG_LISP_DIR] : [];
    const result = spawnSync(
        'emacs',
        ['--batch', '-Q', ...loadPath, '-l', script, input, resultFile],
        { encoding: 'utf8', maxBuffer: 1 << 30, env: { ...process.env, HOME } },
    );
    if (result.error || result.status !== 0) {
        throw new Error(`emacs failed for ${backend} ${area}: ${result.error || result.stderr}`);
    }
    const recorded = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    const expected = Object.fromEntries(names.map(name => {
        const outputs = Object.keys(variants).map(variant =>
            [variant, recorded[variant + SEPARATOR + name]]);
        const failed = outputs.filter(([, { error }]) => error !== undefined);
        if (failed.length > 0 && failed.length < outputs.length) {
            throw new Error(`${backend} ${area}: ${name} fails for ${failed.map(([variant]) => variant).join(', ')} only`);
        }
        return [name, failed.length > 0
            ? { error: failed[0][1].error }
            : Object.fromEntries(outputs.map(([variant, { value }]) => [variant, value]))];
    }));
    const target = path.join(fixtureDir(backend), `${area}.expected.json`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(keepingIds(expected, target), null, 2) + '\n');
    fs.rmSync(work, { recursive: true });
    console.log(`${backend} ${area}: ${names.length} cases`);
}

const [backend, ...areas] = process.argv.slice(2);
if (backend !== undefined && !(backend in BACKENDS)) {
    throw new Error(`unknown back-end ${backend}: one of ${Object.keys(BACKENDS).join(', ')}`);
}
(backend === undefined ? Object.keys(BACKENDS) : [backend]).forEach(name =>
    (areas.length > 0 ? areas : areasOf(name)).forEach(area => record(name, area)));
