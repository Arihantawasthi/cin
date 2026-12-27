import * as vscode from 'vscode';
import { Agent } from './agents';
import { OutlineCache, sha } from './cache';
import { buildContainerPrompt, buildPrompt, parseOutline, shiftFlow, PROMPT_VERSION } from './outline';
import { Explanation, FILE_ID, Unit, Var } from './types';

export type Explained = Explanation & { key: string; cached: boolean };
export type Prompt = { text: string; key: string; lineCount: number };

/**
 * Keyed on the exact prompt sent, so anything that could change the answer
 * (code, label, prompt wording, agent, model) changes the key too.
 */
export function chunkKey(agent: Agent, prompt: string) {
	return sha(agent.fingerprint, String(PROMPT_VERSION), prompt);
}

export function fileHash(agent: Agent, text: string) {
	return sha(agent.fingerprint, String(PROMPT_VERSION), text);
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

/** Cache lookup only, so cached units can be shown before any agent work starts. */
export function cachedUnit(u: Unit, p: Prompt, cache: OutlineCache): Explained | undefined {
	const e = cache.getChunk(p.key);
	return e && { ...e, flow: shiftFlow(e.flow, u.start), key: p.key, cached: true };
}

export async function explainUnit(u: Unit, p: Prompt, agent: Agent, cache: OutlineCache, force = false): Promise<Explained> {
	const hit = force ? undefined : cachedUnit(u, p, cache);
	if (hit) { return hit; }
	const e = parseOutline(await agent.complete(p.text), p.lineCount, u.label);
	if (u.container) { e.flow = []; }
	cache.setChunk(p.key, e);
	return { ...e, flow: shiftFlow(e.flow, u.start), key: p.key, cached: false };
}
