'use strict';
import * as vscode from 'vscode';
import { registerAgenda } from './agenda-commands';
import { executeSrcBlockAtCursor, registerBabel } from './babel-commands';
import { registerCaptureRefileLinks, setCaptureDateParser } from './capture-commands';
import { registerExport } from './export-commands';
import { agendaHooks, captureDate } from './feature-hooks';
import { registerHighlight } from './highlight';
import * as LinkFunctions from './link-functions';
import { registerMarkup } from './markup-functions';
import { registerModifyContext } from './modify-context';
import { registerContextKeys } from './org-context';
import { OrgFoldingAndOutlineProvider } from './org-folding-and-outline-provider';
import { addCtrlCCtrlCHandler, registerOrgKeys } from './org-keys';
import * as PascuaneseFunctions from './pascuanese-functions';
import { registerSparseTree, removeHighlightsWithCtrlC } from './sparse-tree';
import { registerSparseView } from './sparse-view';
import { registerStructure } from './structure-commands';
import { registerSubtrees } from './subtree-commands';
import { registerTables } from './table-commands';
import { registerTasks } from './task-commands';
import { registerTime } from './time-commands';
import * as TimestampFunctions from './timestamp-functions';
import { registerVisibility } from './visibility';

const TEXT_EDITOR_COMMANDS: [string, (editor: vscode.TextEditor, edit: vscode.TextEditorEdit) => void][] = [
    ['org.openLink', LinkFunctions.openLink],
    ['org.clockin', TimestampFunctions.clockIn],
    ['org.clockout', TimestampFunctions.clockOut],
    ['org.updateclock', TimestampFunctions.updateClock],
    ['org.butterfly', PascuaneseFunctions.butterfly],
];

export function activate(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        ...TEXT_EDITOR_COMMANDS.map(([id, handler]) =>
            vscode.commands.registerTextEditorCommand(id, handler),
        ),
    );

    registerContextKeys(context);
    registerMarkup(context);
    registerVisibility(context);
    registerSparseView(context);
    registerSparseTree(context);
    addCtrlCCtrlCHandler(removeHighlightsWithCtrlC);
    registerHighlight(context);
    registerStructure(context);
    registerSubtrees(context);
    registerTables(context);
    registerBabel(context);
    addCtrlCCtrlCHandler(executeSrcBlockAtCursor);
    registerTasks(context);
    registerTime(context);
    registerModifyContext(context);
    registerOrgKeys(context);
    registerCaptureRefileLinks(context);
    setCaptureDateParser(captureDate);
    registerAgenda(context, agendaHooks);
    registerExport(context);

    const provider = new OrgFoldingAndOutlineProvider();
    context.subscriptions.push(
        vscode.languages.registerFoldingRangeProvider('org', provider),
        vscode.languages.registerDocumentSymbolProvider('org', provider),
        vscode.languages.registerDocumentLinkProvider(
            { language: 'org' },
            new LinkFunctions.OrgDocumentLinkProvider(),
        ),
    );
}

export function deactivate() {}
