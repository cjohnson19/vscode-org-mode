import * as vscode from 'vscode';
import * as Utils from './utils';

export function insertHeadingRespectContent(textEditor: vscode.TextEditor, edit: vscode.TextEditorEdit) {
    const document = textEditor.document;
    const cursorPos = Utils.getCursorPosition();

    // As in Org, the new heading is a sibling of the heading whose section holds the
    // cursor and goes after that heading's whole subtree. Text before the first header
    // has no such heading: a top-level heading goes after that text.
    const headerLine = Utils.findSectionHeaderLine(document, cursorPos.line);
    const sectionStart = new vscode.Position(headerLine ?? cursorPos.line, 0);
    const headerPrefix = Utils.getHeaderPrefix(Utils.getLine(document, sectionStart));
    const insertPos = Utils.findEndOfContent(document, sectionStart, headerPrefix);

    edit.insert(insertPos, "\n" + (headerPrefix || "*") + " ");
    Utils.moveToEndOfLine(textEditor, insertPos);
    textEditor.revealRange(new vscode.Range(insertPos, insertPos));     // jump screen so cursor is in view
}

export function insertChild(textEditor: vscode.TextEditor, edit: vscode.TextEditorEdit) {
    const cursorPos = Utils.getCursorPosition();
    const curLine = Utils.getLine(textEditor.document, cursorPos);
    const endOfLine = curLine.length;
    const headerPrefix = Utils.getHeaderPrefix(curLine);
    const insertPos = new vscode.Position(cursorPos.line, endOfLine);

    if(headerPrefix) {
        edit.insert(insertPos, "\n" + headerPrefix.trim() + "* ");
        Utils.moveToEndOfLine(textEditor, new vscode.Position(insertPos.line, 0));
        textEditor.revealRange(new vscode.Range(insertPos, insertPos));     // jump screen so cursor is in view
    }
}

export function demoteLine(textEditor: vscode.TextEditor, edit: vscode.TextEditorEdit) {
    const cursorPos = Utils.getCursorPosition();
    const curLine = Utils.getLine(textEditor.document, cursorPos);
    const headerPrefix = Utils.getHeaderPrefix(curLine);
    const insertPos = new vscode.Position(cursorPos.line, 0);
    if(headerPrefix) {
        edit.insert(insertPos, "*");
    }
}

export function promoteLine(textEditor: vscode.TextEditor, edit: vscode.TextEditorEdit) {
    const cursorPos = Utils.getCursorPosition();
    const curLine = Utils.getLine(textEditor.document, cursorPos);
    const headerPrefix = Utils.getHeaderPrefix(curLine);
    const insertPos = new vscode.Position(cursorPos.line, 0);

    if(headerPrefix && headerPrefix !== "* ") {
        const deleteRange = new vscode.Range(insertPos, new vscode.Position(insertPos.line, 1));
        edit.delete(deleteRange);
    }
}