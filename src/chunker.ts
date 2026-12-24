import * as vscode from 'vscode';
import { Chunk } from './types';

export async function getSymbols(doc: vscode.TextDocument) {
    for (let i = 0; i < 6; i++) {
        const res = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
            'vscode.executeDocumentSymbolProvider', doc.uri
        );
        if (res && res.length) { return res; }
        await new Promise(r => setTimeout(r, 500));
    }

    return [];
}

export function chunkFile(doc: vscode.TextDocument, syms: vscode.DocumentSymbol[]): Chunk[] {
    const top = [...syms].sort((a, b) => a.range.start.line - b.range.start.line);
    const chunks: Chunk[] = [];
    let cursor = 0;
    const addGap = (to: number) => {
        const text = doc.getText(new vscode.Range(cursor, 0, to, 0)).trim();
        if (text) { chunks.push({ start: cursor, end: to - 1, label: 'module-level code', kind: 'Module' }); }
    };

    for (const s of top) {
        addGap(s.range.start.line);
        chunks.push({ start: s.range.start.line, end: s.range.end.line, label: s.name, kind: vscode.SymbolKind[s.kind] });
        cursor = s.range.end.line + 1;
    }
    addGap(doc.lineCount);
    return chunks;
}