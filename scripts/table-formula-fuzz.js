// Random tables with formulas: the inputs of the table formula cases, and a
// way to compare the port with Emacs on tables nobody wrote by hand.
//
//   node scripts/table-formula-fuzz.js [COUNT] [SEED]
//     Builds COUNT cases of every kind from SEED, recalculates each in Emacs
//     and with the compiled port (`npm run compile` first), and prints the
//     ones where the two disagree. A case agrees when the text and the cursor
//     come out the same, when the port declines a formula it cannot compute,
//     or when both stop with an error.
//
// Needs `emacs` on PATH. Three things are left out of every table because
// Emacs never returns from them: a field whose text is a reference, a formula
// for column 0, and a reference to a rule with no data line after it (or, to
// end a range, none before it). Iterating a table can still take Emacs very
// long when a formula feeds on its own symbolic result; such a case is
// reported as one Emacs did not return from.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const POINT = '‸';

const COMMAND_BY_FORM = {
    '(org-table-recalculate)': 'recalculateLine',
    '(org-table-recalculate t)': 'recalculateTable',
    '(org-table-iterate)': 'iterateTable',
    '(org-table-calc-current-TBLFM)': 'applyFormulaLine',
    '(org-ctrl-c-ctrl-c)': 'ctrlCCtrlC',
    '(org-table-recalculate-buffer-tables)': 'recalculateBufferTables',
    '(org-table-iterate-buffer-tables)': 'iterateBufferTables',
};

