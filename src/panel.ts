import * as vscode from 'vscode';
import * as path from 'path';
import { getSymbols, chunkFile } from './chunker';
import { cachedChunk, fileHash, summarizeChunk } from './summarizer';
import { getAgent } from './agents';
import { OutlineCache } from './cache';
import { shiftNodes } from './outline';
import { page } from './view';
import { runPool } from './utils';
import { Row } from './types';

type Phase = 'idle' | 'indexing' | 'summarizing' | 'done' | 'error';

/** Everything the webview needs to draw itself. Sent whole on every change. */
type ViewState = {
	file?: { uri: string; name: string; dir: string };
	agent?: { id: string; model: string };
	phase: Phase;
	fromCache: boolean;
	rows: Row[];
	error?: string;
	cursor?: number;
};

let panel: vscode.WebviewPanel | undefined;
let currentDoc: vscode.TextDocument | undefined;
let cache: OutlineCache | undefined;
let refreshId = 0;
let state: ViewState = { phase: 'idle', fromCache: false, rows: [] };
let hoverDeco: vscode.TextEditorDecorationType | undefined;
let flashDeco: vscode.TextEditorDecorationType | undefined;

export function initPanel(ctx: vscode.ExtensionContext, c: OutlineCache) {
	cache = c;
	hoverDeco = vscode.window.createTextEditorDecorationType({
		isWholeLine: true,
		backgroundColor: new vscode.ThemeColor('editor.rangeHighlightBackground'),
		overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.rangeHighlightForeground'),
		overviewRulerLane: vscode.OverviewRulerLane.Full,
	});
	flashDeco = vscode.window.createTextEditorDecorationType({
		isWholeLine: true,
		backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
	});
	ctx.subscriptions.push(hoverDeco, flashDeco);
}

