import * as vscode from 'vscode';
import { Agent } from './agents';
import { OutlineCache, sha } from './cache';
import { buildContainerPrompt, buildPrompt, parseOutline, shiftFlow, PROMPT_VERSION } from './outline';
import { Explanation, FILE_ID, Unit, Var } from './types';

export type Prompt = { text: string; key: string; lineCount: number };

/**
 * Keyed on the exact prompt sent, so anything that could change the answer
 * (code, label, prompt wording, agent, model) changes the key too.
 */
export function chunkKey(agent: Agent, prompt: string) {
	return sha(agent.fingerprint, String(PROMPT_VERSION), prompt);
}

/** Bump whenever boxes or arrows are worked out differently, so stored graphs are redrawn. */
const GRAPH_VERSION = 1;

export function fileHash(text: string) {
	return sha('graph', String(GRAPH_VERSION), text);
}

export function promptFor(doc: vscode.TextDocument, u: Unit, units: Unit[], vars: Var[], agent: Agent): Prompt {
	let text: string, lineCount = 0;
	if (u.container) {
		const inside = [...units, ...vars].filter(x => x.parent === u.id).sort((a, b) => a.start - b.start);
		const signatures = inside.slice(0, 80).map(x => doc.lineAt(x.start).text.trim().slice(0, 140));
		text = buildContainerPrompt(u.id === FILE_ID ? 'source file' : u.kind.toLowerCase(), u.label, signatures);
	} else {
		const lines: string[] = [];
		for (let i = u.start; i <= u.end; i++) { lines.push(doc.lineAt(i).text); }
		text = buildPrompt(u.label, lines);
		lineCount = lines.length;
	}
	return { text, key: chunkKey(agent, text), lineCount };
}

/** What is already known about a unit. Never contacts the agent. */
export function cachedUnit(u: Unit, p: Prompt, cache: OutlineCache): Explanation | undefined {
	const e = cache.getChunk(p.key);
	return e && { ...e, flow: shiftFlow(e.flow, u.start) };
}

/** Asks the agent about one unit and stores the answer. This is the only place code leaves the editor. */
export async function explainUnit(u: Unit, p: Prompt, agent: Agent, cache: OutlineCache): Promise<void> {
	const e = parseOutline(await agent.complete(p.text), p.lineCount, u.label);
	if (u.container) { e.flow = []; }
	cache.setChunk(p.key, e);
}
