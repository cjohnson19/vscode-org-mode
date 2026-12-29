import { iterate } from "../iterate";
import { Param, hasParam, paramText, resultParams, resultType } from "./header-args";
import { importResults } from "./table";
import {
  BabelValue,
  HLINE,
  displayText,
  isHline,
  isList,
  lispNumber,
  lispText,
  readLispData,
} from "./values";
import { Variable } from "./vars";

export interface PlanFile {
  path: string;
  text: string;
  executable?: boolean;
}

/** Everything needed to run a block, for whoever can start a process. */
export interface ExecutionPlan {
  /** A command line for the system shell, as `org-babel-eval` runs one. */
  command: string;
  stdin: string;
  /** Files to write before the command starts. */
  files: PlanFile[];
  /** The file the program leaves its value in; standard output is the result when null. */
  resultFile: string | null;
  /** The Babel value of what the program wrote. */
  read: (raw: string) => BabelValue;
}

export interface Environment {
  /** A name for a new temporary file, as `org-babel-temp-file` gives one. */
  tempFile: (prefix: string) => string;
  /** The user's shell, which runs blocks whose language is "shell". */
  shell: string;
}

export interface Request {
  /** The block's code with noweb references expanded. */
  body: string;
  params: Param[];
  variables: Variable[];
  /** The program that runs the language: the setting, else the language's default. */
  program: string;
  /** Text given to the program on standard input for `:stdin`. */
  stdin: string | null;
  environment: Environment;
}

export interface Language {
  /** The program Org runs for the language. */
  program: string;
  /** The header argument that names another program for one block. */
  programParam?: string;
  plan: (request: Request) => ExecutionPlan;
  /** `org-babel-variable-assignments:LANG`, which tangling shares with running. */
  assignments: (variables: Variable[], params: Param[], program: string) => string[];
}

export const shellQuote = (argument: string): string =>
  `'${argument.replace(/'/g, "'\"'\"'")}'`;

const optional = (text: string | null): string[] => (text === null ? [] : [text]);

/** `org-babel-expand-body:generic`. */
export const expandBody = (
  body: string,
  params: Param[],
  variableLines: string[],
): string =>
  [
    ...optional(paramText(params, "prologue")),
    ...variableLines,
    body,
    ...optional(paramText(params, "epilogue")),
  ].join("\n");

/** `org-babel-result-cond`: whether the raw output stays a string instead of being read as data. */
export const keepsRawResult = (words: string[]): boolean =>
  ["scalar", "verbatim", "html", "code", "pp", "file"].some((word) => words.includes(word)) ||
  (["output", "raw", "org", "drawer"].some((word) => words.includes(word)) &&
    !words.includes("table"));

/** The inside of a string in a script's output, as the inside of a Lisp string. */
const lispStringBody = (text: string, single: boolean): string =>
  text.replace(/\\([\s\S])|"/g, (match, escaped: string | undefined) => {
    if (escaped === undefined) return single ? '\\"' : match;
    if (single && escaped === "'") return "'";
    if (escaped === '"') return single ? '\\\\\\"' : '\\"';
    return escaped === "\\" ? "\\\\" : `\\\\${escaped}`;
  });

const SCRIPT_PIECE = /'(?:[^'\\]|\\[\s\S])*'|"(?:[^"\\]|\\[\s\S])*"|[^'"]+|['"]/g;

/**
 * `org-babel--script-escape-inner`: a list as scripting languages print it,
 * turned into the text of a Lisp list. Undefined where Org gives up: a
 * backslash outside a string, or a string left open.
 */
