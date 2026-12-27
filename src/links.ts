import * as vscode from 'vscode';
import { runPool } from './utils';
import { FILE_ID, Link, Unit, Var } from './types';

const IDENT = /[\p{L}_$][\p{L}\p{N}_$]*/gu;
const MAX_LOOKUPS = 600;
const DEADLINE_MS = 6000;

type Mention = { from: Unit; name: string; line: number; char: number; call: boolean };

/** Innermost unit containing a line, ignoring the file box. */
function ownerOf(units: Unit[]): (line: number) => Unit | undefined {
	return line => units.reduce<Unit | undefined>((best, u) =>
		u.id !== FILE_ID && line >= u.start && line <= u.end && (!best || u.end - u.start <= best.end - best.start) ? u : best, undefined);
}

/** Blanks out strings and comments (roughly, for any language) while keeping columns. */
export function maskLine(line: string, hashComments: boolean): string {
	const blank = (s: string) => ' '.repeat(s.length);
	// A leading `*` or `--` is only a comment with a space after it: `*p = f()` and `--n` are code
	if (/^\s*(\/\/|\/\*(?!.*\*\/)|\*(\s|\/|$)|--\s)/.test(line) || (hashComments && /^\s*#/.test(line))) { return blank(line); }
	const out = line.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*.*?\*\//g, blank).replace(/\/\/.*$/, blank);
	return hashComments ? out.replace(/#.*$/, blank) : out;
}

/**
 * Finds which unit calls which. Every mention of a unit's name is resolved with the language's own
 * "go to definition", so shadowed names and same-named methods elsewhere don't produce false arrows.
 * `complete` is false when the language gave no answers and names were matched by text instead.
 */
export async function findLinks(doc: vscode.TextDocument, units: Unit[], vars: Var[]): Promise<{ links: Link[]; vars: Var[]; complete: boolean }> {
	const owner = ownerOf(units), names = new Set(units.map(u => u.name).filter(Boolean));
	const varsByName = new Map<string, Var[]>();
	for (const v of vars) { varsByName.set(v.name, [...(varsByName.get(v.name) ?? []), { ...v, users: [] }]); }
	const outVars = [...varsByName.values()].flat();
	const hash = ['python', 'ruby', 'shellscript', 'yaml', 'perl', 'r', 'elixir', 'makefile', 'toml', 'powershell'].includes(doc.languageId);

	const mentions: Mention[] = [];
	for (let line = 0; line < doc.lineCount; line++) {
		const from = owner(line);
		if (!from) { continue; }
		const code = maskLine(doc.lineAt(line).text, hash);
		for (const m of code.matchAll(IDENT)) {
			const name = m[0], char = m.index, before = code.slice(0, char), after = code.slice(char + name.length);
			for (const v of varsByName.get(name) ?? []) {
				// Another object's property is not this variable; a field is normally reached through one
				const foreign = v.parent === FILE_ID && /(?<!\.\.)\.\s*$/.test(before);
				if (!foreign && !(line >= v.start && line <= v.end) && !v.users.includes(from.id)) { v.users.push(from.id); }
			}
			if (names.has(name) && !units.some(u => u.name === name && u.nameLine === line && (u.nameChar === char || (u.start === line && !before.trim())))) {
				mentions.push({ from, name, line, char, call: /^\s*(<[^()]*>)?\s*[(`]/.test(after) || /(\bnew\s+|<|@)$/.test(before) });
			}
		}
	}

	// Ask the language where each mention is defined
	const resolved = new Map<Mention, Unit | undefined>();
	let answered = false;
	const until = Date.now() + DEADLINE_MS, self = doc.uri.toString();
	await runPool(mentions.slice(0, MAX_LOOKUPS), 8, async m => {
		if (Date.now() > until) { return; }
		let defs: Array<vscode.Location | vscode.LocationLink> | undefined;
		try {
			defs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', doc.uri, new vscode.Position(m.line, m.char));
		} catch { return; }
		if (!defs?.length) { resolved.set(m, undefined); return; }
		answered = true;
		for (const d of defs) {
			const uri = 'targetUri' in d ? d.targetUri : d.uri;
			const range = 'targetUri' in d ? d.targetSelectionRange ?? d.targetRange : d.range;
			if (uri.toString() !== self) { continue; }
			const at = units.filter(u => u.name && u.nameLine === range.start.line);
			const hit = at.find(u => u.name === m.name) ?? at[0];
			if (hit) { resolved.set(m, hit); return; }
		}
		resolved.set(m, undefined);
	});

	const byText = (m: Mention): Unit | undefined => {
		if (!m.call) { return undefined; }
		const before = doc.lineAt(m.line).text.slice(0, m.char), own = /(\b(this|self|cls|Self)\s*(\.|::|->)|@)\s*$/.test(before);
		if (!own && /(\.|::|->)\s*$/.test(before)) { return undefined; }
		const same = units.filter(u => u.name === m.name);
		return same.find(u => u.parent === m.from.parent) ?? (own ? undefined : same.find(u => u.parent === FILE_ID));
	};

	const links = new Map<string, Link>();
	for (const m of mentions) {
		const to = answered ? resolved.get(m) : byText(m);
		// Skip recursion, a class touching its own members, and plain type annotations
		if (!to || to.id === m.from.id || to.parent === m.from.id || m.from.parent === to.id || (to.container && !m.call)) { continue; }
		const key = `${m.from.id}\0${to.id}`;
		const link = links.get(key) ?? { from: m.from.id, to: to.id, kind: 'ref' as const, lines: [] };
		if (m.call) { link.kind = 'call'; }
		if (!link.lines.includes(m.line)) { link.lines.push(m.line); }
		links.set(key, link);
	}
	const found = [...links.values()];
	return {
		links: [...entryLinks(units, found), ...found],
		vars: outVars.sort((a, b) => a.start - b.start),
		complete: (answered && resolved.size === mentions.length) || !mentions.length,
	};
}

/** Hangs every unit nobody calls off its class or file, so the whole graph is reachable from the top. */
export function entryLinks(units: Unit[], links: Link[]): Link[] {
	const called = new Set(links.map(l => l.to));
	const entries = new Set(units.filter(u => u.parent && (u.container || !called.has(u.id))));
	// Units that only call each other have callers but no way in: let the first of each loop in
	const reach = new Set<string>();
	const walk = (id: string) => {
		if (reach.has(id)) { return; }
		reach.add(id);
		links.filter(l => l.from === id).forEach(l => walk(l.to));
	};
	entries.forEach(u => walk(u.id));
	for (const u of units) {
		if (u.parent && !reach.has(u.id)) { entries.add(u); walk(u.id); }
	}
	const siblings = new Map<string, Unit[]>();
	for (const u of units) { if (entries.has(u)) { siblings.set(u.parent, [...(siblings.get(u.parent) ?? []), u]); } }
	return [...siblings].flatMap(([parent, kids]) => {
		const perRow = Math.max(6, Math.ceil(Math.sqrt(kids.length * 1.4)));
		return kids.map((u, i): Link => ({ from: parent, to: u.id, kind: 'entry', lines: [], row: Math.floor(i / perRow) }));
	});
}
