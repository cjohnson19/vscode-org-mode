// Script that populate syntax with list of language
const fs = require('fs');

const programmingLanguages = [
    ['js', 'javascript', 'mjs', 'es6', 'jsx'],
    ['js.regexp', 'regexp'],
    ['ts', 'typescript'],
    ['tsx'],
    ['java'],
    ['python', 'py', 'py3', 'rpy', 'pyw', 'cpy', 'SConstruct', 'Sconstruct', 'sconstruct', 'SConscript', 'gyp', 'gypi'],
    ['regexp.python', 're'],
    ['css'],
    ['lua'],
    ['ini', 'conf', 'properties'],
    ['makefile', 'Malefile'],
    ['perl', 'pl', 'pm'],
    ['r', 'R', 's', 'S', 'Rprofile'],
    ['ruby', 'rb', 'rbx', 'rjs', 'Rakefile', 'rake', 'cgi', 'fcgi', 'gemspec', 'irbrc', 'Capfile', 'ru', 'prawn', 'Cheffile', 'Gemfile', 'Guardfile', 'Hobofile', 'Vagrantfile', 'Appraisals', 'Rantfile', 'Berksfile', 'Berksfile.lock', 'Thorfile', 'Puppetfile'],
    ['php', 'php3', 'php4', 'php5', 'phpt', 'phtml', 'aw', 'ctp'],
    ['sql', 'ddl', 'dml'],
    ['asp.vb.net', 'vb'],
    ['dosbatch', 'batch', 'bat'],
    ['clojure', 'clj', 'cljs'],
    ['coffee', 'Cakefile', 'coffe.erb'],
    ['c', 'h'],
    ['cpp', 'c\\+\\+', 'cxx'],
    ['objc', 'objectivec', 'objective-c', 'mm', 'm', 'obj-c'],
    ['diff', 'patch', 'rej'],
    ['dockerfile', 'Dockerfile'],
    ['go', 'golang'],
    ['groovy', 'gvy'],
    ['lisp', 'emacs-lisp', 'common-lisp'],
    ['pug', 'jade'],
    ['css.less', 'less'],
    ['css.scss', 'scss'],
    ['perl.6', 'perl6', 'p6', 'pl6', 'pm6', 'nqp'],
    ['rust', 'rs'],
    ['scala', 'sbt'],
    ['shell', 'sh', 'bash', 'zsh', 'bashrc', 'bash_profile'],
    ['cs', 'csharp', 'c#'],
    ['fs', 'fsharp', 'f#'],
    ['dart'],
    ['nim'],
    ['elixir'],
    ['erlang', 'erl', 'hrl'],
    ['ocaml'],
    ['zig'],
    ['julia', 'jl'],
    ['swift'],
    ['powershell', 'ps1', 'pwsh'],
];

// Grammars whose scope name is not `source.` plus the first alias above.
const scopeOverrides = {
    dosbatch: 'source.batchfile',
    fs: 'source.fsharp',
    pug: 'text.pug',
};
// List of language retrieve from https://github.com/Microsoft/vscode/blob/master/extensions/markdown-basics/syntaxes/markdown.tmLanguage.json
// Preproced by the following jq command: jq '.repository.block.repository|to_entries[]|{block: .key, names: .value.begin, source: .value.patterns[0].patterns[0].include?}'

const markupLanguages = [
    ['source.yaml', 'yaml', 'yml'],
    ['source.json', 'json'],
    ['text.xml', 'xml', 'xsd', 'tld', 'jsp', 'pt', 'cpt', 'dtml', 'rss', 'opml'],
    ['text.xml.xsl', 'xsl', 'xslt'],
    ['text.html.markdown', 'markdown', 'md'],
    ['source.org', 'orgmode', 'org'],
    ['text.html.basic', 'html', 'htm', 'shtml', 'xhtml', 'inc', 'tmpl', 'tpl'],
    ['text.git-commit', 'COMMIT_EDITMSG', 'MERGE_MSG'],
    ['text.git-rebase', 'git-rebase-todo'],
    ['text.tex.latex', 'latex', 'tex']
];

const generateDefinitionForProgrammingLanguage = language =>
    generateBlockSourceDefinition(language[0], language.join('|'), scopeOverrides[language[0]] || `source.${language[0]}`);

const generateDefinitionForMarkupLanguage = language =>
    generateBlockSourceDefinition(language[1], language.slice(1).join('|'), language[0]);

