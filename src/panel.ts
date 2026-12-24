import * as vscode from 'vscode';
import { getSymbols, chunkFile } from './chunker';
import { fileHash, summarizeChunk } from './summarizer';
import { getAgent } from './agents';
import { OutlineCache } from './cache';
import { shiftNodes } from './outline';
import { page, renderRow } from './view';
import { esc, runPool } from './utils';
import { Row } from './types';

let panel: vscode.WebviewPanel | undefined;
let currentDoc: vscode.TextDocument | undefined;
let cache: OutlineCache | undefined;
let refreshId = 0;

export function initPanel(c: OutlineCache) { cache = c; }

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

export function getCurrentDoc() { return currentDoc; }

export async function refresh(doc: vscode.TextDocument) {
	currentDoc = doc;
	if (!panel || !cache) { return; }
	const store = cache;
	const id = ++refreshId;
	const title = vscode.workspace.asRelativePath(doc.uri);
	const draw = (rows: Row[]) => {
		if (id === refreshId && panel) { panel.webview.html = page(title, rows.map(renderRow).join('')); }
	};

	try {
		const agent = getAgent();
		const uri = doc.uri.toString();
		const version = doc.version;
		const hash = fileHash(agent, doc.getText());

		// Unchanged file: render straight from cache, no symbols, no agent
		const hit = store.getFile(uri, hash);
		if (hit) {
			draw(hit.map(({ chunk, outline }) => ({
				chunk, summary: outline.summary, children: shiftNodes(outline.children, chunk.start)
			})));
			return;
		}

		const syms = await getSymbols(doc);
		const rows: Row[] = chunkFile(doc, syms).map(chunk => ({ chunk, children: [] }));
		const keys: string[] = [];
		draw(rows);
		await runPool(rows.map((row, i) => ({ row, i })), 3, async ({ row, i }) => {
			try {
				const { key, ...result } = await summarizeChunk(doc, row.chunk, agent, store);
				keys[i] = key;
				Object.assign(row, result);
			} catch (e) {
				row.error = e instanceof Error ? e.message : String(e);
				console.error('summarize failed', e);
			}
			draw(rows);
		});

		const failed = rows.find(r => r.error);
		if (failed) {
			if (id === refreshId) { void vscode.window.showErrorMessage(`cin (${agent.id}): ${failed.error}`); }
		} else if (doc.version === version) {
			// Only record the file entry if the text we hashed is the text we summarized
			store.setFile(uri, hash, rows.map((r, i) => ({ ...r.chunk, key: keys[i] })));
		}
	} catch (e) {
		console.error('refresh failed', e);
		if (panel && id === refreshId) { panel.webview.html = `<pre>${esc(String(e))}</pre>`; }
	}
}
