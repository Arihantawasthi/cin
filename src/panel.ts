import * as vscode from 'vscode';
import * as path from 'path';
import { buildStructure, getSymbols } from './chunker';
import { findLinks } from './links';
import { cachedUnit, explainUnit, fileHash, promptFor } from './summarizer';
import { getAgent } from './agents';
import { OutlineCache } from './cache';
import { shiftFlow } from './outline';
import { page } from './view';
import { runPool } from './utils';
import { Link, Row, Var } from './types';

type View = 'graph' | 'list';
const VIEW_KEY = 'cin.view';
/** Agent processes running at once. */
const PARALLEL = 4;

type Phase = 'idle' | 'indexing' | 'summarizing' | 'done' | 'error';

/** Everything the webview needs to draw itself. Sent whole on every change. */
type ViewState = {
	file?: { uri: string; name: string; dir: string };
	agent?: { id: string; model: string };
	phase: Phase;
	fromCache: boolean;
	rows: Row[];
	vars: Var[];
	links: Link[];
	error?: string;
	cursor?: number;
};

let panel: vscode.WebviewPanel | undefined;
let currentDoc: vscode.TextDocument | undefined;
let cache: OutlineCache | undefined;
let refreshId = 0;
let state: ViewState = { phase: 'idle', fromCache: false, rows: [], vars: [], links: [] };
let memento: vscode.Memento | undefined;
let hoverDeco: vscode.TextEditorDecorationType | undefined;
let flashDeco: vscode.TextEditorDecorationType | undefined;

export function initPanel(ctx: vscode.ExtensionContext, c: OutlineCache) {
	cache = c;
	memento = ctx.globalState;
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
	const fontSize = vscode.workspace.getConfiguration('cin').get<number>('fontSize', 16);
	const view = memento?.get<View>(VIEW_KEY, 'graph');
	void panel?.webview.postMessage({ type: 'state', state, fontSize, view });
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
		case 'setView': await memento?.update(VIEW_KEY, msg.view === 'list' ? 'list' : 'graph'); break;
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
			const { units, vars, links } = hit.graph;
			set({
				...base, phase: 'done', fromCache: true, vars, links,
				rows: units.map(unit => {
					const e = hit.explanations.get(unit.id);
					return { unit, cached: true, ...e, flow: shiftFlow(e?.flow ?? [], unit.start) };
				}),
			});
			return;
		}

		// Keep the previous graph of this file on screen while the new one is worked out
		const blank = { rows: [], vars: [], links: [] };
		set({ ...base, phase: 'indexing', fromCache: false, ...(sameFile && !opts.force ? {} : blank) });
		const symbols = await getSymbols(doc);
		if (id !== refreshId) { return; }

		const { units, vars } = buildStructure(doc, symbols);
		const prompts = units.map(u => promptFor(doc, u, units, vars, agent));
		const done = new Set<number>();
		const rows = units.map((unit, i): Row => {
			const known = opts.force ? undefined : cachedUnit(unit, prompts[i], store);
			if (!known) { return { unit }; }
			done.add(i);
			const { key, ...result } = known;
			return { unit, ...result };
		});

		// Look up the arrows and ask the agent at the same time, but only draw once the shape is known
		let shaped = false;
		const work = runPool(rows.map((_, i) => i).filter(i => !done.has(i)), PARALLEL, async i => {
			if (id !== refreshId) { return; } // superseded: stop spending agent calls
			try {
				const { key, ...result } = await explainUnit(units[i], prompts[i], agent, store, opts.force);
				rows[i] = { unit: units[i], ...result };
			} catch (e) {
				rows[i] = { unit: units[i], error: e instanceof Error ? e.message : String(e) };
				console.error('explain failed', e);
			}
			if (shaped) { set({ rows: [...rows] }); }
		});
		const found = await findLinks(doc, units, vars);
		shaped = true;
		set({ phase: 'summarizing', rows: [...rows], vars: found.vars, links: found.links });
		await work;
		if (id !== refreshId) { return; }

		set({ phase: 'done', rows: [...rows] });
		if (found.complete && !rows.some(r => r.error) && doc.version === version) {
			// Only record the file entry if the text we hashed is the text we explained
			store.setFile(uri, hash, { units, vars: found.vars, links: found.links }, Object.fromEntries(units.map((u, i) => [u.id, prompts[i].key])));
		}
	} catch (e) {
		console.error('refresh failed', e);
		set({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
	}
}
