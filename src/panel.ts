import * as vscode from 'vscode';
import { getSymbols, chunkFile } from './chunker';
import { summarizeChunk } from './summarizer';
import { page, renderRow } from './view';
import { esc, runPool } from './utils';
import { Row } from './types';

let panel: vscode.WebviewPanel | undefined;
let currentDoc: vscode.TextDocument | undefined;
let refreshId = 0;

export function openPanel(ctx: vscode.ExtensionContext) {
	if (panel) {
		panel.reveal(vscode.ViewColumn.Beside, true);
		return;
	}
	panel = vscode.window.createWebviewPanel(
		'semanticOutline', 'Semantic Outline',
		{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
		{ enableScripts: true, retainContextWhenHidden: true }
	);
	panel.webview.onDidReceiveMessage(async msg => {
		if (msg.type !== 'jump' || !currentDoc) { return; }
		const range = new vscode.Range(msg.start, 0, msg.end, 0);
		const ed = await vscode.window.showTextDocument(currentDoc, {
			viewColumn: vscode.ViewColumn.One, selection: range, preserveFocus: false
		});
		ed.revealRange(range, vscode.TextEditorRevealType.InCenter);
	}, null, ctx.subscriptions);
	panel.onDidDispose(() => (panel = undefined), null, ctx.subscriptions);
}

export async function refresh(doc: vscode.TextDocument) {
	currentDoc = doc;
	if (!panel) { return; }
	const id = ++refreshId;
	const title = vscode.workspace.asRelativePath(doc.uri);
	try {
		const syms = await getSymbols(doc);
		const rows: Row[] = chunkFile(doc, syms).map(chunk => ({ chunk, children: [] }));
		const draw = () => {
			if (id === refreshId && panel) { panel.webview.html = page(title, rows.map(renderRow).join('')); }
		};
		draw();
		await runPool(rows, 3, async row => {
			try { Object.assign(row, await summarizeChunk(doc, row.chunk)); }
			catch (e) { row.error = String(e); console.error('summarize failed', e); }
			draw();
		});
	} catch (e) {
		console.error('refresh failed', e);
		if (panel) { panel.webview.html = `<pre>${esc(String(e))}</pre>`; }
	}
}