export function openPanel(ctx: vscode.ExtensionContext) {
	if (panel) {
		panel.reveal(vscode.ViewColumn.Beside, true);
		return;
	}
	panel = vscode.window.createWebviewPanel(
		'cinOutline', 'Outline',
		{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
		{
			enableScripts: true,
			retainContextWhenHidden: true,
			localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')],
		}
	);
	panel.iconPath = new vscode.ThemeIcon('list-tree');
	panel.webview.html = page(panel.webview, ctx.extensionUri);
	panel.webview.onDidReceiveMessage(onMessage, null, ctx.subscriptions);
	panel.onDidChangeViewState(e => { if (!e.webviewPanel.visible) { setHover(); } }, null, ctx.subscriptions);
	panel.onDidDispose(() => { panel = undefined; setHover(); }, null, ctx.subscriptions);
}

export function getCurrentDoc() { return currentDoc; }

/** Lets the webview highlight the block under the editor cursor. */
export function updateCursor(ed: vscode.TextEditor) {
	if (ed.document !== currentDoc) { return; }
	state.cursor = ed.selection.active.line;
	void panel?.webview.postMessage({ type: 'cursor', line: state.cursor });
}

function post() {
	const fontSize = vscode.workspace.getConfiguration('cin').get<number>('fontSize', 14);
	void panel?.webview.postMessage({ type: 'state', state, fontSize });
}

/** Re-sends the current state, e.g. after a display-only setting changed. */
export function repost() { post(); }

function editorFor(doc: vscode.TextDocument) {
	return vscode.window.visibleTextEditors.find(e => e.document === doc);
}

async function onMessage(msg: any) {
	switch (msg?.type) {
		case 'ready': post(); break;
		case 'jump': await jump(msg.start, msg.end, !!msg.preserveFocus); break;
		case 'hover': setHover(msg.start, msg.end); break;
		case 'refresh': if (currentDoc) { void refresh(currentDoc); } break;
		case 'regenerate': if (currentDoc) { void refresh(currentDoc, { force: true }); } break;
		case 'openSettings': void vscode.commands.executeCommand('workbench.action.openSettings', 'cin.'); break;
		case 'copy': await vscode.env.clipboard.writeText(String(msg.text ?? '')); break;
	}
}

function lineRange(doc: vscode.TextDocument, start: unknown, end: unknown): vscode.Range | undefined {
	if (!Number.isInteger(start) || !Number.isInteger(end)) { return undefined; }
	const last = doc.lineCount - 1;
	const s = Math.max(0, Math.min(last, start as number));
	const e = Math.max(s, Math.min(last, end as number));
	return new vscode.Range(s, 0, e, doc.lineAt(e).text.length);
}

async function jump(start: unknown, end: unknown, preserveFocus: boolean) {
	const doc = currentDoc;
	const range = doc && lineRange(doc, start, end);
	if (!doc || !range) { return; }
	const pos = new vscode.Position(range.start.line, doc.lineAt(range.start.line).firstNonWhitespaceCharacterIndex);
	const ed = await vscode.window.showTextDocument(doc, {
		viewColumn: editorFor(doc)?.viewColumn ?? vscode.ViewColumn.One,
		selection: new vscode.Selection(pos, pos),
		preserveFocus,
	});
	ed.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
	const deco = flashDeco;
	if (deco) {
		ed.setDecorations(deco, [range]);
		setTimeout(() => ed.setDecorations(deco, []), 650);
	}
}

/** Mirrors the hovered outline block as a highlight in the editor. No args clears it. */
function setHover(start?: unknown, end?: unknown) {
	if (!hoverDeco) { return; }
	const range = currentDoc && lineRange(currentDoc, start, end);
	for (const ed of vscode.window.visibleTextEditors) {
		ed.setDecorations(hoverDeco, range && ed.document === currentDoc ? [range] : []);
	}
}

export async function refresh(doc: vscode.TextDocument, opts: { force?: boolean } = {}) {
	currentDoc = doc;
	if (!panel || !cache) { return; }
	const store = cache;
	const id = ++refreshId;
	const uri = doc.uri.toString();
	const dir = path.posix.dirname(vscode.workspace.asRelativePath(doc.uri).replace(/\\/g, '/'));
	const file = { uri, name: path.basename(doc.uri.fsPath), dir: dir === '.' ? '' : dir };
	const sameFile = state.file?.uri === uri;
	panel.title = `Outline · ${file.name}`;
	setHover();

	const set = (patch: Partial<ViewState>) => {
		if (id !== refreshId) { return; }
		state = { ...state, ...patch };
		post();
	};

	try {
		const agent = getAgent();
		const base = { file, agent: { id: agent.id, model: agent.model }, cursor: editorFor(doc)?.selection.active.line, error: undefined };
		const version = doc.version;
		const hash = fileHash(agent, doc.getText());

		// Unchanged file: render straight from cache, no symbols, no agent
		const hit = opts.force ? undefined : store.getFile(uri, hash);
		if (hit) {
			set({
				...base, phase: 'done', fromCache: true,
				rows: hit.map(({ chunk, outline }) => ({
					chunk, summary: outline.summary, children: shiftNodes(outline.children, chunk.start), cached: true,
				})),
			});
			return;
		}

		// Keep the previous outline of this file on screen while symbols load
		set({ ...base, phase: 'indexing', fromCache: false, rows: sameFile && !opts.force ? state.rows : [] });
		const syms = await getSymbols(doc);
		if (id !== refreshId) { return; }

		const rows: Row[] = chunkFile(doc, syms).map(chunk => ({ chunk, children: [] }));
		const keys: string[] = [];
		if (!opts.force) {
			rows.forEach((row, i) => {
				const hitChunk = cachedChunk(doc, row.chunk, agent, store);
				if (hitChunk) {
					const { key, ...result } = hitChunk;
					keys[i] = key;
					Object.assign(row, result);
				}
			});
		}
		set({ phase: 'summarizing', rows });

		const todo = rows.map((row, i) => ({ row, i })).filter(({ i }) => !keys[i]);
		await runPool(todo, 3, async ({ row, i }) => {
			if (id !== refreshId) { return; } // superseded: stop spending agent calls
			try {
				const { key, ...result } = await summarizeChunk(doc, row.chunk, agent, store, opts.force);
				keys[i] = key;
				Object.assign(row, result);
			} catch (e) {
				row.error = e instanceof Error ? e.message : String(e);
				console.error('summarize failed', e);
			}
			set({ rows });
		});
		if (id !== refreshId) { return; }

		set({ phase: 'done' });
		if (!rows.some(r => r.error) && doc.version === version) {
			// Only record the file entry if the text we hashed is the text we summarized
			store.setFile(uri, hash, rows.map((r, i) => ({ ...r.chunk, key: keys[i] })));
		}
	} catch (e) {
		console.error('refresh failed', e);
		set({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
	}
}