const lispListText = (text: string): string | undefined => {
  const converted = (text.match(SCRIPT_PIECE) ?? []).map((piece) => {
    if (piece.length >= 2 && /^['"]/.test(piece)) {
      return `"${lispStringBody(piece.slice(1, -1), piece[0] === "'")}"`;
    }
    if (piece.length === 1 && /['"]/.test(piece)) return undefined;
    if (piece.includes("\\")) return undefined;
    return piece.replace(/[[{]/g, "(").replace(/[\]}]/g, ")").replace(/,/g, " ");
  });
  return converted.some((piece) => piece === undefined) ? undefined : converted.join("");
};

const bracketed = (text: string): boolean =>
  text.length >= 2 &&
  ["[]", "{}", "()"].some((pair) => text[0] === pair[0] && text.endsWith(pair[1]));

const quotedAll = (text: string): boolean =>
  text.length > 2 &&
  ["'", '"'].some((quote) => text[0] === quote && text.endsWith(quote));

const readOr = (text: string, value: BabelValue | undefined): BabelValue =>
  value === undefined ? text : value;

/**
 * `org-babel-read` with Lisp evaluation, for the Lisp the port can read:
 * quoted data, of which Emacs reads the first form and drops the rest.
 */
const readEvaluated = (
  text: string,
  symbols: Record<string, BabelValue>,
): BabelValue => {
  if (text.trim() === "") return text;
  const number = lispNumber(text);
  if (number !== null) return number;
  if (/^['`]/.test(text)) return readOr(text, readLispData(text, symbols, true));
  if (/^\s*"[\s\S]*"\s*$/.test(text)) return readOr(text, readLispData(text, symbols));
  return text;
};

/**
 * `org-babel-script-escape`: a list or string as Python, Ruby and the like
 * print it, read as a Babel value. What does not read stays a string.
 */
export const scriptEscape = (
  text: string,
  symbols: Record<string, BabelValue> = {},
): BabelValue => {
  if (bracketed(text)) {
    const list = lispListText(text);
    return list === undefined ? text : readEvaluated(`'${list}`, symbols);
  }
  if (quotedAll(text)) {
    const inner = lispListText(text);
    return inner === undefined ? text : readEvaluated(inner, symbols);
  }
  return readEvaluated(text, symbols);
};

const lastOutputLine = (output: string): string =>
  output.split("\n").filter((line) => line !== "").slice(-1)[0] ?? "";

const echoText = (value: BabelValue): string =>
  typeof value === "string" ? value : lispText(value);

const isTable = (value: BabelValue): value is BabelValue[] =>
  isList(value) && (value.length === 0 || isList(value[0]) || isHline(value[0]));

/** `org-babel-sh-var-to-string`. */
export const shellText = (
  value: BabelValue,
  separator: string,
  hline: string | null,
): string => {
  if (value === null) return "";
  if (isTable(value)) {
    return value
      .filter((row) => !isHline(row) || hline !== null)
      .map((row) =>
        isList(row) ? row.map(displayText).join(separator) : (hline as string),
      )
      .join("\n");
  }
  return isList(value) ? value.map(echoText).join("\n") : echoText(value);
};

export const shellAssignments = (
  variables: Variable[],
  params: Param[],
  shell: string,
): string[] => {
  const separator = paramText(params, "separator") ?? "\t";
  const hline =
    paramText(params, "hlines") === "yes"
      ? (paramText(params, "hline-string") ?? "hline")
      : null;
  const quoted = (value: BabelValue): string =>
    shellQuote(shellText(value, separator, hline));
  return variables.map(({ name, value }) => {
    if (shell.endsWith("bash") && isList(value) && value.length > 0) {
      const first = value[0];
      return isList(first) && first.length >= 2
        ? [
            `unset ${name}`,
            `declare -A ${name}`,
            value
              .filter(isList)
              .map((row) => `${name}[${quoted(row[0])}]=${quoted(row.slice(1))}`)
              .join("\n"),
          ].join("\n")
        : `unset ${name}\ndeclare -a ${name}=( ${value.map(quoted).join(" ")} )`;
    }
    return shell.endsWith("fish")
      ? `set ${name} ${quoted(value)}`
      : `${name}=${quoted(value)}`;
  });
};

/** `org-babel-sh-evaluate` without a session. */
const shellPlan = (shell: string) => (request: Request): ExecutionPlan => {
  const { params, environment } = request;
  const words = resultParams(params);
  const exitStatus = words.includes("value");
  const body =
    expandBody(request.body, params, shellAssignments(request.variables, params, shell)) +
    (exitStatus ? "\necho $?" : "");
  const shebang = paramText(params, "shebang") ?? "";
  const cmdline = paramText(params, "cmdline");
  const padline = paramText(params, "padline") === "no" ? "" : "\n";
  const read = (raw: string): BabelValue => {
    const results = exitStatus ? lastOutputLine(raw) : raw;
    return keepsRawResult(words) ? results : importResults(results);
  };
  if (request.stdin !== null || cmdline !== null) {
    const script = environment.tempFile("sh-script-");
    const text = (shebang === "" ? "" : `${shebang}\n`) + padline + body;
    const invoked = `${shellQuote(script)}${cmdline === null ? "" : ` ${cmdline}`}`;
    return {
      command: shebang === "" ? `${shell} -c ${shellQuote(invoked)}` : invoked,
      stdin: request.stdin ?? "",
      files: [{ path: script, text, executable: true }],
      resultFile: null,
      read,
    };
  }
  if (shebang.trim() !== "") {
    const script = environment.tempFile("sh-script-");
    return {
      command: shellQuote(script),
      stdin: "\n",
      files: [{ path: script, text: `${shebang}\n${padline}${body}`, executable: true }],
      resultFile: null,
      read,
    };
  }
  return { command: shell, stdin: `${body.trim()}\n`, files: [], resultFile: null, read };
};

const shellLanguage = (name: string | null): Language => ({
  program: name ?? "",
  plan: (request) => shellPlan(request.program)(request),
  assignments: shellAssignments,
});

/** `org-babel-python--def-format-value`. */
const PYTHON_FORMAT_VALUE = `def __org_babel_python_format_value(result, result_file, result_params):
    with open(result_file, 'w') as f:
        if 'graphics' in result_params:
            result.savefig(result_file)
        elif 'pp' in result_params:
            import pprint
            f.write(pprint.pformat(result))
        elif 'list' in result_params and isinstance(result, dict):
            f.write(str(['{} :: {}'.format(k, v) for k, v in result.items()]))
        else:
            if not set(result_params).intersection(['scalar', 'verbatim', 'raw']):
                def dict2table(res):
                    if isinstance(res, dict):
                        return [(k, dict2table(v)) for k, v in res.items()]
                    elif isinstance(res, list) or isinstance(res, tuple):
                        return [dict2table(x) for x in res]
                    else:
                        return res
                if 'table' in result_params:
                    result = dict2table(result)
                try:
                    import pandas
                except ImportError:
                    pass
                else:
                    if isinstance(result, pandas.DataFrame) and 'table' in result_params:
                        result = [[result.index.name or ''] + list(result.columns)] + [None] + [[i] + list(row) for i, row in result.iterrows()]
                    elif isinstance(result, pandas.Series) and 'table' in result_params:
                        result = list(result.items())
                try:
                    import numpy
                except ImportError:
                    pass
                else:
                    if isinstance(result, numpy.ndarray):
                        if 'table' in result_params:
                            result = result.tolist()
                        else:
                            result = repr(result)
            f.write(str(result))`;

type Quote = "'" | '"' | "'''" | '"""' | null;

const QUOTES: Exclude<Quote, null>[] = ["'''", '"""', "'", '"'];

interface Scan {
  at: number;
  quote: Quote;
}

/** The string, if any, that Python is still inside after `line`, having started it in `open`. */
const pythonStringAfter = (line: string, open: Quote): Quote => {
  const { quote } = iterate<Scan>({ at: 0, quote: open }, ({ at, quote: inside }) => {
    if (at >= line.length) return undefined;
    if (inside === null) {
      if (line[at] === "#") return { at: line.length, quote: null };
      const opening = QUOTES.find((candidate) => line.startsWith(candidate, at));
      return opening
        ? { at: at + opening.length, quote: opening }
        : { at: at + 1, quote: null };
    }
    if (line[at] === "\\") return { at: at + 2, quote: inside };
    return line.startsWith(inside, at)
      ? { at: at + inside.length, quote: null }
      : { at: at + 1, quote: inside };
  });
  return quote !== null && quote.length === 3 ? quote : null;
};

const PYTHON_INDENT = 4;

const columnsOf = (line: string): number =>
  [...(/^[ \t]*/.exec(line)?.[0] ?? "")].reduce(
    (column, char) => (char === "\t" ? column + 8 - (column % 8) : column + 1),
    0,
  );

/**
 * `org-babel-python--shift-right`: the body indented to sit inside a
 * function, leaving alone the lines that continue a string.
 */
export const pythonShiftRight = (body: string): string =>
  body
    .split("\n")
    .reduce<{ lines: string[]; open: Quote }>(
      ({ lines, open }, line) => ({
        lines: [
          ...lines,
          open !== null
            ? line
            : line.trim() === ""
              ? ""
              : " ".repeat(columnsOf(line) + PYTHON_INDENT) + line.replace(/^[ \t]+/, ""),
        ],
        open: pythonStringAfter(line, open),
      }),
      { lines: [], open: null },
    )
    .lines.join("\n");

/** `org-babel-python-var-to-python`. */
export const pythonValue = (value: BabelValue): string => {
  if (value === null) return "[]";
  if (isList(value)) return `[${value.map(pythonValue).join(", ")}]`;
  if (isHline(value)) return "None";
  return typeof value === "string" && /[\n\r]/.test(value)
    ? `""${lispText(value)}""`
    : lispText(value);
};

export const pythonAssignments = (variables: Variable[]): string[] =>
  variables.map(({ name, value }) => `${name}=${pythonValue(value)}`);

/** `org-babel-python-table-or-string`. */
export const pythonRead = (raw: string): BabelValue =>
  raw.startsWith("{") ? raw : scriptEscape(raw, { None: HLINE });

/** `org-babel-python-evaluate-external-process`. */
const pythonPlan = (request: Request): ExecutionPlan => {
  const { params, environment, program } = request;
  const words = resultParams(params);
  const value = resultType(params) === "value";
  const returned = value ? paramText(params, "return") : null;
  const body =
    expandBody(request.body, params, pythonAssignments(request.variables)) +
    (returned === null ? "" : `\nreturn ${returned}`);
  const preamble = paramText(params, "preamble");
  const lead = preamble === null ? "" : `${preamble}\n`;
  const read = (raw: string): BabelValue =>
    keepsRawResult(words) ? raw : pythonRead(raw);
  if (!value) {
    return { command: program, stdin: `${lead}${body}\n`, files: [], resultFile: null, read };
  }
  const resultFile = environment.tempFile("python-");
  const stdin =
    `${lead}${PYTHON_FORMAT_VALUE}\ndef main():\n${pythonShiftRight(body)}\n\n` +
    `__org_babel_python_format_value(main(), '${resultFile}', ${pythonValue(words)})\n`;
  return { command: program, stdin, files: [], resultFile, read };
};

/** `org-babel-js-var-to-js`. */
export const jsValue = (value: BabelValue): string =>
  value === null
    ? "[]"
    : isList(value)
      ? `[${value.map(jsValue).join(", ")}]`
      : lispText(value).replace(/\n/g, "\\n");

export const jsAssignments = (variables: Variable[]): string[] =>
  variables.map(({ name, value }) => `var ${name}=${jsValue(value)};`);

/** `org-babel-js-read`. */
export const jsRead = (raw: string): BabelValue => {
  if (raw.startsWith("[") && raw.endsWith("]")) {
    const list = raw
      .replace(/'/g, '"')
      .replace(/,\s/g, " ")
      .replace(/\]/g, ")")
      .replace(/\[/g, "(");
    return readOr(raw, readLispData(`'${list}`, {}, true));
  }
  return readEvaluated(raw, {});
};

/** `org-babel-execute:js` without a session. */
const jsPlan = (request: Request): ExecutionPlan => {
  const { params, environment, program } = request;
  const words = resultParams(params);
  const body = expandBody(request.body, params, jsAssignments(request.variables));
  const script = environment.tempFile("js-script-");
  const text =
    resultType(params) === "value"
      ? `require('process').stdout.write(require('util').inspect(function(){${body}\n}()));`
      : body;
  return {
    command: `${program} ${shellQuote(script)}`,
    stdin: "\n",
    files: [{ path: script, text }],
    resultFile: null,
    read: (raw) => (keepsRawResult(words) ? raw : jsRead(raw)),
  };
};

/** `org-babel-ruby-var-to-ruby`. */
export const rubyValue = (value: BabelValue): string => {
  if (value === null) return "[]";
  if (isList(value)) return `[${value.map(rubyValue).join(", \n")}]`;
  return isHline(value) ? "nil" : lispText(value);
};

export const rubyAssignments = (variables: Variable[]): string[] =>
  variables.map(({ name, value }) => `${name}=${rubyValue(value)}`);

/** `org-babel-ruby-table-or-string`: nil among the rows stands for a rule. */
export const rubyRead = (raw: string): BabelValue => {
  const value = scriptEscape(raw);
  return isList(value) ? value.map((row) => (row === null ? HLINE : row)) : value;
};

/** `org-babel-ruby-evaluate` without a session. */
const rubyPlan = (request: Request): ExecutionPlan => {
  const { params, environment, program } = request;
  const words = resultParams(params);
  const body = expandBody(request.body, params, rubyAssignments(request.variables));
  const read = (raw: string): BabelValue =>
    keepsRawResult(words) ? raw : rubyRead(raw);
  if (resultType(params) === "output") {
    return { command: program, stdin: `${body}\n`, files: [], resultFile: null, read };
  }
  const resultFile = environment.tempFile("ruby-");
  const stdin = `
def main()
${body}
end
results = main()
File.open('${resultFile}', 'w'){ |f| f.write((results.class == String) ? results : results.inspect) }

`;
  return { command: program, stdin, files: [], resultFile, read };
};

/** `org-babel-perl--var-to-perl`. */
const perlValue = (value: BabelValue, level: number): string => {
  const prefix = " ".repeat(2 * level);
  const entries = value === null ? [] : isList(value) ? value : null;
  const text =
    entries === null
      ? `q(${displayText(value)})`
      : `[\n${entries.map((entry) => perlValue(entry, level + 1)).join("")}${prefix}]`;
  return prefix + text + (level === 0 ? "" : ",\n");
};

export const perlAssignments = (variables: Variable[]): string[] =>
  variables.map(
    ({ name, value }) =>
      `my $${name}=${isList(value) || value === null ? "\n" : ""}${perlValue(value, 0)};\n`,
  );

/** `org-babel-perl-evaluate`. */
const perlPlan = (request: Request): ExecutionPlan => {
  const { params, environment, program } = request;
  const words = resultParams(params);
  const body = expandBody(request.body, params, perlAssignments(request.variables));
  const read = (raw: string): BabelValue =>
    keepsRawResult(words) ? raw : importResults(raw, "tab");
  if (resultType(params) === "output") {
    return { command: program, stdin: `${body}\n`, files: [], resultFile: null, read };
  }
  const resultFile = environment.tempFile("perl-");
  const stdin = `{
    my $babel_sub = sub {
        ${body}
    };
    open my $BOH, qq(>${resultFile}) or die qq(Perl: Could not open output file.$/);
    my $rv = &$babel_sub();
    my $rt = ref $rv;
    select $BOH;
    if (qq(ARRAY) eq $rt) {
        local $\\=$/;
        local $,=qq(\t);
	foreach my $rv ( @$rv ) {
	    my $rt = ref $rv;
	    if (qq(ARRAY) eq $rt) {
		print @$rv;
	    } else {
		print $rv;
	    }
	}
    } else {
	print $rv;
    }
}
`;
  return { command: program, stdin, files: [], resultFile, read };
};

/** `org-babel-shell-names`. */
const SHELLS = ["sh", "bash", "zsh", "fish", "csh", "ash", "dash", "ksh", "mksh", "posh"];

const LANGUAGES: Record<string, Language> = {
  ...SHELLS.reduce<Record<string, Language>>(
    (all, name) => ({ ...all, [name]: shellLanguage(name) }),
    {},
  ),
  shell: shellLanguage(null),
  python: {
    program: "python3",
    programParam: "python",
    plan: pythonPlan,
    assignments: pythonAssignments,
  },
  js: { program: "node", programParam: "cmd", plan: jsPlan, assignments: jsAssignments },
  ruby: {
    program: "ruby",
    programParam: "ruby",
    plan: rubyPlan,
    assignments: rubyAssignments,
  },
  perl: { program: "perl", plan: perlPlan, assignments: perlAssignments },
};

/**
 * A language known only from `org.babel.commands`: the code goes to the
 * command on standard input and what it prints is the result.
 */
const genericLanguage = (program: string): Language => ({
  program,
  plan: (request) => {
    const words = resultParams(request.params);
    return {
      command: request.program,
      stdin: `${expandBody(request.body, request.params, [])}\n`,
      files: [],
      resultFile: null,
      read: (raw) => (keepsRawResult(words) ? raw : importResults(raw)),
    };
  },
  assignments: () => [],
});

/** The way to run `language`, when it is built in or `commands` names a program for it. */
export const languageOf = (
  language: string,
  commands: Record<string, string>,
): Language | null =>
  Object.prototype.hasOwnProperty.call(LANGUAGES, language)
    ? LANGUAGES[language]
    : typeof commands[language] === "string" && commands[language] !== ""
      ? genericLanguage(commands[language])
      : null;

/** The program for one block: its own header argument, the setting, the default, the user's shell. */
export const programOf = (
  language: string,
  backend: Language,
  params: Param[],
  commands: Record<string, string>,
  shell: string,
): string =>
  (backend.programParam !== undefined && hasParam(params, backend.programParam)
    ? paramText(params, backend.programParam)
    : null) ??
  (typeof commands[language] === "string" && commands[language] !== ""
    ? commands[language]
    : backend.program || shell);
