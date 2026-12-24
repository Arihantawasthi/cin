import * as assert from 'assert';
import * as vscode from 'vscode';
import { buildPrompt, parseOutline, shiftNodes } from '../outline';
import { unwrapClaude } from '../agents/claude';
import { unwrapGrok } from '../agents/grok';
import { Agent } from '../agents';
import { OutlineCache } from '../cache';
import { chunkKey, summarizeChunk } from '../summarizer';

const reply = '{"summary":"Adds numbers","children":[{"title":"Sum loop","start":1,"end":2,"children":[]}]}';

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

suite('outline normalization', () => {
	test('parses bare, fenced, and prose-wrapped JSON alike', () => {
		for (const text of [reply, '```json\n' + reply + '\n```', 'Here you go:\n' + reply + '\nDone.']) {
			const o = parseOutline(text, 4, 'fallback');
			assert.strictEqual(o.summary, 'Adds numbers');
			assert.deepStrictEqual(o.children.map(c => [c.start, c.end]), [[1, 2]]);
		}
	});

	test('clamps line numbers into the chunk and shifts them to absolute', () => {
		const o = parseOutline('{"summary":"x","children":[{"title":"t","start":-5,"end":99,"children":[]}]}', 3, 'f');
		assert.deepStrictEqual(o.children.map(c => [c.start, c.end]), [[0, 2]]);
		assert.deepStrictEqual(shiftNodes(o.children, 10).map(c => [c.start, c.end]), [[10, 12]]);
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

		const d1 = await vscode.workspace.openTextDocument({ content: code });
		const r1 = await summarizeChunk(d1, { start: 0, end: 4, label: 'add' }, agent, cache);
		const d2 = await vscode.workspace.openTextDocument({ content: '\n\n\n' + code });
		const r2 = await summarizeChunk(d2, { start: 3, end: 7, label: 'add' }, agent, cache);

		assert.strictEqual(agent.calls, 1);
		assert.strictEqual(r1.key, r2.key);
		assert.deepStrictEqual(r1.children.map(c => [c.start, c.end]), [[1, 2]]);
		assert.deepStrictEqual(r2.children.map(c => [c.start, c.end]), [[4, 5]]);
	});

	test('file entry hits only for the same hash and survives a reload', async () => {
		const memento = new MemoryMemento();
		const cache = new OutlineCache(memento);
		cache.setChunk('k1', { summary: 's', children: [] });
		cache.setFile('file:///a.ts', 'h1', [{ start: 0, end: 3, label: 'x', key: 'k1' }]);
		await cache.flush();

		const reloaded = new OutlineCache(memento);
		assert.strictEqual(reloaded.getFile('file:///a.ts', 'h2'), undefined);
		assert.deepStrictEqual(reloaded.getFile('file:///a.ts', 'h1')?.map(e => e.outline.summary), ['s']);
		reloaded.dispose();
		cache.dispose();
	});
});
