import * as vscode from 'vscode';
import { FILE_ID, Unit, Var } from './types';

type Sym = { name: string; kind: vscode.SymbolKind; range: vscode.Range; selectionRange: vscode.Range; children: Sym[] };

const K = vscode.SymbolKind;
const FUNCTIONS = new Set([K.Function, K.Method, K.Constructor, K.Operator]);
const CONTAINERS = new Set([K.Class, K.Struct, K.Namespace, K.Module, K.Package, K.Object, K.Enum, K.Interface]);
const TYPES = new Set([K.Interface, K.Enum, K.TypeParameter]);
/** Longest plain declaration still shown as a chip rather than a box of its own. */
const CHIP_LINES = 8;
/** Functions at least this long that mostly wrap other functions (closures, modules, big components) are split like a class. */
const WRAPPER_LINES = 150;

export async function getSymbols(doc: vscode.TextDocument): Promise<Sym[]> {
	for (let i = 0; i < 6; i++) {
		const res = await vscode.commands.executeCommand<Array<vscode.DocumentSymbol | vscode.SymbolInformation>>(
			'vscode.executeDocumentSymbolProvider', doc.uri
		);
		if (res && res.length) { return res.map(normalize); }
		await new Promise(r => setTimeout(r, 500));
	}
	return [];
}

/** Some language extensions still answer with the older flat SymbolInformation. */
function normalize(s: vscode.DocumentSymbol | vscode.SymbolInformation): Sym {
	if ('range' in s) { return { name: s.name, kind: s.kind, range: s.range, selectionRange: s.selectionRange, children: s.children.map(normalize) }; }
	return { name: s.name, kind: s.kind, range: s.location.range, selectionRange: s.location.range, children: [] };
}

/** `(*Server).Start` -> `Start`, `add(int, int)` -> `add` */
export function bareName(name: string): string {
	return /([\p{L}\p{N}_$]+)[^\p{L}\p{N}_$]*$/u.exec(name.replace(/\([^()]*\)\s*$/, ''))?.[1] ?? '';
}

/** Go lists methods beside their type, as `(*Store).Save`. Moves them inside it, like methods of a class. */
function groupReceivers(symbols: Sym[]): Sym[] {
	const types = new Map(symbols.filter(s => !FUNCTIONS.has(s.kind)).map(s => [s.name, { ...s, children: [...s.children] }]));
	const out: Sym[] = [];
	for (const s of symbols) {
		const [, type, method] = FUNCTIONS.has(s.kind) ? /^\(\*?(\w+)(?:\[.*\])?\)\.(\w+)$/.exec(s.name) ?? [] : [];
		const owner = type && types.get(type);
		if (owner) {
			owner.children.push({ ...s, name: method });
			// Named non-struct types can have methods too
			if (!CONTAINERS.has(owner.kind)) { owner.kind = K.Class; }
		} else {
			out.push(type ? { ...s, name: `${type}.${method}` } : types.get(s.name) ?? s);
		}
	}
	return out;
}

