import * as vscode from 'vscode';
import { initPanel, openPanel, refresh, getCurrentDoc, updateCursor, repost } from './panel';
import { OutlineCache } from './cache';

export function activate(context: vscode.ExtensionContext) {
	const cache = new OutlineCache(context.globalState);
	initPanel(context, cache);

	const show = (doc: vscode.TextDocument) => { openPanel(context); refresh(doc); };
	const refreshCurrent = () => { const doc = getCurrentDoc(); if (doc) { refresh(doc); } };

	context.subscriptions.push(
		cache,
		vscode.commands.registerCommand('cin.open', () => {
			const ed = vscode.window.activeTextEditor;
			if (ed) { show(ed.document); } else { openPanel(context); }
		}),
		vscode.commands.registerCommand('cin.clearCache', async () => {
			await cache.clear();
			vscode.window.showInformationMessage('cin: outline cache cleared');
			refreshCurrent();
		}),
		vscode.window.onDidChangeActiveTextEditor(ed => {
			if (ed && ed.document.uri.scheme === 'file') { show(ed.document); }
		}),
		vscode.window.onDidChangeTextEditorSelection(e => updateCursor(e.textEditor)),
		vscode.workspace.onDidSaveTextDocument(doc => {
			if (doc === getCurrentDoc()) { refresh(doc); }
		}),
		vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('cin.fontSize') || e.affectsConfiguration('editor.fontSize')) { repost(); }
			if (['cin.agent', 'cin.claude', 'cin.grok'].some(k => e.affectsConfiguration(k))) { refreshCurrent(); }
		})
	);

	const ed = vscode.window.activeTextEditor;
	if (ed && ed.document.uri.scheme === 'file') { show(ed.document); }
}
