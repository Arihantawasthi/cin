import * as vscode from 'vscode';
import { Agent } from './agents';
import { OutlineCache, sha } from './cache';
import { buildPrompt, parseOutline, shiftNodes, PROMPT_VERSION } from './outline';
import { Chunk, Node } from './types';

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

export async function summarizeChunk(
	doc: vscode.TextDocument, c: Chunk, agent: Agent, cache: OutlineCache
): Promise<{ key: string; summary: string; children: Node[] }> {
	const lines: string[] = [];
	for (let i = c.start; i <= c.end; i++) { lines.push(doc.lineAt(i).text); }
	const prompt = buildPrompt(c.label, lines);
	const key = chunkKey(agent, prompt);

	let outline = cache.getChunk(key);
	if (!outline) {
		outline = parseOutline(await agent.complete(prompt), lines.length, c.label);
		cache.setChunk(key, outline);
	}
	return { key, summary: outline.summary, children: shiftNodes(outline.children, c.start) };
}