/** Whether top-level code does something, beyond imports, comments and stray brackets. */
export function isSignificant(text: string): boolean {
	return text
		.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|("""|''')[\s\S]*?\1/g, '')
		.replace(/^[ \t]*(import|export)\b[^;'"]*\bfrom\s*(['"])[^'"\n]*\2;?/gm, '')
		.replace(/^[ \t]*from\s+\S+\s+import\s+(\([\s\S]*?\)|.*)$/gm, '')
		.replace(/^[ \t]*(import|use|export)\s*[({][\s\S]*?[)}];?/gm, '')
		.split('\n')
		.some(l => !/^\s*(\/\/|#|--|;|\*|%|(import|from|using|package|use|mod|namespace|module)\b|['"]use \w+['"]|(var|const|type)\s*\($|[\s{}()[\];,]*$)/.test(l));
}

/** Splits a file into the boxes (units) and chips (vars) of its graph. */
export function buildStructure(doc: vscode.TextDocument, symbols: Sym[]): { units: Unit[]; vars: Var[] } {
	const units: Unit[] = [], vars: Var[] = [];
	const seen = new Map<string, number>();
	const text = (from: number, to: number) => doc.getText(new vscode.Range(from, 0, to + 1, 0));

	const add = (label: string, kind: string, start: number, end: number, parent: string, more: Partial<Unit> = {}) => {
		const n = (seen.get(label) ?? 0) + 1;
		seen.set(label, n);
		const unit: Unit = {
			id: n > 1 ? `${label}#${n}` : label, label, name: '', nameLine: start, nameChar: 0, kind, start, end, parent,
			container: false, exported: /^\s*(export|pub|public)\b/.test(doc.lineAt(start).text), signature: '', ...more,
		};
		unit.signature = doc.lineAt(unit.nameLine).text.trim().slice(0, 160);
		units.push(unit);
		return unit;
	};

	const hasFunctions = (s: Sym): boolean => s.children.some(c =>
		FUNCTIONS.has(c.kind)
			// Interface methods without a body have nothing to explain
			? s.kind !== K.Interface || text(c.range.start.line, c.range.end.line).replace(/\b(interface|struct)\s*\{\s*\}/g, '').includes('{')
			: CONTAINERS.has(c.kind) && hasFunctions(c));

	const visit = (list: Sym[], parent: string, prefix: string) => {
		for (const s of [...list].sort((a, b) => a.range.start.compareTo(b.range.start))) {
			const start = s.range.start.line, end = s.range.end.line, length = end - start + 1;
			const named = { name: bareName(s.name), nameLine: s.selectionRange.start.line, nameChar: s.selectionRange.start.character };
			// TypeScript names the function passed to `suite('x', …)` "suite('x') callback"
			const anonymous = / callback$/.test(s.name);
			if (anonymous) { named.name = ''; }
			const label = prefix + s.name.replace(/ callback$/, '');
			const wrapper = length >= WRAPPER_LINES && !TYPES.has(s.kind) && s.children.filter(c => FUNCTIONS.has(c.kind)).length >= 3;
			if (wrapper || (CONTAINERS.has(s.kind) && hasFunctions(s))) {
				const unit = add(label, K[s.kind], start, end, parent, { ...named, container: true });
				visit(s.children, unit.id, `${label}.`);
				continue;
			}
			const type = TYPES.has(s.kind) || /^\s*(export\s+)?(declare\s+)?(type|interface|enum)\b/.test(doc.lineAt(start).text);
			const holdsCode = /=>|\b(function|lambda|func)\b/.test(text(start, end));
			const isBox = FUNCTIONS.has(s.kind) || (!type && (holdsCode || length > CHIP_LINES));
			if (isBox) { add(label, K[s.kind], start, end, parent, named); }
			else { vars.push({ name: s.name, type: type || CONTAINERS.has(s.kind), start, end, parent, users: [] }); }
		}
	};
	visit(groupReceivers(symbols), FILE_ID, '');

	// Code between top-level symbols
	let cursor = 0;
	const gap = (to: number) => {
		let from = cursor;
		while (from < to && doc.lineAt(from).isEmptyOrWhitespace) { from++; }
		while (to > from && doc.lineAt(to - 1).isEmptyOrWhitespace) { to--; }
		if (to > from && (!symbols.length || isSignificant(text(from, to - 1)))) { add('top-level code', 'Module', from, to - 1, FILE_ID, { exported: false }); }
	};
	for (const s of [...symbols].sort((a, b) => a.range.start.compareTo(b.range.start))) {
		if (s.range.start.line > cursor) { gap(s.range.start.line); }
		cursor = Math.max(cursor, s.range.end.line + 1);
	}
	if (cursor < doc.lineCount) { gap(doc.lineCount); }
	units.sort((a, b) => a.start - b.start || b.end - a.end);

	if (units.length || vars.length) {
		const name = doc.uri.path.split('/').pop() ?? 'file';
		units.unshift({
			id: FILE_ID, label: name, name: '', nameLine: 0, nameChar: 0, kind: 'File',
			start: 0, end: doc.lineCount - 1, parent: '', container: true, exported: false, signature: '',
		});
	}
	return { units, vars };
}
