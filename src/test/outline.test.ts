import * as assert from 'assert';
import * as vscode from 'vscode';
import { buildPrompt, cleanFlow, parseOutline, shiftFlow } from '../outline';
import { unwrapClaude } from '../agents/claude';
import { unwrapGrok } from '../agents/grok';
import { Agent } from '../agents';
import { OutlineCache } from '../cache';
import { cachedUnit, chunkKey, explainUnit, promptFor } from '../summarizer';
import { FILE_ID, Unit } from '../types';

const reply = '{"summary":"Adds numbers","how":"Loops and sums.","flow":[{"kind":"loop","title":"Sum","start":1,"end":2,"flow":[]}]}';

const unit = (start: number, end: number, label = 'add'): Unit => ({
	id: label, label, name: label, nameLine: start, nameChar: 9, kind: 'Function', start, end, parent: FILE_ID, container: false, exported: false, signature: '',
});

class MemoryMemento implements vscode.Memento {
	private data = new Map<string, unknown>();
	keys() { return [...this.data.keys()]; }
	get<T>(key: string, def?: T): T { return (this.data.has(key) ? this.data.get(key) : def) as T; }
	async update(key: string, value: unknown) { this.data.set(key, value); }
}

function fakeAgent(fingerprint = 'fake'): Agent & { calls: number } {
	const a = { id: 'claude' as const, model: 'fake', fingerprint, calls: 0, complete: async () => { a.calls++; return reply; } };
	return a;
}

suite('reply normalization', () => {
	test('parses bare, fenced, and prose-wrapped JSON alike', () => {
		for (const text of [reply, '```json\n' + reply + '\n```', 'Here you go:\n' + reply + '\nDone.']) {
			const o = parseOutline(text, 4, 'fallback');
			assert.strictEqual(o.summary, 'Adds numbers');
			assert.strictEqual(o.how, 'Loops and sums.');
			assert.deepStrictEqual(o.flow.map(n => [n.kind, n.start, n.end]), [['loop', 1, 2]]);
		}
	});

	test('clamps line numbers into the chunk and shifts nested ones to absolute', () => {
		const flow = cleanFlow([{ kind: 'decision', title: 'Ok?', start: -5, end: 99, branches: [{ label: 'no', flow: [{ kind: 'exit', title: 'Stop', start: 1, end: 50 }] }] }], 0, 2);
		assert.deepStrictEqual([flow[0].start, flow[0].end], [0, 2]);
		const inner = shiftFlow(flow, 10)[0].branches?.[0].flow[0];
		assert.deepStrictEqual([inner?.start, inner?.end], [11, 12]);
	});

	test('repairs shapes the graph cannot draw', () => {
		const flow = cleanFlow([
			{ kind: 'exit', title: 'Too early', start: 0, end: 0 },
			{ kind: 'decision', title: 'No branches', start: 1, end: 1, branches: [{ label: 'yes', flow: [] }] },
			{ kind: 'nonsense', title: 'Odd', start: 2, end: 2 },
			{ title: '', start: 2, end: 2 },
			{ kind: 'exit', title: 'Return', start: 3, end: 3 },
		], 0, 3);
		assert.deepStrictEqual(flow.map(n => n.kind), ['step', 'step', 'step', 'exit']);
	});

	test('throws when the reply has no JSON', () => {
		assert.throws(() => parseOutline('sorry, I cannot help', 3, 'f'));
	});

	test('unwraps claude JSON envelope and reports errors', () => {
		assert.strictEqual(unwrapClaude(JSON.stringify({ result: reply, is_error: false })), reply);
		assert.throws(() => unwrapClaude(JSON.stringify({ result: 'boom', is_error: true })), /boom/);
	});

	test('unwraps grok output whether plain text or JSON envelope', () => {
		assert.strictEqual(unwrapGrok(`  ${reply}\n`), reply);
		assert.strictEqual(unwrapGrok(JSON.stringify({ content: reply })), reply);
		assert.strictEqual(unwrapGrok('plain words'), 'plain words');
	});
});

suite('chunk cache', () => {
	test('key ignores position but tracks code, label and agent', () => {
		const a = fakeAgent('a'), b = fakeAgent('b');
		const p = buildPrompt('fn', ['let x = 1;']);
		assert.strictEqual(chunkKey(a, p), chunkKey(a, buildPrompt('fn', ['let x = 1;'])));
		assert.notStrictEqual(chunkKey(a, p), chunkKey(b, p));
		assert.notStrictEqual(chunkKey(a, p), chunkKey(a, buildPrompt('fn', ['let x = 2;'])));
		assert.notStrictEqual(chunkKey(a, p), chunkKey(a, buildPrompt('other', ['let x = 1;'])));
	});

	test('moved code is served from cache with shifted line numbers', async () => {
		const cache = new OutlineCache(new MemoryMemento());
		const agent = fakeAgent();
		const code = 'function add(a, b) {\n  let s = a;\n  s += b;\n  return s;\n}';

		const run = async (content: string, u: Unit) => {
			const doc = await vscode.workspace.openTextDocument({ content });
			const p = promptFor(doc, u, [u], [], agent);
			if (!cachedUnit(u, p, cache)) { await explainUnit(u, p, agent, cache); }
			return cachedUnit(u, p, cache);
		};
		const r1 = await run(code, unit(0, 4));
		const r2 = await run('\n\n\n' + code, unit(3, 7));

		assert.strictEqual(agent.calls, 1);
		assert.deepStrictEqual(r1?.flow.map(c => [c.start, c.end]), [[1, 2]]);
		assert.deepStrictEqual(r2?.flow.map(c => [c.start, c.end]), [[4, 5]]);
	});

	test('editing a function body leaves the file box cached', async () => {
		const file: Unit = { ...unit(0, 2, 'a.ts'), id: FILE_ID, parent: '', container: true };
		const key = async (content: string) => {
			const doc = await vscode.workspace.openTextDocument({ content });
			return promptFor(doc, file, [file, unit(0, 2)], [], fakeAgent()).key;
		};
		const before = await key('function add(a) {\n  return a;\n}');
		assert.strictEqual(await key('function add(a) {\n  return a + 1;\n}'), before);
		assert.notStrictEqual(await key('function add(a, b) {\n  return a;\n}'), before);
	});

	test('file entry hits only for the same hash and survives a reload', async () => {
		const memento = new MemoryMemento();
		const cache = new OutlineCache(memento);
		cache.setChunk('k1', { summary: 's', how: 'h', flow: [] });
		cache.setFile('file:///a.ts', 'h1', { units: [unit(0, 3, 'x')], vars: [], links: [] });
		await cache.flush();

		const reloaded = new OutlineCache(memento);
		assert.strictEqual(reloaded.getFile('file:///a.ts', 'h2'), undefined);
		assert.strictEqual(reloaded.getFile('file:///a.ts', 'h1')?.units[0].label, 'x');
		assert.strictEqual(reloaded.getChunk('k1')?.summary, 's');
		reloaded.dispose();
		cache.dispose();
	});
});
