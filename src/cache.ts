import * as vscode from 'vscode';
import { createHash } from 'crypto';
import { Explanation, Graph } from './types';

export const sha = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex');

type ChunkEntry = Explanation & { t: number };
/** `keys` maps each unit's id to its explanation in the chunk layer. */
type FileEntry = { hash: string; graph: Graph; keys: Record<string, string>; t: number };

const CHUNKS_KEY = 'cin.cache.chunks';
const FILES_KEY = 'cin.cache.files';
const MAX_CHUNKS = 3000;
const MAX_FILES = 500;

/**
 * Two-level outline cache persisted in VS Code's globalState.
 * - chunk layer: hash of the exact prompt (+ agent fingerprint) -> chunk-relative explanation
 * - file layer:  file URI -> hash of the whole file + its graph and the chunk keys it resolved to,
 *   so an unchanged file renders without asking the language for symbols or definitions.
 */
export class OutlineCache implements vscode.Disposable {
	private chunks: Record<string, ChunkEntry>;
	private files: Record<string, FileEntry>;
	private timer: NodeJS.Timeout | undefined;

	constructor(private readonly store: vscode.Memento) {
		this.chunks = store.get(CHUNKS_KEY, {});
		this.files = store.get(FILES_KEY, {});
	}

	getChunk(key: string): Explanation | undefined {
		const e = this.chunks[key];
		if (!e) { return undefined; }
		e.t = Date.now();
		return { summary: e.summary, how: e.how, flow: e.flow };
	}

	setChunk(key: string, o: Explanation) {
		this.chunks[key] = { ...o, t: Date.now() };
		evict(this.chunks, MAX_CHUNKS);
		this.scheduleSave();
	}

	/** Returns the graph and explanations for this exact file content, or undefined if anything is missing. */
	getFile(uri: string, hash: string): { graph: Graph; explanations: Map<string, Explanation> } | undefined {
		const e = this.files[uri];
		if (!e || e.hash !== hash || !e.graph) { return undefined; }
		const explanations = new Map<string, Explanation>();
		for (const [id, key] of Object.entries(e.keys)) {
			const explanation = this.getChunk(key);
			if (!explanation) { return undefined; }
			explanations.set(id, explanation);
		}
		e.t = Date.now();
		return { graph: e.graph, explanations };
	}

	setFile(uri: string, hash: string, graph: Graph, keys: Record<string, string>) {
		this.files[uri] = { hash, graph, keys, t: Date.now() };
		evict(this.files, MAX_FILES);
		this.scheduleSave();
	}

	async clear() {
		this.chunks = {};
		this.files = {};
		await this.flush();
	}

	async flush() {
		clearTimeout(this.timer);
		this.timer = undefined;
		await Promise.all([this.store.update(CHUNKS_KEY, this.chunks), this.store.update(FILES_KEY, this.files)]);
	}

	dispose() { void this.flush(); }

	// Batch writes: a refresh completes chunks one by one
	private scheduleSave() {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.flush(), 1000);
	}
}

/** Drops the least recently used entries once a map grows past its limit. */
function evict<T extends { t: number }>(map: Record<string, T>, max: number) {
	const keys = Object.keys(map);
	if (keys.length <= max) { return; }
	keys.sort((a, b) => map[a].t - map[b].t);
	for (const k of keys.slice(0, keys.length - max)) { delete map[k]; }
}
