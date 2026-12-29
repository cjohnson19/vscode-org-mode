// Builds random Org documents for `org-element-oracle.js fuzz`. Each one mixes
// a few line shapes at random, which puts constructs next to each other in ways
// real files rarely do: a stray :END: inside a list item, a block that never
// closes, a table followed by formulas at another indentation.
//
// One shape is left out on purpose: a `#+CALL:` line without brackets, because
// Org itself misparses the line after it.

const LINES = [
    '* H', '** H', '*** TODO H', '* DONE [#A] H :a:b:', '* COMMENT H', '* ', '*', '** TODO', '* H :tag:',
    '*bold* text', '* TODO [#B] COMMENT x :ARCHIVE:', '* NEXT H', '** [#C] x:y:', '* H\t:t1:', '**** deep',
    'text', '  indented text', '    more indented', '\ttabbed', ' \tspace then tab', '\t- tab item', 'word word', 'x',
    '- a', '  - b', '    - c', '+ plus', '1. one', '2) two', '  1. sub', ' * star', '- [ ] box', '- [X] done',
    '- [-] part', '- [@5] counter', '- tag :: desc', '1. tag :: desc', '-', '- ', '  -', 'a. alpha', '- [@a] x',
    '-  double space', '- [@start:3] st', '-- not item', '1.no', '- [x] lower', '- a ::', '- :: b', '  + [X] tag :: d',
    '#+BEGIN_SRC python :results output', '#+END_SRC', '#+begin_src', '#+end_src', '#+BEGIN_EXAMPLE', '#+END_EXAMPLE',
    '#+BEGIN_QUOTE', '#+END_QUOTE', '#+BEGIN_CENTER', '#+END_CENTER', '#+BEGIN_VERSE', '#+END_VERSE',
    '#+BEGIN_COMMENT', '#+END_COMMENT', '#+BEGIN_EXPORT html', '#+END_EXPORT', '#+BEGIN_foo bar baz', '#+END_foo',
    '#+BEGIN: clocktable :scope file', '#+END:', '#+END', '  #+BEGIN_SRC emacs-lisp -n 10 :tangle yes', '  #+END_SRC',
    '#+BEGIN_SRC', '#+BEGIN_EXPORT', '#+BEGIN_', '#+END_', '#+BEGIN:', '#+BEGIN_SRC  sh  -r  :x y ',
    ':PROPERTIES:', ':END:', ':ID: abc', ':Effort: 1:00', ':LOGBOOK:', ':my-drawer:', '  :END:', ':foo:', ':EMPTY:',
    ':key+: more', ':end:', ':properties:', ':a b:', ':ID:', ':ID:abc',
    'SCHEDULED: <2026-01-01 Thu>', 'DEADLINE: <2026-01-02 Fri> SCHEDULED: <2026-01-01 Thu +1w>',
    'CLOSED: [2026-01-01 Thu 10:00]', 'CLOCK: [2026-01-01 Thu 10:00]--[2026-01-01 Thu 11:00] =>  1:00',
    'CLOCK: [2026-01-01 Thu 10:00]', 'CLOCK: =>  1:00', 'CLOCK: garbage', '  clock: [2026-01-01 Thu 10:00]', 'CLOCK:',
    'scheduled: <2026-01-01 Thu>', 'SCHEDULED: nothing', 'DEADLINE: <2026-01-02 Fri>--<2026-01-03 Sat>', 'CLOSED:',
    'CLOCK: [2026-01-01 Thu 10:00]--[2026-01-01 Thu 11:00]', 'CLOCK: [2026-01-01 Thu 10:00] =>  1:00',
    '#+TITLE: T', '#+NAME: n', '#+CAPTION: c', '#+CAPTION[short]: long', '#+ATTR_HTML: :width 100', '#+RESULTS:',
    '#+RESULTS[hash]: name', '#+CALL: f(x=1)', '#+call: g()', '#+TBLFM: $1=1', '#+FOO[bar]: baz', '#+key:', '#+:',
    '#+TODO: A B | C', '#+HEADER: :var x=1', '#+name:', '#+TBLFM:  $2=2 ', '#+SEQ_TODO: NEXT(n) WAIT(w@/!) | CANCELED(c)',
    '#+TYP_TODO: Fred Sara', '#+NAME:n', '#+ no key', '#+attr_latex: :x', '#+TODO: ONE',
    '# comment', '#', '  # indented', '#not comment', '#  two spaces',
    ': fixed', ':', '  : indented fixed', ':notfixed', ':  two',
    '| a | b |', '|---+---|', '  | x |', '|', '+---+---+', '| a | b |  ', '+---+', '|-', '| a', '+-+', '+ - +',
    '-----', '------  ', '----', '%%(diary-anniversary 1 1 2000)', '\\begin{equation}', '\\end{equation}',
    'x \\end{equation}', '\\begin{align*}', '\\end{align*}', '[fn:1] note', '[fn:abc]', '[fn:1]', 'text [fn:2] inline',
    ' %%(x)', '  [fn:3] indented', '\\begin{equation} x \\end{equation}', '  \\begin{equation}',
];
const BLANK_LINES = ['', '', '', '', '  ', '\t'];
const INDENTS = [' ', '  ', '   ', '    ', '\t'];
const TRAILING = [' ', '\t', '  '];

// mulberry32: a small seeded generator, so a failing document can be rebuilt from its seed.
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

function generateDocuments(seed, count) {
    const random = randomSource(seed);
    const pick = items => items[Math.floor(random() * items.length)];
    const times = (length, make) => Array.from({ length }, make);

    return times(count, () => {
        const shapes = times(4 + Math.floor(random() * 10), () => pick(LINES));
        const lines = times(3 + Math.floor(random() * 28), () => {
            const line = random() < 0.22 ? pick(BLANK_LINES) : pick(shapes);
            const indented = line !== '' && random() < 0.12 ? pick(INDENTS) + line : line;
            return random() < 0.07 ? indented + pick(TRAILING) : indented;
        });
        return lines.join('\n') + (random() < 0.85 ? '\n' : '');
    });
}

module.exports = { generateDocuments };
