// Loaded beside the extension by the key-press tests (test/ui/). The tests
// press real keys from outside VS Code, so they need something inside it to
// put a document in front of the keys and to say what the keys did. This
// serves that over HTTP on a local port, written to the file named by
// ORG_KEYS_PROBE_PORT_FILE.

const fs = require('fs');
const http = require('http');
const vscode = require('vscode');

const MAX_OPEN_EDITORS = 20;

const run = (id, ...args) => vscode.commands.executeCommand(id, ...args);

const openTabs = () => vscode.window.tabGroups.all.flatMap(group => group.tabs).length;

function state() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return { editor: false };
    const { document } = editor;
    return {
        editor: true,
        file: document.uri.toString(),
        language: document.languageId,
        text: document.getText(),
        cursor: document.offsetAt(editor.selection.active),
        anchor: document.offsetAt(editor.selection.anchor),
        visible: editor.visibleRanges.map(range => [range.start.line, range.end.line]),
    };
}

let ticks = 0;
const roundTrip = () => run('setContext', 'orgKeysProbe.tick', ++ticks);

// Messages between the extensions and the window keep their order. After one
// round trip, every event the window had sent has reached the extensions;
// after the next, whatever they answered with (context keys above all) has
// reached the window. The third allows for a handler that awaits once.
async function settle() {
    await roundTrip();
    await roundTrip();
    await roundTrip();
    return {};
}

// Throws away every edit, so that nothing is ever left for VS Code to ask
// about saving, and closes whatever a command left open.
async function reset() {
    await run('workbench.action.closeQuickOpen');
    await run('notifications.clearAll');
    const closeNext = async left => {
        if (left === 0 || openTabs() === 0) return;
        await run('workbench.action.revertAndCloseActiveEditor');
        await closeNext(left - 1);
    };
    await closeNext(MAX_OPEN_EDITORS);
    return { tabs: openTabs(), dirty: vscode.workspace.textDocuments.filter(document => document.isDirty).length };
}

// VS Code only works out editorHasSelection when the selection changes, so
// a new file with the cursor at its start inherits what the file before
// left. Selecting everything first makes sure there is a change.
function select(editor, cursor, anchor) {
    const { document } = editor;
    const active = document.positionAt(cursor);
    editor.selection = new vscode.Selection(new vscode.Position(0, 0), document.positionAt(document.getText().length));
    editor.selection = new vscode.Selection(document.positionAt(anchor), active);
    editor.revealRange(new vscode.Range(active, active));
}

// Without a cursor the file is left as VS Code opens it.
async function open({ file, text, cursor, anchor }) {
    await reset();
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    if (document.getText() !== text) throw new Error(`${file} does not hold the text written to it`);
    if (cursor !== undefined) select(editor, cursor, anchor);
    await settle();
    return state();
}

async function configure({ settings }) {
    const update = async ([key, value]) => {
        const dot = key.lastIndexOf('.');
        await vscode.workspace
            .getConfiguration(key.slice(0, dot))
            .update(key.slice(dot + 1), value === null ? undefined : value, vscode.ConfigurationTarget.Global);
    };
    await Object.entries(settings).reduce((done, entry) => done.then(() => update(entry)), Promise.resolve());
    return settle();
}

const ROUTES = {
    '/state': () => state(),
    '/open': open,
    '/reset': reset,
    '/settle': settle,
    '/configure': configure,
    '/command': async ({ id, args = [] }) => ({ result: await run(id, ...args) ?? null }),
};

function body(request) {
    return new Promise(resolve => {
        const chunks = [];
        request.on('data', chunk => chunks.push(chunk));
        request.on('end', () => resolve(chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}));
    });
}

async function answer(request, response) {
    const route = ROUTES[request.url];
    try {
        if (!route) throw new Error(`no route ${request.url}`);
        const result = await route(await body(request));
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(result));
    } catch (error) {
        response.writeHead(500, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: String(error && error.stack || error) }));
    }
}

function activate(context) {
    const portFile = process.env.ORG_KEYS_PROBE_PORT_FILE;
    if (!portFile) return;
    const server = http.createServer(answer);
    server.listen(0, '127.0.0.1', () => fs.writeFileSync(portFile, String(server.address().port)));
    context.subscriptions.push({ dispose: () => server.close() });
}

module.exports = { activate };
