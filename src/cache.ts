import * as vscode from 'vscode';
import { createHash } from 'crypto';
import { Outline } from './outline';
import { Chunk } from './types';

export const sha = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex');

type ChunkEntry = Outline & { t: number };
type FileChunk = Chunk & { key: string };
type FileEntry = { hash: string; chunks: FileChunk[]; t: number };

const CHUNKS_KEY = 'cin.cache.chunks';
const FILES_KEY = 'cin.cache.files';
const MAX_CHUNKS = 3000;
const MAX_FILES = 500;

/**
 * Two-level outline cache persisted in VS Code's globalState.
 * - chunk layer: hash of the exact prompt (+ agent fingerprint) -> chunk-relative outline
 * - file layer:  file URI -> hash of the whole file + the chunk keys it resolved to,
 *   so an unchanged file renders without even asking for document symbols.
 */
export class OutlineCache implements vscode.Disposable {
	private chunks: Record<string, ChunkEntry>;
	private files: Record<string, FileEntry>;
	private timer: NodeJS.Timeout | undefined;

	constructor(private readonly store: vscode.Memento) {
		this.chunks = store.get(CHUNKS_KEY, {});
		this.files = store.get(FILES_KEY, {});
	}

	getChunk(key: string): Outline | undefined {
		const e = this.chunks[key];
		if (!e) { return undefined; }
		e.t = Date.now();
		return { summary: e.summary, children: e.children };
	}

	setChunk(key: string, o: Outline) {
		this.chunks[key] = { ...o, t: Date.now() };
		evict(this.chunks, MAX_CHUNKS);
		this.scheduleSave();
	}

	/** Returns the cached chunks for this exact file content, or undefined if anything is missing. */
	getFile(uri: string, hash: string): Array<{ chunk: Chunk; outline: Outline }> | undefined {
		const e = this.files[uri];
		if (!e || e.hash !== hash) { return undefined; }
		const out: Array<{ chunk: Chunk; outline: Outline }> = [];
		for (const { key, ...chunk } of e.chunks) {
			const outline = this.getChunk(key);
			if (!outline) { return undefined; }
			out.push({ chunk, outline });
		}
		e.t = Date.now();
		return out;
	}

	setFile(uri: string, hash: string, chunks: FileChunk[]) {
		this.files[uri] = { hash, chunks, t: Date.now() };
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
