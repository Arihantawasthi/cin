import { Node } from './types';

/** Bump whenever the prompt or the parsing rules change, so stale cache entries stop matching. */
export const PROMPT_VERSION = 2;

/** An agent's answer for one chunk. Line numbers are relative to the chunk's first line. */
export type Outline = { summary: string; children: Node[] };

/**
 * The prompt contains only the chunk itself, numbered from 0, so the same code
 * yields the same prompt (and cache key) wherever it sits in the file.
 */
export function buildPrompt(label: string, lines: string[]): string {
	const numbered = lines.map((text, i) => `${i}| ${text}`).join('\n');
	return `You are building a semantic outline of source code for a developer.
Below is a code chunk. Each line is prefixed with its line number and "| ".

Return ONLY a JSON object, with no prose and no code fences:
{"summary": string, "children": [Node]}
Node = {"title": string, "start": number, "end": number, "children": [Node]}

Rules:
- "summary": at most 10 words, plain language, what this whole chunk does.
- "children": the main logical blocks inside the chunk, grouped by domain / separation of concerns
  (e.g. validation, database access, pricing rules, setup). Do NOT explain individual lines.
- Each title: at most 10 words, plain language, says what the block does, not how.
- start/end are the line numbers from the prefixes, inclusive. Children must be in order and must not overlap.
- Nest at most 2 levels. Nest only when a block is big enough to hold distinct concerns.
- If the chunk is small or has a single concern, return "children": [].

Chunk label: ${label}
Code:
${numbered}`;
}

/** Pulls the outermost JSON object out of a reply, tolerating code fences or prose around it. */
export function extractJson(text: string): any {
	const start = text.indexOf('{'), end = text.lastIndexOf('}');
	if (start < 0 || end < start) { throw new Error('agent reply contained no JSON object'); }
	return JSON.parse(text.slice(start, end + 1));
}

/** Never trust the LLM's line numbers: clamp them into [lo, hi] and drop malformed nodes. */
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

/** Normalizes any agent's plain-text reply into a chunk-relative outline. */
export function parseOutline(reply: string, lineCount: number, fallbackSummary: string): Outline {
	const data = extractJson(reply);
	return {
		summary: String(data?.summary || fallbackSummary),
		children: clean(data?.children, 0, Math.max(0, lineCount - 1)),
	};
}

export function shiftNodes(nodes: Node[], by: number): Node[] {
	return nodes.map(n => ({ ...n, start: n.start + by, end: n.end + by, children: shiftNodes(n.children, by) }));
}
