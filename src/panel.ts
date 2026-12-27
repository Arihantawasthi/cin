import * as vscode from 'vscode';
import * as path from 'path';
import { buildStructure, getSymbols } from './chunker';
import { findLinks } from './links';
import { cachedUnit, explainUnit, fileHash, promptFor, Prompt } from './summarizer';
import { Agent, getAgent } from './agents';
import { OutlineCache } from './cache';
import { page } from './view';
import { Graph, Link, Row, Unit, Var } from './types';

type View = 'graph' | 'list';
const VIEW_KEY = 'cin.view';
/** Agent processes running at once. */
const PARALLEL = 4;

type Phase = 'idle' | 'indexing' | 'done' | 'error';

/** One unit of the file on screen, with what to ask about it. */
type Job = { unit: Unit; prompt: Prompt; agent: Agent };

/** Everything the webview needs to draw itself. Sent whole on every change. */
type ViewState = {
	file?: { uri: string; name: string; dir: string };
	agent?: { id: string; model: string };
	phase: Phase;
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
let state: ViewState = { phase: 'idle', rows: [], vars: [], links: [] };
let jobs = new Map<string, Job>();
/** Waiting for a free slot. Only ever filled by the user asking for an explanation. */
let queue: Job[] = [];
let running = 0;
const busy = new Set<string>(); // prompt keys
const failed = new Map<string, string>(); // prompt key -> message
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
	panel.onDidDispose(() => { panel = undefined; setHover(); stopExplaining(); }, null, ctx.subscriptions);
}

export function isPanelOpen() { return !!panel; }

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
		case 'explain': explain(Array.isArray(msg.ids) ? msg.ids : [...jobs.keys()]); break;
		case 'regenerate': explain(state.rows.filter(r => r.summary !== undefined).map(r => r.unit.id), true); break;
		case 'stop': stopExplaining(); break;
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

/** Rows for the file on screen, from what is cached, running and failed right now. */
function currentRows(): Row[] {
	return [...jobs.values()].map(({ unit, prompt }): Row => {
		if (busy.has(prompt.key)) { return { unit, busy: true }; }
		const error = failed.get(prompt.key);
		return error ? { unit, error } : { unit, ...(cache && cachedUnit(unit, prompt, cache)) };
	});
}

function showRows() {
	state = { ...state, rows: currentRows() };
	post();
}

/**
 * Sends units to the agent. Nothing else in the extension does, so code only leaves the editor when asked for.
 * Answers are stored by prompt, so they are kept even if another file is on screen by the time they arrive.
 */
export function explain(ids: string[], again = false) {
	for (const id of ids) {
		const job = jobs.get(id);
		if (!job || busy.has(job.prompt.key) || (!again && cache?.getChunk(job.prompt.key))) { continue; }
		failed.delete(job.prompt.key);
		busy.add(job.prompt.key);
		queue.push(job);
	}
	showRows();
	pump();
}

export function explainAll() { explain([...jobs.keys()]); }

function pump() {
	while (cache && running < PARALLEL && queue.length) {
		const { unit, prompt, agent } = queue.shift() as Job;
		running++;
		explainUnit(unit, prompt, agent, cache).catch(e => {
			failed.set(prompt.key, e instanceof Error ? e.message : String(e));
			console.error('explain failed', e);
		}).finally(() => {
			running--;
			busy.delete(prompt.key);
			showRows();
			pump();
		});
	}
}

/** Drops everything still waiting. Calls already with the agent finish and are kept. */
function stopExplaining() {
	queue.forEach(j => busy.delete(j.prompt.key));
	queue = [];
	showRows();
}

/** Draws a file's boxes and arrows, with any explanations already cached. Never contacts the agent. */
export async function refresh(doc: vscode.TextDocument) {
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
	failed.clear();

	const set = (patch: Partial<ViewState>) => {
		if (id !== refreshId) { return; }
		state = { ...state, ...patch };
		post();
	};

	try {
		const agent = getAgent();
		const base = { file, agent: { id: agent.id, model: agent.model }, cursor: editorFor(doc)?.selection.active.line, error: undefined };
		const draw = ({ units, vars, links }: Graph) => {
			jobs = new Map(units.map(unit => [unit.id, { unit, agent, prompt: promptFor(doc, unit, units, vars, agent) }]));
			set({ ...base, phase: 'done', rows: currentRows(), vars, links });
		};
		const version = doc.version, hash = fileHash(doc.getText());

		const known = store.getFile(uri, hash);
		if (known) { draw(known); return; }

		// Keep the previous graph of this file on screen while the new one is worked out
		if (!sameFile) { jobs = new Map(); }
		set({ ...base, phase: 'indexing', ...(sameFile ? {} : { rows: [], vars: [], links: [] }) });
		const symbols = await getSymbols(doc);
		if (id !== refreshId) { return; }
		const { units, vars } = buildStructure(doc, symbols);
		const found = await findLinks(doc, units, vars);
		if (id !== refreshId) { return; }
		if (doc.version !== version) { return refresh(doc); } // edited while we were looking

		const graph = { units, vars: found.vars, links: found.links };
		draw(graph);
		// Don't remember a graph that would be better once the language is ready or installed
		if (found.complete && symbols.length) { store.setFile(uri, hash, graph); }
	} catch (e) {
		console.error('refresh failed', e);
		set({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
	}
}
