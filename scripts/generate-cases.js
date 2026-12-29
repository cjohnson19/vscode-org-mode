// Writes the command case files from their generators.
//
//   node scripts/generate-cases.js [--check] [AREA...]
//     For each generator scripts/cases/AREA.py or AREA.js (all of them without
//     arguments), writes test/fixtures/commands/AREA.cases.json. With --check
//     nothing is written, and the run fails if a case file is not what its
//     generator produces.
//
// A .py generator prints its case file and needs `python3` on PATH. A .js
// generator exports compact groups,
//   [{label, command, form, inputs: [string | {input, ...extra}], ...extra}],
// which become one case per input. The emphasis and entry case files have no
// generator and are edited by hand. After changing cases, record what Emacs
// does with them: node scripts/org-command-oracle.js AREA.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const generatorDir = path.join(__dirname, 'cases');
const fixtureDir = path.resolve(__dirname, '..', 'test', 'fixtures', 'commands');

const generators = Object.fromEntries(
    fs.readdirSync(generatorDir).map(file => [path.parse(file).name, path.join(generatorDir, file)]),
);

function fromGroups(file) {
    const cases = require(file).flatMap(({ label, inputs, ...shared }) =>
        inputs.map(entry => {
            const { input, ...extra } = typeof entry === 'string' ? { input: entry } : entry;
            return { name: `${label}: ${input.replace(/\n/g, '⏎')}`, ...shared, ...extra, input };
        }));
    return '[\n' + cases.map(entry => '  ' + JSON.stringify(entry)).join(',\n') + '\n]\n';
}

function fromPython(file) {
    const result = spawnSync('python3', ['-X', 'utf8', file], { encoding: 'utf8', maxBuffer: 1 << 30 });
    if (result.error || result.status !== 0) {
        throw new Error(`${path.basename(file)} failed: ${result.error || result.stderr}`);
    }
    return result.stdout;
}

function generate(area) {
    const file = generators[area];
    if (!file) {
        throw new Error(`no generator for ${area} in ${generatorDir}`);
    }
    return file.endsWith('.py') ? fromPython(file) : fromGroups(file);
}

const caseFile = area => path.join(fixtureDir, `${area}.cases.json`);

function isCurrent(area) {
    return fs.existsSync(caseFile(area)) && fs.readFileSync(caseFile(area), 'utf8') === generate(area);
}

function write(area) {
    const text = generate(area);
    fs.writeFileSync(caseFile(area), text);
    console.log(`${area}: ${JSON.parse(text).length} cases`);
}

const args = process.argv.slice(2);
const named = args.filter(arg => arg !== '--check');
const areas = named.length > 0 ? named : Object.keys(generators);

if (args.includes('--check')) {
    const stale = areas.filter(area => !isCurrent(area));
    stale.forEach(area => console.error(`${area}: the case file is not what its generator produces`));
    console.log(`${areas.length - stale.length} of ${areas.length} case files are current`);
    process.exitCode = stale.length > 0 ? 1 : 0;
} else {
    areas.forEach(write);
}
