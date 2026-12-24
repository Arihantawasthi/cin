export type Chunk = { start: number, end: number, label: string, kind?: string };
export type Node = { title: string, start: number, end: number, children: Node[] };
export type Row = { chunk: Chunk, summary?: string, children: Node[], error?: string, cached?: boolean };