// mulberry32: a small seeded generator, so a case can be rebuilt from its seed.
function randomSource(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let mixed = state;
        mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

const times = (length, make) => Array.from({ length }, (_, index) => make(index));
const row = cells => `| ${cells.join(' | ')} |`;
const ruleOf = columns => `|${times(columns, () => '---').join('+')}|`;
const isRule = line => line.startsWith('|-');

function generators(seed) {
    const random = randomSource(seed);
    const int = below => Math.floor(random() * below);
    const pick = items => items[int(items.length)];
    const chance = probability => random() < probability;
    const digits = count => times(count, () => int(10)).join('');

    const withCursor = (lines, at = int(lines.length)) => {
        const text = lines[at];
        const offset = pick([0, 1, 2, text.length, int(text.length + 1), int(text.length + 1)]);
        return lines.map((line, index) =>
            index === at ? text.slice(0, offset) + POINT + text.slice(offset) : line);
    };

    // What a table offers a formula: how many rules a reference may name
    // without leaving Emacs searching for a data line that is not there.
    const shapeOf = (lines, columns) => {
        const dataLines = lines.flatMap((line, index) => isRule(line) ? [] : [index]);
        const rules = lines.flatMap((line, index) => isRule(line) ? [index] : []);
        const lastData = dataLines[dataLines.length - 1];
        return {
            lines,
            columns,
            rows: dataLines.length,
            // How many of the rules, from the top, have a data line after them.
            safeRules: rules.filter(index => index < lastData).length,
            // A rule that starts the table has no data line before it to end a range on.
            startsWithRule: rules[0] === 0,
        };
    };

    // ---- tame tables: numbers only, and formulas that stay inside the table,
    // so that Emacs and the port must agree on every one of them.

    const number = () => {
        const kind = int(20);
        if (kind < 9) return String(int(60));
        if (kind < 13) return `${int(100)}.${digits(1 + int(2))}`;
        if (kind < 15) return `-${1 + int(30)}`;
        if (kind < 16) return String(1000 + int(90000));
        if (kind < 17) return `0.${digits(1 + int(4))}`;
        if (kind < 18) return '0';
        return String(1 + int(9));
    };

    function tameTable() {
        const columns = 2 + int(4);
        const header = chance(0.6);
        const footer = chance(0.4);
        const full = chance(0.5);
        const cell = () => !full && chance(0.12) ? '' : number();
        const body = times(2 + int(4), () => row(times(columns, cell)));
        const lines = [
            ...(header ? [row(times(columns, index => pick(['Item', 'N', 'Sum', 'x', 'a']) + index)), ruleOf(columns)] : []),
            ...body,
            ...(footer ? [ruleOf(columns), row(times(columns, cell))] : []),
        ];
        const first = header ? 2 : 1;
        return {
            ...shapeOf(lines, columns),
            header,
            footer,
            full,
            // Data line numbers of the body, which formulas may refer to freely.
            firstBody: first,
            lastBody: first + body.length - 1,
        };
    }

    const literal = () => pick([String(1 + int(9)), String(int(100)), `${int(10)}.${digits(1)}`, '2', '10', '0.5']);
    const column = table => `$${1 + int(table.columns)}`;
    const bodyRow = table => table.firstBody + int(table.lastBody - table.firstBody + 1);
    // The other reducers have no number to give for a range of empty fields.
    const everywhere = ['vsum', 'vsum', 'vcount'];
    const needingValues = ['vmax', 'vmin', 'vmean', 'vmedian', 'vsdev'];

    // A range of at least two fields, so that reducers which need two values get them.
    const rowRange = table => {
        const from = 1 + int(table.columns - 1);
        return `$${from}..$${from + 1 + int(table.columns - from)}`;
    };
    const columnRange = table => {
        const kind = int(4);
        if (table.header && table.footer && kind < 2) return pick(['@I..@II', '@I..II']);
        const from = table.firstBody + int(table.lastBody - table.firstBody);
        const to = from + 1 + int(table.lastBody - from);
        return kind < 3 ? `@${from}..@${to}` : `@${from}$1..@${to}$${table.columns}`;
    };
    const reduced = (table, range) =>
        `${pick(table.full ? [...everywhere, ...needingValues] : everywhere)}(${range})`;

    const TAME_OPERATORS = ['+', '-', '*', ' + ', ' - ', ' * '];

    function tameExpression(table, reference, range, depth, operators) {
        const kind = int(30);
        const inner = () => tameExpression(table, reference, range, depth - 1, operators);
        if (depth <= 0 || kind < 9) return chance(0.75) ? reference() : literal();
        if (kind < 18) return `${inner()}${pick(operators)}${inner()}`;
        if (kind < 22) return reduced(table, range());
        if (kind < 23) return `(${inner()})`;
        if (kind < 25) return `${pick(['abs', 'round', 'floor', 'ceil', 'trunc'])}(${inner()})`;
        if (kind < 27) return `if(${inner()} ${pick(['<', '>', '==', '!=', '<=', '>='])} ${inner()}, ${inner()}, ${inner()})`;
        if (kind < 28) return `${pick(['max', 'min'])}(${inner()}, ${inner()})`;
        // In brackets: Calc reads a/2*b as a/(2*b), and b may be zero.
        if (kind < 29) return `(${inner()}/${1 + int(9)})`;
        return pick(['@#', '$#', '@#+$#']);
    }

    // An empty field under E alone is `nan`, which Calc will not compare.
    const tameMode = table => {
        const kind = int(30);
        if (kind < 14) return '';
        if (kind < 17) return ';N';
        if (kind < 20) return `;%.${int(4)}f`;
        if (kind < 22) return table.full ? pick([';E', ';EN']) : ';EN';
        if (kind < 24) return pick([';p20', ';p5', ';p16']);
        if (kind < 27) return pick([';f2', ';f0', ';n3', ';s2', ';e3', ';f-2', ';n-3']);
        if (kind < 28) return ';F';
        return pick([';%d', ';%5.1f', ';%s', ';%.2f EUR', ';%+d', ';N%.2f', ';f2N', ';p20f3', ';NF']);
    };

    // A formula with the fields it sets, so that no two in a line set the same one.
    function tameFormula(table, operators) {
        const kind = int(20);
        const depth = int(3);
        const anyField = () => `@${bodyRow(table)}${column(table)}`;
        const fields = (top, bottom, left, right) =>
            times(bottom - top + 1, index => top + index).flatMap(line =>
                times(right - left + 1, index => `@${line}$${left + index}`));
        if (kind < 10) {
            const number = chance(0.1) ? table.columns + 1 : 1 + int(table.columns);
            const target = number === table.columns && chance(0.3) ? '$>' : number === 1 && chance(0.3) ? '$<' : `$${number}`;
            const reference = () => chance(0.8) ? column(table) : anyField();
            return {
                sets: [`$${number}`],
                text: `${target}=${tameExpression(table, reference, () => rowRange(table), depth, operators)}${tameMode(table)}`,
            };
        }
        if (kind < 14) {
            const [line, number] = [bodyRow(table), 1 + int(table.columns)];
            return {
                sets: fields(line, line, number, number),
                text: `@${line}$${number}=${tameExpression(table, anyField, () => columnRange(table), depth, operators)}${tameMode(table)}`,
            };
        }
        if (kind < 17 && table.footer) {
            const range = table.header ? pick(['@I..@II', '@I..@-I', '@I..II']) : `@1..@${table.lastBody}`;
            const number = 1 + int(table.columns);
            const target = number === table.columns ? '$>' : number === 1 ? '$<' : `$${number}`;
            return {
                sets: fields(table.rows, table.rows, number, number),
                text: `@>${target}=${reduced(table, range)}${tameMode(table)}`,
            };
        }
        if (kind < 18) {
            const line = bodyRow(table);
            return {
                sets: fields(line, line, 1, table.columns),
                text: `@${line}=${tameExpression(table, () => column(table), () => rowRange(table), depth, operators)}${tameMode(table)}`,
            };
        }
        const [top, bottom] = [bodyRow(table), bodyRow(table)].sort((a, b) => a - b);
        const right = 1 + int(table.columns);
        return {
            sets: fields(top, bottom, 1, right),
            text: `@${top}$1..@${bottom}$${right}=${tameExpression(table, anyField, () => columnRange(table), depth, operators)}${tameMode(table)}`,
        };
    }

    const tameFormulas = (table, operators = TAME_OPERATORS) =>
        times(pick([1, 1, 1, 2, 2, 3]), () => tameFormula(table, operators))
            .reduce((kept, formula) =>
                formula.sets.some(field => kept.some(({ sets }) => sets.includes(field))) ? kept : [...kept, formula], [])
            .map(({ text }) => text);

    const clock = () => pick([
        `${int(30)}:${int(6)}${int(10)}`, `${int(30)}:${int(6)}${int(10)}`,
        `${int(12)}:${int(6)}${int(10)}:${int(6)}${int(10)}`, String(int(5000)), `${int(100)}.${int(10)}`,
    ]);

    function durationCase() {
        const columns = 3 + int(2);
        const lines = [
            row(times(columns, index => `T${index}`)),
            ruleOf(columns),
            ...times(2 + int(3), () => row(times(columns, clock))),
            ...(chance(0.5) ? [ruleOf(columns), row(times(columns, () => ''))] : []),
        ];
        const flag = () => pick([';T', ';T', ';U', ';t']);
        const formulas = [
            `$${columns}=${pick(['$1+$2', '$2-$1', 'vsum($1..$2)', '$1*2', '$1+$2+$3', 'vsum($1..$2)/2', '$1/2'])}${flag()}`,
            ...(lines.length > 5 && chance(0.7) ? [`@>$1=vsum(@I..@II)${flag()}`] : []),
        ];
        return { input: [...withCursor(lines), `#+TBLFM: ${formulas.join('::')}`, ''].join('\n'), form: tameForm() };
    }

    // Not iterated: what a formula makes of its own results is anyone's guess.
    const tameForm = () => pick(['(org-table-recalculate t)', '(org-table-recalculate t)', '(org-table-recalculate)']);

    function tameCase() {
        if (chance(0.1)) return durationCase();
        const table = tameTable();
        const form = tameForm();
        // Recalculating one line applies the column formulas to it even when it is the header.
        const at = form === '(org-table-recalculate)' && table.header ? 2 + int(table.lines.length - 2) : undefined;
        return { input: [...withCursor(table.lines, at), `#+TBLFM: ${tameFormulas(table).join('::')}`, ''].join('\n'), form };
    }

    // ---- wild tables: text among the numbers, references that miss the
    // table, divisions by zero, odd formats. Emacs and the port agree, or the
    // port declines, or both stop with an error.

    const wildCell = kind => {
        const roll = int(100);
        if (kind === 'time') {
            if (roll < 70) return clock();
            return roll < 80 ? '' : String(int(5000));
        }
        if (roll < 40) return String(int(50));
        if (roll < 55) return `${int(100)}.${digits(1 + int(3))}`;
        if (roll < 62) return `-${int(30)}`;
        if (roll < 72) return '';
        if (roll < 76) return String(int(100000));
        if (roll < 79) return `0.${digits(1 + int(5))}`;
        if (roll < 81) return `${1 + int(9)}e${int(6)}`;
        if (roll < 83) return '0';
        if (roll < 86) return pick(['abc', 'x', 'total', 'n/a', 'foo bar', 'yes']);
        if (roll < 88) return `${int(24)}:${int(6)}${int(10)}`;
        if (roll < 90) return pick(['1.', '.5', '+3', '007', '1e3', '2.50', '12abc', '3 4', '50%']);
        if (roll < 92) return pick(['nan', 'inf', '#ERROR', '1/0']);
        return String(int(20));
    };

    function wildTable() {
        const columns = 2 + int(4);
        const kind = chance(0.12) ? 'time' : 'num';
        const layout = int(10);
        const title = index => pick(['a', 'b', 'c', 'Item', 'N', 'Sum', 'x']) + (chance(0.3) ? index : '');
        const body = times(1 + int(5), index => index).flatMap(index => [
            row(times(columns, () => wildCell(kind))),
            ...(chance(0.12) && index > 0 ? [ruleOf(columns)] : []),
        ]);
        const lines = [
            ...(layout < 5 ? [row(times(columns, title)), ruleOf(columns)] : []),
            ...(layout === 5 ? [ruleOf(columns)] : []),
            ...body,
            ...(chance(0.3) ? [ruleOf(columns), row(times(columns, () => chance(0.5) ? '' : wildCell(kind)))] : []),
            ...(chance(0.1) ? [ruleOf(columns)] : []),
        ];
        return { ...shapeOf(lines, columns), kind };
    }


    const wildColumn = table => {
        const kind = int(20);
        if (kind < 11) return `$${1 + int(table.columns)}`;
        if (kind < 13) return `$${pick(['-', '+'])}${1 + int(2)}`;
        if (kind < 14) return '$0';
        if (kind < 16) return pick(['$<', '$>', '$>>', '$<<']);
        if (kind < 17) return `$${table.columns + 1 + int(2)}`;
        return `$${1 + int(Math.min(table.columns, 3))}`;
    };

    const ruleNamed = count => `@${'I'.repeat(count)}`;

    // A row to start from: never a rule that Emacs would search past the table from.
    const wildRow = table => {
        const kind = int(24);
        if (kind < 7) return `@${1 + int(table.rows)}`;
        if (kind < 10) return `@${pick(['-', '+'])}${1 + int(2)}`;
        if (kind < 12) return pick(['@<', '@>', '@>>', '@<<']);
        if (kind < 14 && table.safeRules > 0) return ruleNamed(1 + int(table.safeRules));
        if (kind < 15) return pick(['@-I', '@-II']);
        if (kind < 17) return pick(['@I+1', '@II-1', '@I+2', '@-I+1', '@II+1', '@+I-1']);
        if (kind < 18) return '@0';
        if (kind < 19) return `@${table.rows + 1 + int(2)}`;
        return `@${1 + int(Math.min(table.rows, 3))}`;
    };

    // A row to end a range on, where a rule below is safe and a rule above is not.
    const wildLastRow = table => {
        const kind = int(10);
        if (kind < 3) return pick([table.startsWithRule ? '@II' : '@I', '@II', '@III', '@+I', '@II', '@>']);
        const start = wildRow(table);
        return /^@-I+$/.test(start) ? '@>' : start;
    };

    const wildField = table => {
        const kind = int(10);
        if (kind < 4) return wildColumn(table);
        return kind < 8 ? wildRow(table) + wildColumn(table) : wildRow(table);
    };

    const wildRange = table => {
        const kind = int(14);
        const firstRule = table.safeRules > 0 ? '@I' : '@<';
        if (kind < 3) return `${wildColumn(table)}..${wildColumn(table)}`;
        if (kind < 5) {
            return pick([
                `${firstRule}..@II`, `${firstRule}..II`, `${firstRule}..@>`, '@<..@>', '@2..@>', '@<..@-1', '@1..@-1',
                '@-I..@+I', `${firstRule}$<..@II$>`,
            ]);
        }
        if (kind < 8) return `${wildRow(table)}${wildColumn(table)}..${wildLastRow(table)}${wildColumn(table)}`;
        if (kind < 10) return `${wildRow(table)}..${wildLastRow(table)}`;
        if (kind < 12) return `${firstRule}${wildColumn(table)}..@II${wildColumn(table)}`;
        return `${wildRow(table)}${wildColumn(table)}..${wildColumn(table)}`;
    };

    const reducers = ['vsum', 'vsum', 'vsum', 'vmean', 'vmean', 'vmax', 'vmin', 'vcount', 'vprod', 'vmedian', 'vsdev', 'vlen'];
    const wildLiteral = () => pick([String(int(10)), String(int(100)), `${int(10)}.${digits(1 + int(2))}`, '2', '10', '100', '0.5', '1', '0']);

    function wildExpression(table, depth) {
        const kind = int(40);
        const inner = () => wildExpression(table, depth - 1);
        if (depth <= 0 || kind < 12) return chance(0.75) ? wildField(table) : wildLiteral();
        if (kind < 22) return `${inner()}${pick(['+', '-', '*', '/', '+', '*', ' + ', ' - ', ' * ', ' / ', '^', '%'])}${inner()}`;
        if (kind < 28) return `${pick(reducers)}(${wildRange(table)})`;
        if (kind < 30) return `(${inner()})`;
        if (kind < 32) return `${pick(['abs', 'sqrt', 'round', 'floor', 'ceil', 'trunc', 'exp', 'ln', 'float'])}(${inner()})`;
        if (kind < 34) return `if(${inner()} ${pick(['<', '>', '==', '!=', '<=', '>='])} ${inner()}, ${inner()}, ${inner()})`;
        if (kind < 35) return pick(['@#', '$#', '@#*$#', '@# + 1']);
        if (kind < 36) return `${pick(['max', 'min'])}(${inner()}, ${inner()})`;
        if (kind < 37) return `${pick(reducers)}(${wildRange(table)})${pick(['/', '*', '-', '+'])}${inner()}`;
        if (kind < 38) return `-${inner()}`;
        if (kind < 39) return pick(['if("$1" == "$2", 1, 0)', 'if($1 < 20, teen, string(""))', 'string("abc")', 'typeof($1)', '$1 $2', 'vmean($1..$2)']);
        return `${inner()}${pick(['+', '-', '*', '/'])}${wildLiteral()}`;
    }

    const wildMode = table => {
        if (table.kind === 'time') return pick([';T', ';T', ';U', ';t', ';T', ';U', '', ';TE', ';tN', ';T%s']);
        const kind = int(40);
        if (kind < 18) return '';
        if (kind < 22) return ';N';
        if (kind < 26) return `;%.${int(4)}f`;
        if (kind < 28) return pick([';E', ';EN', ';NE']);
        if (kind < 30) return pick([';p20', ';p5', ';p3', ';p16']);
        if (kind < 32) return pick([';f2', ';f0', ';n3', ';s2', ';e3', ';f-2', ';n-3', ';s0']);
        if (kind < 33) return ';F';
        if (kind < 34) return ';L';
        if (kind < 35) return pick([';%d', ';%5.1f', ';%e', ';%s', ';%.2f EUR', ';%05d', ';%x', ';%+d']);
        if (kind < 36) return pick([';T', ';t', ';U']);
        if (kind < 37) return pick([';Np20', ';N%.2f', ';f2N', ';E%.1f', ';p20f3', ';NF', ';D', ';R', ';S']);
        if (kind < 38) return pick([';%.2f%%', ';%', ';%z', ';%d %d', ';n3%s']);
        return '';
    };

    const wildTarget = table => {
        const kind = int(40);
        if (kind < 18) return `$${1 + int(table.columns)}`;
        if (kind < 20) return pick(['$>', '$<', '$>>']);
        if (kind < 28) return `@${1 + int(table.rows)}$${1 + int(table.columns)}`;
        if (kind < 31) return pick(['@>', '@<', '@>>']) + pick(['$>', '$<', '$1', '$2']);
        if (kind < 33) return `@${1 + int(table.rows)}`;
        if (kind < 34) return '@>';
        if (kind < 36) return `@${1 + int(table.rows)}$${1 + int(table.columns)}..@${1 + int(table.rows)}$${1 + int(table.columns)}`;
        if (kind < 37) return pick(['@<$1..@>$1', '@2$1..@>$>', '@1$2..@>$2', '@<<..@>', '@2$>..@>>$>']);
        if (kind < 38) {
            return pick([
                '@I$1', '@-1$2', '@+1$1', '@0$1', '@2$-1', '@2$+1', `$${table.columns + 1}`,
                `@${table.rows + 1}$1`, `@1$${table.columns + 1}`, '@II', '@1$1..@>$2',
            ]);
        }
        return `$${1 + int(table.columns)}`;
    };

    const wildFormulaLine = table =>
        `#+TBLFM: ${times(pick([1, 1, 1, 2, 2, 3]), () => `${wildTarget(table)}=${wildExpression(table, int(3))}${wildMode(table)}`).join('::')}`;

    const wildForm = () => pick(['(org-table-recalculate t)', '(org-table-recalculate t)', '(org-table-recalculate)']);

    function wildCase() {
        const table = wildTable();
        return { input: [...withCursor(table.lines), wildFormulaLine(table), ''].join('\n'), form: wildForm() };
    }

    // ---- iterating: tame tables and no products. A formula that feeds on a
    // symbolic result of its own, or multiplies its results ten times over,
    // can keep Emacs busy longer than anyone will wait.

    function iteratedCase() {
        const formulaLine = table => `#+TBLFM: ${tameFormulas(table, ['+', '-', ' + ', ' - ']).join('::')}`;
        if (chance(0.3)) {
            const parts = times(1 + int(3), () => {
                const table = tameTable();
                return [...pick([[], ['text'], ['']]), ...table.lines, formulaLine(table)].join('\n') + '\n';
            });
            const text = parts.join(pick(['\n', '']));
            const at = int(text.length + 1);
            return { input: text.slice(0, at) + POINT + text.slice(at), form: '(org-table-iterate-buffer-tables)' };
        }
        const table = tameTable();
        return { input: [...withCursor(table.lines), formulaLine(table), ''].join('\n'), form: '(org-table-iterate)' };
    }

    // ---- tables with marks in their first column, names and constants.

    function markedCase() {
        const names = ['qty', 'price', 'total', 'tax'].slice(0, 2 + int(3));
        const amount = () => pick([String(int(50)), String(int(50)), `${int(100)}.${int(10)}`, '', `-${int(9)}`, String(int(1000))]);
        const rule = ruleOf(names.length + 1);
        const below = chance(0.5);
        const nameRow = row([below ? '^' : '_', ...names.map((_, index) => chance(0.7) ? `s${index + 1}` : '')]);
        const valueRow = row([pick(['#', '', '#']), ...names.map(amount)]);
        const lines = [
            ...(chance(0.7) ? [row(['', ...names.map(name => name[0].toUpperCase() + name.slice(1))])] : []),
            ...(chance(0.7) ? [row(['!', ...names.map(name => chance(0.1) ? '' : name)])] : []),
            ...(chance(0.5) ? [row(['$', ...names.map((_, index) => index === 0 ? `max=${int(50)}` : index === 1 ? `rate=0.${1 + int(8)}` : chance(0.5) ? `k${index}=${int(9)}` : '')])] : []),
            ...(chance(0.6) ? [rule] : []),
            ...times(2 + int(4), () => row([pick(['#', '#', '#', '', '*', '/', '#', ' ']), ...names.map(amount)])),
            ...(chance(0.7) ? [rule, ...(below ? [valueRow, nameRow] : [nameRow, valueRow])] : []),
        ];
        const { safeRules } = shapeOf(lines, names.length + 1);
        const references = [
            ...names.map(name => `$${name}`), '$max', '$rate', '$k2', '$s1', '$s2', '$2', '$3', '$c', '$pi',
            '$PROP_x', '$undefinedname', '@-1$2', '$qty*$price',
        ];
        const reference = () => pick(references);
        const body = safeRules > 0 ? '@I..@II' : '@<..@>';
        const expression = () => pick([
            `${reference()}${pick(['+', '*', '-'])}${reference()}`, reference(), `vsum(${body})`, 'vsum(@-I..@-1)',
            `${reference()}*${int(9)}`, `vsum(${reference()}..${reference()})`, `if(${reference()} > $max, 1, 0)`,
            `vmean(${body.replace('..', '$2..')}$2)`, `${reference()}*(1+$rate)`,
        ]);
        const target = () => pick([
            '$3', '$4', '$2', `$${1 + names.length}`, '$s1', '$s2', '$s3', '$total', '$tax', '@>$2', '@>$3', '$max', '@2$3', '$1',
        ]);
        const formulas = times(pick([1, 1, 2, 2, 3]), () =>
            `${target()}=${expression()}${pick(['', '', '', ';N', ';%.2f', ';E', ';T'])}`);
        const constants = chance(0.5) ? [`#+CONSTANTS: c=299792458. pi=3.14${chance(0.3) ? ' rate=7' : ''}`] : [];
        const entry = chance(0.3) ? ['* H', ':PROPERTIES:', ':x: 12', ':END:'] : [];
        return {
            input: [...entry, ...constants, ...withCursor(lines), `#+TBLFM: ${formulas.join('::')}`, ''].join('\n'),
            form: pick(['(org-table-recalculate t)', '(org-table-recalculate t)', '(org-table-recalculate)']),
        };
    }

    // ---- a wild table placed differently in the text: indented, ragged,
    // under several lines of formulas, apart from its formulas.

    function placedCase() {
        const form = wildForm();
        const table = wildTable();
        const formulas = wildFormulaLine(table);
        const kind = int(10);
        const text = lines => lines.join('\n') + '\n';
        if (kind < 2) {
            const indent = pick(['  ', ' ', '    ']);
            const at = int(table.lines.length);
            const lines = table.lines.map(line => indent + line);
            return { input: text([...withCursor(lines, at), pick([indent, '', '  ']) + formulas]), form };
        }
        if (kind < 4) {
            const at = int(table.lines.length);
            const ragged = table.lines.map((line, index) =>
                index !== at || isRule(line)
                    ? line
                    : pick([line.replace(/ \|$/, ''), line.replace(/\| [^|]*\|$/, '|'), `${line} 7 |`, line.replace(/ \|$/, '')]));
            return { input: text([...withCursor(ragged), formulas]), form };
        }
        if (kind < 6) {
            const lines = [formulas, wildFormulaLine(table)];
            const at = int(2);
            const offset = pick([0, 3, 9, lines[at].length]);
            const marked = lines.map((line, index) => index === at ? line.slice(0, offset) + POINT + line.slice(offset) : line);
            return {
                input: text([...table.lines, ...marked]),
                form: pick(['(org-table-calc-current-TBLFM)', '(org-table-calc-current-TBLFM)', '(org-ctrl-c-ctrl-c)']),
            };
        }
        if (kind < 7) return { input: text([...withCursor(table.lines), ...pick([[''], ['', '  ']]), formulas]), form };
        if (kind < 8) {
            const keyword = pick(['#+tblfm: ', '#+TBLFM:', '#+TBLFM:   ', '#+Tblfm: ']);
            return { input: text([...withCursor(table.lines), keyword + formulas.slice(9) + pick(['', '  ', '::', ' :: '])]), form };
        }
        if (kind < 9) return { input: text(['Some text', '', ...withCursor(table.lines), formulas, '', 'More text']), form };
        return { input: text([...withCursor(table.lines), formulas, '#+TBLFM: $1=1']), form };
    }

    // ---- several tables in one text, for the commands that take them all.

    function bufferCase() {
        const parts = times(1 + int(3), () => {
            const table = wildTable();
            return [
                ...pick([[], ['text'], ['* Heading'], ['']]),
                ...table.lines,
                ...(chance(0.2) ? [] : [wildFormulaLine(table)]),
            ].join('\n') + '\n';
        });
        const text = parts.join(pick(['\n', 'para\n', '']));
        const at = int(text.length + 1);
        return { input: text.slice(0, at) + POINT + text.slice(at), form: '(org-table-recalculate-buffer-tables)' };
    }

    return {
        tame: tameCase, wild: wildCase, iterated: iteratedCase, marked: markedCase, placed: placedCase, buffer: bufferCase,
    };
}

/** COUNT different cases of KIND, each with the port's command for its form. */
function randomCases(kind, seed, count) {
    const make = generators(seed)[kind];
    const cases = times(count, make).map(entry => ({ ...entry, command: COMMAND_BY_FORM[entry.form] }));
    const keys = cases.map(({ form, input }) => `${form}\n${input}`);
    return cases.filter((_, index) => keys.indexOf(keys[index]) === index);
}

/** The cases as generator groups, one for each form. */
function groupsOf(label, cases) {
    return Object.keys(COMMAND_BY_FORM)
        .map(form => ({
            label: `${label} ${COMMAND_BY_FORM[form]}`,
            command: COMMAND_BY_FORM[form],
            form,
            inputs: cases.filter(entry => entry.form === form).map(({ input }) => input),
        }))
        .filter(({ inputs }) => inputs.length > 0);
}

const KINDS = ['tame', 'wild', 'iterated', 'marked', 'placed', 'buffer'];

module.exports = { COMMAND_BY_FORM, KINDS, groupsOf, randomCases };

// ---- comparing the port with Emacs

const oracle = path.join(__dirname, 'org-command-oracle.el');
const HANG = 'Emacs did not return';

function emacsBatch(cases, timeout) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'table-formula-fuzz-'));
    const [casesFile, expectedFile] = [path.join(dir, 'cases.json'), path.join(dir, 'expected.json')];
    const named = cases.map((entry, index) => ({ ...entry, name: `case ${index}` }));
    fs.writeFileSync(casesFile, JSON.stringify(named));
    const result = spawnSync('emacs', ['--batch', '-Q', '-l', oracle, casesFile, expectedFile],
        { encoding: 'utf8', maxBuffer: 1 << 30, timeout, killSignal: 'SIGKILL' });
    if (result.error && result.error.code === 'ETIMEDOUT') return undefined;
    if (result.error || result.status !== 0) throw new Error(`emacs failed: ${result.error || result.stderr}`);
    const expected = JSON.parse(fs.readFileSync(expectedFile, 'utf8'));
    fs.rmSync(dir, { recursive: true });
    return named.map(({ name }) => expected[name]);
}

