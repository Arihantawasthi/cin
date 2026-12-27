import { Explanation, FlowKind, FlowNode } from './types';

/** Bump whenever the prompt or the parsing rules change, so stale cache entries stop matching. */
export const PROMPT_VERSION = 3;

const STYLE = `- "summary": WHAT it does. At most 7 words, plain language, no trailing period.
- "how": HOW it does it. ONE short sentence, at most 12 words and 80 characters. Only the key idea; skip edge cases, guards and no-ops.`;

/**
 * The prompt contains only the code itself, numbered from 0, so the same code
 * yields the same prompt (and cache key) wherever it sits in the file.
 */
export function buildPrompt(label: string, lines: string[]): string {
	return `You are explaining source code to a developer as a flowchart of small boxes.
Below is one code chunk. Each line is prefixed with its line number and "| ".

Return ONLY a JSON object, no prose, no code fences:
{"summary": string, "how": string, "flow": [Node]}

Node is one of:
  {"kind":"step",     "title": string, "start": n, "end": n}
  {"kind":"call",     "title": string, "start": n, "end": n}
  {"kind":"decision", "title": string, "start": n, "end": n, "branches": [{"label": string, "flow": [Node]}]}
  {"kind":"loop",     "title": string, "start": n, "end": n, "flow": [Node]}
  {"kind":"exit",     "title": string, "start": n, "end": n}

Rules:
${STYLE}
- "flow": the control flow, top to bottom. Group lines by purpose; never narrate single statements. At most 7 top-level nodes, nested at most 3 levels.
- Titles: at most 6 words.
- "decision": title is a short question. Branch labels are one word ("yes", "no", or the case name). Omit branches that do nothing.
  A conditional early return ("if (!x) return") is ALWAYS a decision whose branch contains an "exit".
  A try/catch is a decision such as "Did it fail?" placed after the protected work, with a "yes" branch.
- "exit": a return, a throw, or a "break" that leaves a loop. Only inside a branch or as the very last node.
- "call": when a block's main job is calling another named function.
- "loop": for/while/forEach or a worker pool; put the body in "flow".
- A chunk with no branches gets 1-3 steps, or [] if it is a single statement.
- start/end are line numbers from the prefixes, inclusive.

Chunk label: ${label}
Code:
${lines.map((text, i) => `${i}| ${text}`).join('\n')}`;
}

/**
 * Prompt for a file or class. It only sees the signatures inside, so editing a
 * function's body never sends the whole file or class back to the agent.
 */
export function buildContainerPrompt(what: string, label: string, signatures: string[]): string {
	return `Describe a ${what} to a developer from the declarations inside it.

Return ONLY a JSON object, no prose, no code fences:
{"summary": string, "how": string}

Rules:
${STYLE.replace('WHAT it does', `WHAT the ${what} is for`)}

Name: ${label}
Declarations:
${signatures.join('\n')}`;
}

/** Pulls the outermost JSON object out of a reply, tolerating code fences or prose around it. */
export function extractJson(text: string): any {
	const start = text.indexOf('{'), end = text.lastIndexOf('}');
	if (start < 0 || end < start) { throw new Error('agent reply contained no JSON object'); }
	return JSON.parse(text.slice(start, end + 1));
}

const KINDS: FlowKind[] = ['step', 'call', 'decision', 'loop', 'exit'];

/** Never trust the LLM's structure: clamp lines into [lo, hi], drop malformed nodes, keep only shapes the graph can draw. */
export function cleanFlow(nodes: any, lo: number, hi: number, depth = 0): FlowNode[] {
	if (!Array.isArray(nodes) || depth > 4) { return []; }
	const out: FlowNode[] = [];
	for (const n of nodes) {
		const s = Number(n?.start), e = Number(n?.end);
		if (!n?.title || !Number.isFinite(s) || !Number.isFinite(e)) { continue; }
		const start = Math.max(lo, Math.min(hi, Math.round(s))), end = Math.max(start, Math.min(hi, Math.round(e)));
		const node: FlowNode = { kind: KINDS.includes(n.kind) ? n.kind : 'step', title: String(n.title), start, end };
		if (node.kind === 'decision') {
			node.branches = (Array.isArray(n.branches) ? n.branches : [])
				.map((b: any) => ({ label: String(b?.label ?? '').slice(0, 24) || 'then', flow: cleanFlow(b?.flow, start, end, depth + 1) }))
				.filter((b: { flow: FlowNode[] }) => b.flow.length);
			if (!node.branches?.length) { node.kind = 'step'; delete node.branches; }
		} else if (node.kind === 'loop') {
			node.flow = cleanFlow(n.flow, start, end, depth + 1);
		}
		out.push(node);
	}
	// Nothing can follow an exit, so one in the middle is really a step
	out.slice(0, -1).forEach(n => { if (n.kind === 'exit') { n.kind = 'step'; } });
	return out;
}

/** Normalizes any agent's plain-text reply. Line numbers stay relative to the chunk. */
export function parseOutline(reply: string, lineCount: number, fallbackSummary: string): Explanation {
	const data = extractJson(reply);
	return {
		summary: String(data?.summary || fallbackSummary).replace(/\.$/, ''),
		how: String(data?.how || ''),
		flow: cleanFlow(data?.flow, 0, Math.max(0, lineCount - 1)),
	};
}

export function shiftFlow(nodes: FlowNode[], by: number): FlowNode[] {
	return nodes.map(n => ({
		...n, start: n.start + by, end: n.end + by,
		...(n.branches && { branches: n.branches.map(b => ({ ...b, flow: shiftFlow(b.flow, by) })) }),
		...(n.flow && { flow: shiftFlow(n.flow, by) }),
	}));
}
