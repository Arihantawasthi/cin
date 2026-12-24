import * as vscode from 'vscode';
import { openPanel, refresh } from './panel';

export function activate(context: vscode.ExtensionContext) {
	const show = (doc: vscode.TextDocument) => { openPanel(context); refresh(doc); };

	context.subscriptions.push(
		vscode.commands.registerCommand('cin.open', () => {
			const ed = vscode.window.activeTextEditor;
			if (ed) { show(ed.document); } else { openPanel(context); }
		}),
		vscode.window.onDidChangeActiveTextEditor(ed => {
			if (ed && ed.document.uri.scheme === 'file') { show(ed.document); }
		})
	);

	const ed = vscode.window.activeTextEditor;
	if (ed && ed.document.uri.scheme === 'file') { show(ed.document); }
}

export function deactivate() {}