// Emacs cannot be interrupted in a loop it never leaves, so a batch that
// runs out of time is halved until the case that hangs is alone.
function inEmacs(cases, timeout = 8000 + cases.length * 60) {
    const results = emacsBatch(cases, timeout);
    if (results) return results;
    if (cases.length === 1) return [{ output: cases[0].input, error: HANG }];
    const half = Math.ceil(cases.length / 2);
    return [...inEmacs(cases.slice(0, half), 3000 + half * 60), ...inEmacs(cases.slice(half), 3000 + half * 60)];
}

function inPort(core, { input, form }) {
    const { applyChanges, createContext, shiftOffset } = core.edit;
    const cursor = Math.max(input.indexOf(POINT), 0);
    const text = input.replace(POINT, '');
    const result = core.commands[COMMAND_BY_FORM[form]](createContext(text, { cursor }));
    const after = result ? applyChanges(text, result.changes) : text;
    const at = result ? (result.cursor ?? shiftOffset(result.changes, cursor)) : cursor;
    return { output: after.slice(0, at) + POINT + after.slice(at), message: result && result.message };
}

function verdict(entry, emacs, port) {
    const untouched = port.output === entry.input;
    if (emacs.error === HANG) return untouched ? 'hang' : 'DIFFERENT';
    if (port.output === emacs.output) return 'same';
    if (untouched && /^Table left as it is/.test(port.message || '')) return 'declined';
    return untouched && port.message && emacs.error ? 'both stop' : 'DIFFERENT';
}

