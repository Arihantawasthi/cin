import * as vscode from 'vscode';
import { explainAll, getCurrentDoc, initPanel, isPanelOpen, openPanel, refresh, repost, updateCursor } from './panel';
import { OutlineCache } from './cache';

export function activate(context: vscode.ExtensionContext) {
	const cache = new OutlineCache(context.globalState);
	initPanel(context, cache);

	// Opens only when asked, and once closed stays closed
	const open = async () => {
		const doc = vscode.window.activeTextEditor?.document;
		openPanel(context);
		if (doc) { await refresh(doc); }
	};
	const refreshCurrent = () => { const doc = getCurrentDoc(); if (doc) { refresh(doc); } };

	context.subscriptions.push(
		cache,
		vscode.commands.registerCommand('cin.open', open),
		vscode.commands.registerCommand('cin.explainFile', async () => {
			await open();
			explainAll();
		}),
		vscode.commands.registerCommand('cin.clearCache', async () => {
			await cache.clear();
			vscode.window.showInformationMessage('cin: saved explanations cleared');
			refreshCurrent();
		}),
		vscode.window.onDidChangeActiveTextEditor(ed => {
			if (ed && isPanelOpen() && ed.document.uri.scheme === 'file' && ed.document !== getCurrentDoc()) { refresh(ed.document); }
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
}