// A headline inside a block ends it, as it does in Org.
const blockEnd = name => `(?i)^[ \\t]*(#\\+END_${name})[ \\t]*$|(?=^\\*+ )`;
const insideBlock = name => `(?i)(^|\\G)(?!\\*+ |[ \\t]*#\\+END_${name}[ \\t]*$)`;

const embeddedContent = (name, scope, sourceLanguage) => ({
    begin: '(^|\\G)(\\s*)(.*)',
    while: insideBlock(name),
    contentName: `meta.embedded.block.${scope}`,
    patterns: [{ include: '#comma-escape' }].concat(sourceLanguage ? [{ include: sourceLanguage }] : [])
});

// `match` is the language part of the opening line: a group to require one, or '' for any or none.
const generateBlockSourceDefinition = (scope, match, sourceLanguage) => ({
    name: `meta.block.source.${scope}.org`,
    begin: match
        ? `(?i)^[ \\t]*(#\\+BEGIN_SRC)[ \\t]+(${match})(?=[ \\t]|$)[ \\t]*(.*)$`
        : '(?i)^[ \\t]*(#\\+BEGIN_SRC)(?=[ \\t]|$)[ \\t]*([^\\s:-]\\S*)?[ \\t]*(.*)$',
    end: blockEnd('SRC'),
    beginCaptures: {
        '1': {
            name: 'keyword.control.block.org'
        },
        '2': {
            name: 'constant.other.language.org'
        },
        '3': {
            name: 'string.other.header-args.org'
        }
    },
    endCaptures: {
        '1': {
            name: 'keyword.control.block.org'
        }
    },
    patterns: [embeddedContent('SRC', scope, sourceLanguage)]
});

const exportBackends = [
    ['html', 'text.html.basic'],
    ['latex', 'text.tex.latex'],
    ['markdown', 'text.html.markdown', 'md'],
];

// Export blocks hold raw back-end code; without a grammar for the back-end the contents stay literal.
const generateExportBlockDefinition = ([backend, sourceLanguage, ...aliases]) => ({
    name: `meta.block.export.${backend || 'unknown'}.org`,
    begin: backend
        ? `(?i)^[ \\t]*(#\\+BEGIN_EXPORT)[ \\t]+(${[backend, ...aliases].join('|')})(?=[ \\t]|$)[ \\t]*(.*)$`
        : '(?i)^[ \\t]*(#\\+BEGIN_EXPORT)(?=[ \\t]|$)[ \\t]*(\\S+)?[ \\t]*(.*)$',
    end: blockEnd('EXPORT'),
    beginCaptures: {
        '1': {
            name: 'keyword.control.block.org'
        },
        '2': {
            name: 'constant.other.language.org'
        },
        '3': {
            name: 'string.other.header-args.org'
        }
    },
    endCaptures: {
        '1': {
            name: 'keyword.control.block.org'
        }
    },
    patterns: [embeddedContent('EXPORT', backend || 'unknown', sourceLanguage)]
});

// Org cycles through eight heading faces, so level 9 looks like level 1 again.
const HEADING_FACES = 8;

const generateHeadingDefinition = level => ({
    name: `markup.heading.${level}.org`,
    match: `^((?:\\*{${HEADING_FACES}})*\\*{${level}}) +`
        + '(?:(?:(TODO)|(DONE))(?=[ \\t]|$)[ \\t]*)?'
        + '(?:(\\[#[A-Z0-9]+\\])[ \\t]*)?'
        + '(?:(COMMENT)(?=[ \\t]|$)[ \\t]*)?'
        + '(.*?)'
        + '(?:[ \\t]+(:[[:alnum:]_@#%:]+:))?[ \\t]*$',
    captures: {
        '1': {
            name: 'punctuation.definition.heading.org'
        },
        '2': {
            name: 'keyword.other.todo.org'
        },
        '3': {
            name: 'keyword.other.done.org'
        },
        '4': {
            name: 'keyword.control.priority.org'
        },
        '5': {
            name: 'keyword.other.comment.org'
        },
        '6': {
            patterns: [{ include: '#inline' }]
        },
        '7': {
            patterns: [
                { name: 'punctuation.separator.tag.org', match: ':' },
                { name: 'entity.name.tag.org', match: '[^:]+' }
            ]
        }
    }
});

// org-emphasis-regexp-components: what may come before an opening marker and after a closing one.
const EMPHASIS_PRE = '(?:^|(?<=[-\\s(\'"{]))';
const EMPHASIS_POST = '(?=[-\\s.,:!?;\'")}\\\\\\[]|$)';