function compare(count, seed) {
    const out = path.resolve(__dirname, '..', 'out', 'src', 'core');
    const recalc = require(path.join(out, 'table-recalc.js'));
    const core = {
        edit: require(path.join(out, 'edit.js')),
        commands: {
            recalculateLine: recalc.recalculateTableLine,
            recalculateTable: recalc.recalculateTable,
            iterateTable: recalc.iterateTable,
            applyFormulaLine: recalc.applyFormulaLine,
            ctrlCCtrlC: require(path.join(out, 'keys.js')).ctrlCCtrlCInText,
            recalculateBufferTables: recalc.recalculateBufferTables,
            iterateBufferTables: recalc.iterateBufferTables,
        },
    };
    const totals = KINDS.map(kind => {
        const cases = randomCases(kind, seed, count);
        const emacs = inEmacs(cases);
        const verdicts = cases.map((entry, index) => {
            const port = inPort(core, entry);
            const result = verdict(entry, emacs[index], port);
            const expected = kind === 'tame' ? result === 'same' : !['DIFFERENT', 'hang'].includes(result);
            if (!expected) {
                console.log(`=== ${kind}, ${result}: ${entry.form}\n${entry.input}--- Emacs` +
                    `${emacs[index].error ? `, error: ${emacs[index].error}` : ''}\n${emacs[index].output}--- port` +
                    `${port.message ? `, message: ${port.message}` : ''}\n${port.output}`);
            }
            return { result, expected };
        });
        const tally = verdicts.reduce((sum, { result }) => ({ ...sum, [result]: (sum[result] || 0) + 1 }), {});
        console.log(`${kind}: ${JSON.stringify(tally)}`);
        return verdicts.filter(({ expected }) => !expected).length;
    });
    const unexpected = totals.reduce((sum, value) => sum + value, 0);
    console.log(`seed ${seed}: ${unexpected} unexpected`);
    process.exitCode = unexpected > 0 ? 1 : 0;
}

if (require.main === module) {
    const [count, seed] = process.argv.slice(2).map(Number);
    compare(count || 200, seed || Date.now() % 1000000);
}
