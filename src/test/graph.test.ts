import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { bareName, buildStructure, getSymbols, isSignificant } from '../chunker';
import { entryLinks, findLinks, maskLine } from '../links';
import { FILE_ID, Link, Unit } from '../types';

async function graphOf(doc: vscode.TextDocument) {
	const { units, vars } = buildStructure(doc, await getSymbols(doc));
	return { units, ...await findLinks(doc, units, vars) };
}
const arrows = (links: Link[]) => links.filter(l => l.kind !== 'entry').map(l => `${l.from} ${l.kind === 'ref' ? '~>' : '->'} ${l.to}`).sort();
const entries = (links: Link[]) => links.filter(l => l.kind === 'entry').map(l => `${l.from}/${l.to}`).sort();

suite('graph', function () {
	this.timeout(60_000); // the TypeScript server has to start

	test('real file: finds units, chips, calls, callbacks and their lines', async () => {
		const file = path.resolve(__dirname, '../../src/panel.ts');
		const doc = await vscode.workspace.openTextDocument(file);
		const { units, vars, links, complete } = await graphOf(doc);

		assert.ok(complete);
		assert.strictEqual(units[0].id, FILE_ID);
		assert.ok(!units.some(u => u.kind === 'Module'), 'imports alone should not become a box');
		const all = arrows(links);
		for (const a of ['jump -> lineRange', 'jump -> editorFor', 'setHover -> lineRange', 'openPanel ~> onMessage', 'onMessage -> refresh', 'repost -> post']) {
			assert.ok(all.includes(a), `${a} missing from ${all.join(', ')}`);
		}
		const link = links.find(l => l.from === 'jump' && l.to === 'lineRange');
		assert.deepStrictEqual(link?.lines.map(l => /lineRange\(/.test(doc.lineAt(l).text)), [true]);
		assert.ok(vars.find(v => v.name === 'ViewState')?.type);
		assert.deepStrictEqual(vars.find(v => v.name === 'flashDeco')?.users.sort(), ['initPanel', 'jump']);
	});

	test('classes hold their methods, and names are resolved rather than matched', async () => {
		const doc = await vscode.workspace.openTextDocument({ language: 'typescript', content: `
class Store {
	private items = new Map<string, number>();
	get(key: string) { return this.items.get(key) ?? this.load(key); }
	private load(key: string) {
		return key.length;
	}
}
function load(key: string) { return key; }
export function main() {
	const store = new Store();
	const get = (n: number) => n; // shadows nothing we draw
	get(1);
	return store.get(load('a')); // load( in a comment
}
const small = 1;
main();
` });
		const { units, vars, links } = await graphOf(doc);
		assert.deepStrictEqual(units.map(u => u.id), [FILE_ID, 'Store', 'Store.get', 'Store.load', 'load', 'main', 'top-level code']);
		assert.deepStrictEqual(arrows(links), ['Store.get -> Store.load', 'main -> Store', 'main -> Store.get', 'main -> load', 'top-level code -> main']);
		assert.deepStrictEqual(entries(links), ['@/Store', '@/top-level code']);
		assert.deepStrictEqual(vars.map(v => [v.name, v.parent]), [['items', 'Store'], ['small', FILE_ID]]);
	});

	test('long wrapper functions are split, short ones are not', async () => {
		const inner = ['one', 'two', 'three'].map(n => `\tfunction ${n}() {\n${'\t\tn++;\n'.repeat(60)}\t}\n`).join('');
		const doc = await vscode.workspace.openTextDocument({ language: 'javascript', content: `function make() {\n\tlet n = 0;\n${inner}\tone();\n}\nfunction small() {\n\tfunction a() {}\n\tfunction b() {}\n\tfunction c() {}\n}\n` });
		const { units } = await graphOf(doc);
		assert.deepStrictEqual(units.map(u => u.id), [FILE_ID, 'make', 'make.one', 'make.two', 'make.three', 'small']);
	});

	test('falls back to matching names when the language has no definitions', async () => {
		const doc = await vscode.workspace.openTextDocument({ content: 'a() {\n  b(1)\n  x.b(2)\n  "b(3)"\n}\nb() {\n}\n' });
		const u = (id: string, start: number, end: number): Unit => ({ id, label: id, name: id, nameLine: start, nameChar: 0, kind: 'Function', start, end, parent: FILE_ID, container: false, exported: false, signature: '' });
		const { links, complete } = await findLinks(doc, [{ ...u(FILE_ID, 0, 6), name: '', parent: '', container: true }, u('a', 0, 4), u('b', 5, 6)], []);
		assert.strictEqual(complete, false);
		assert.deepStrictEqual(links.find(l => l.from === 'a'), { from: 'a', to: 'b', kind: 'call', lines: [1] });
	});

	test('loops with no way in still hang off the file, and wide rows wrap', () => {
		const u = (id: string): Unit => ({ id, label: id, name: id, nameLine: 0, nameChar: 0, kind: 'Function', start: 0, end: 0, parent: id === FILE_ID ? '' : FILE_ID, container: id === FILE_ID, exported: false, signature: '' });
		const call = (from: string, to: string): Link => ({ from, to, kind: 'call', lines: [0] });
		assert.deepStrictEqual(entries(entryLinks([u(FILE_ID), u('a'), u('b'), u('c')], [call('a', 'b'), call('b', 'a')])), ['@/a', '@/c']);
		const many = entryLinks([u(FILE_ID), ...Array.from({ length: 40 }, (_, i) => u(`f${i}`))], []);
		assert.strictEqual(Math.max(...many.map(l => l.row ?? 0)), 4);
	});

	test('go: methods sit under their type, and bodyless interface methods are left out', async () => {
		const doc = await vscode.workspace.openTextDocument({ content: 'package a\n\nvar (\n\tx = 1\n)\n\ntype P interface {\n\tDo(m map[string]interface{}) error\n}\n\ntype S struct {\n\tn int\n}\n\nfunc (s *S) Save() {\n\ts.n++\n}\n\nfunc (o *Other) Run() {\n}\n' });
		const K = vscode.SymbolKind;
		const sym = (name: string, kind: vscode.SymbolKind, from: number, to: number, children: any[] = []) =>
			({ name, kind, range: new vscode.Range(from, 0, to, 99), selectionRange: new vscode.Range(from, 0, from, 1), children });
		const { units, vars } = buildStructure(doc, [
			sym('x', K.Variable, 3, 3), sym('P', K.Interface, 6, 8, [sym('Do', K.Method, 7, 7)]), sym('S', K.Struct, 10, 12, [sym('n', K.Field, 11, 11)]),
			sym('(*S).Save', K.Method, 14, 16), sym('(*Other).Run', K.Method, 18, 19),
		]);
		assert.deepStrictEqual(units.map(u => [u.id, u.parent]), [[FILE_ID, ''], ['S', FILE_ID], ['S.Save', 'S'], ['Other.Run', FILE_ID]]);
		assert.deepStrictEqual(vars.map(v => [v.name, v.parent]), [['x', FILE_ID], ['P', FILE_ID], ['n', 'S']]);
	});

	test('masks comments and strings but not pointers', () => {
		const kept = (l: string) => maskLine(l, false).trim();
		assert.deepStrictEqual(['*into = f()', '--n; f()', '/* a */ f()', ' * f()', '// f()', ' */', 'g("f()") // f()'].map(kept),
			['*into = f()', '--n; f()', 'f()', '', '', '', 'g(     )']);
	});

	test('reads names and tells code from imports', () => {
		assert.deepStrictEqual(['(*Server).Start', 'add(int, int)', 'plain', 'operator+'].map(bareName), ['Start', 'add', 'plain', 'operator']);
		assert.ok(!isSignificant('import {\n\ta,\n\tb,\n} from "x";\n// note\nimport y from \'y\';\n'));
		assert.ok(!isSignificant('"""Docs."""\nimport os\nfrom a import (\n    b,\n)\n'));
		assert.ok(isSignificant('import os\nif __name__ == "__main__":\n    main()\n'));
	});
});