const emphasisMarkers = [
    ['bold', '\\*', 'markup.bold.org'],
    ['italic', '/', 'markup.italic.org'],
    ['underline', '_', 'markup.underline.org'],
    ['strikethrough', '\\+', 'markup.strikethrough.org'],
];

const verbatimMarkers = [
    ['code', '~', 'markup.inline.raw.code.org'],
    ['verbatim', '=', 'markup.inline.raw.verbatim.org'],
];

// Opens only when the same line holds a closing marker, and never runs past the line.
const generateEmphasisDefinition = ([name, marker, scope]) => ({
    name: scope,
    begin: `${EMPHASIS_PRE}(${marker})(?=\\S)(?=.*?\\S${marker}${EMPHASIS_POST})`,
    end: `(?!\\G)(?<=\\S)(${marker})${EMPHASIS_POST}|$`,
    beginCaptures: {
        '1': {
            name: `punctuation.definition.${name}.org`
        }
    },
    endCaptures: {
        '1': {
            name: `punctuation.definition.${name}.org`
        }
    },
    patterns: [{ include: '#inline-objects' }]
        .concat(emphasisMarkers.filter(other => other[0] !== name).map(other => ({ include: `#${other[0]}` })))
});

const generateVerbatimDefinition = ([name, marker, scope]) => ({
    name: scope,
    match: `${EMPHASIS_PRE}(${marker})(?=\\S).+?(?<=\\S)(${marker})${EMPHASIS_POST}`,
    captures: {
        '1': {
            name: 'punctuation.definition.raw.org'
        },
        '2': {
            name: 'punctuation.definition.raw.org'
        }
    }
});

// (org-link-types) with the default modules loaded, plus id and attachment.
const linkTypes = [
    'attachment', 'bbdb', 'bibtex', 'docview', 'doi', 'elisp', 'eww', 'file\\+emacs', 'file\\+sys', 'file', 'ftp',
    'gnus', 'help', 'https', 'http', 'id', 'info', 'irc', 'mailto', 'mhe', 'news', 'rmail', 'shell', 'w3m',
].join('|');

// org-link-plain-re: the path may hold balanced brackets and must not end in punctuation.
const LINK_CHAR = '[^\\]\\[\\s()<>]';
const LINK_BRACKETED = `[<(\\[](?:${LINK_CHAR}|[<(\\[]${LINK_CHAR}*[\\])>])*[\\])>]`;

const generateLinkDefinitions = () => [
    {
        name: 'meta.link.angle.org',
        match: `(<)((?:${linkTypes}):[^>\\n]+)(>)`,
        captures: {
            '1': {
                name: 'punctuation.definition.link.begin.org'
            },
            '2': {
                name: 'markup.underline.link.org'
            },
            '3': {
                name: 'punctuation.definition.link.end.org'
            }
        }
    },
    {
        name: 'markup.underline.link.org',
        match: `\\b(?:${linkTypes}):(?:${LINK_CHAR}|${LINK_BRACKETED})+(?:[^[:punct:]\\s]|/|${LINK_BRACKETED})`
    }
];

const buildGrammar = () => {
    const grammarTemplate = fs.readFileSync(`${__dirname}/org.tmLanguage.template.json`);
    const jsonGrammar = JSON.parse(grammarTemplate);
    const languageDefinitions = programmingLanguages.map(generateDefinitionForProgrammingLanguage)
        .concat(markupLanguages.map(generateDefinitionForMarkupLanguage));
    languageDefinitions.push(generateBlockSourceDefinition('unknown', '', null));
    const { repository } = jsonGrammar;
    repository['src-blocks'].patterns = languageDefinitions;
    repository['export-blocks'].patterns = exportBackends.concat([['', null]]).map(generateExportBlockDefinition);
    repository['headings'].patterns = Array.from({ length: HEADING_FACES }, (_, index) => generateHeadingDefinition(index + 1));
    repository['emphasis'].patterns = emphasisMarkers.map(([name]) => ({ include: `#${name}` }));
    emphasisMarkers.forEach(marker => {
        repository[marker[0]] = generateEmphasisDefinition(marker);
    });
    repository['verbatim'].patterns = verbatimMarkers.map(generateVerbatimDefinition);
    repository['plain-links'].patterns = generateLinkDefinitions();
    return JSON.stringify(jsonGrammar, null, 4);
};

const generateGrammar = () => {
    fs.writeFileSync(`${__dirname}/org.tmLanguage.json`, buildGrammar());
};

if (require.main === module) {
    console.log('Regenerating the grammar');
    generateGrammar();
}

module.exports = { buildGrammar };
