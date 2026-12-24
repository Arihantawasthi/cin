import * as vscode from 'vscode';
import { spawn } from 'child_process';
import * as os from 'os';
import { Chunk } from './types';

export function askClaude(prompt: string): Promise<string> {
    const bin = vscode.workspace.getConfiguration('cin').get<string>('claudePath') || 'claude';
    return new Promise((resolve, reject) => {
        const p = spawn(
            bin,
            ['-p', '--model', 'haiku', '--output-format', 'json'],
            { cwd: os.tmpdir() }
        );
        let out = '', err = '';
        p.stdout.on('data', d => (out += d));
        p.stderr.on('data', d => (err += d));
        p.on('error', reject);
        p.on('close', code => (code === 0 ? resolve(out) : reject(new Error(err || `exit ${code}`))));
        p.stdin.write(prompt);
        p.stdin.end();
    });
}

export function buildPrompt(doc: vscode.TextDocument, c: Chunk): string {
    const numbered: string[] = [];
    for (let i = c.start; i <= c.end; i++) { numbered.push(`${i}| ${doc.lineAt(i).text}`); }
    return `You are building a semantic outline of source code for a developer.
        Below is a code chunk. Each line is prefixed with its absolute line number and "| ".

        Return ONLY a JSON object, with no prose and no code fences:
        {"summary": string, "children": [Node]}
        Node = {"title": string, "start": number, "end": number, "children": [Node]}

        Rules:
        - "summary": at most 10 words, plain language, what this whole chunk does.
        - "children": the main logical blocks inside the chunk, grouped by domain / separation of concerns
        (e.g. validation, database access, pricing rules, setup). Do NOT explain individual lines.
        - Each title: at most 10 words, plain language, says what the block does, not how.
        - start/end are the absolute line numbers from the prefixes, inclusive. Children must be in order and must not overlap.
        - Nest at most 2 levels. Nest only when a block is big enough to hold distinct concerns.
        - If the chunk is small or has a single concern, return "children": [].

        Chunk label: ${c.label}
        Code:
        ${numbered.join('\n')}`;
}

export function extractJson(raw: string): any {
    const text: string = JSON.parse(raw).result ?? '';
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}