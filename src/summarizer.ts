import * as vscode from 'vscode';
import { createHash } from 'crypto';
import { askClaude, buildPrompt, extractJson } from './claude';
import { Chunk, Node } from './types';

// Never trust the LLM's line numbers: clamp them into the chunk
export function clean(nodes: any, lo: number, hi: number, depth = 0): Node[] {
	if (!Array.isArray(nodes) || depth > 2) { return []; }
	const out: Node[] = [];
	for (const n of nodes) {
		const s0 = Number(n?.start), e0 = Number(n?.end);
		if (!n?.title || !Number.isFinite(s0) || !Number.isFinite(e0)) { continue; }
		const s = Math.max(lo, Math.min(hi, s0));
		const e = Math.max(s, Math.min(hi, e0));
		out.push({ title: String(n.title), start: s, end: e, children: clean(n.children, s, e, depth + 1) });
	}
	return out;
}

const memo = new Map<string, { summary: string; children: Node[] }>();

export async function summarizeChunk(doc: vscode.TextDocument, c: Chunk) {
    const text = doc.getText(new vscode.Range(c.start, 0, c.end, doc.lineAt(c.end).text.length));
	const key = createHash('sha256').update(`${c.start}:${text}`).digest('hex');
	const hit = memo.get(key);
	if (hit) { return hit; }

	const data = extractJson(await askClaude(buildPrompt(doc, c)));
	const result = { summary: String(data.summary ?? c.label), children: clean(data.children, c.start, c.end) };
	memo.set(key, result);
	return result;
}