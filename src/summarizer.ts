import * as vscode from 'vscode';
import { Agent } from './agents';
import { OutlineCache, sha } from './cache';
import { buildPrompt, parseOutline, shiftNodes, PROMPT_VERSION } from './outline';
import { Chunk, Node } from './types';

export type ChunkResult = { key: string; summary: string; children: Node[]; cached: boolean };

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

function prepare(doc: vscode.TextDocument, c: Chunk, agent: Agent) {
	const lines: string[] = [];
	for (let i = c.start; i <= c.end; i++) { lines.push(doc.lineAt(i).text); }
	const prompt = buildPrompt(c.label, lines);
	return { lines, prompt, key: chunkKey(agent, prompt) };
}

/** Synchronous cache lookup, so cached chunks can be shown before any agent work starts. */
export function cachedChunk(doc: vscode.TextDocument, c: Chunk, agent: Agent, cache: OutlineCache): ChunkResult | undefined {
	const { key } = prepare(doc, c, agent);
	const o = cache.getChunk(key);
	return o && { key, summary: o.summary, children: shiftNodes(o.children, c.start), cached: true };
}

export async function summarizeChunk(
	doc: vscode.TextDocument, c: Chunk, agent: Agent, cache: OutlineCache, force = false
): Promise<ChunkResult> {
	const { lines, prompt, key } = prepare(doc, c, agent);

	let outline = force ? undefined : cache.getChunk(key);
	const cached = !!outline;
	if (!outline) {
		outline = parseOutline(await agent.complete(prompt), lines.length, c.label);
		cache.setChunk(key, outline);
	}
	return { key, summary: outline.summary, children: shiftNodes(outline.children, c.start), cached };
}
