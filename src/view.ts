import { esc } from './utils';
import { Node, Row } from './types';


export function renderNode(n: Node): string {
	const attrs = `data-start="${n.start}" data-end="${n.end}"`;
	const range = `<span class="range">${n.start + 1}-${n.end + 1}</span>`;
	if (!n.children.length) {
		return `<div class="row leaf" ${attrs}><span>${esc(n.title)}</span>${range}</div>`;
	}
	return `<details><summary class="row" ${attrs}><span>${esc(n.title)}</span>${range}</summary>
		<div class="kids">${n.children.map(renderNode).join('')}</div></details>`;
}

export function renderRow(r: Row): string {
	const title = r.error ? `⚠ ${r.chunk.label} (failed, see Output)` : (r.summary ?? `${r.chunk.label} …`);
	return renderNode({ title, start: r.chunk.start, end: r.chunk.end, children: r.children });
}

export function page(title: string, body: string): string {
	return `<!DOCTYPE html>
        <html><head><meta charset="UTF-8">
        <style>
            body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 8px; }
            .row { display: flex; justify-content: space-between; gap: 12px; padding: 5px 8px; cursor: pointer; border-radius: 4px; }
            .row:hover { background: var(--vscode-list-hoverBackground); }
            .leaf { padding-left: 22px; }
            .range { opacity: 0.55; white-space: nowrap; }
            .kids { margin-left: 14px; border-left: 1px solid var(--vscode-editorIndentGuide-background); }
            summary { list-style: none; }
            summary::-webkit-details-marker { display: none; }
            summary::before { content: '▸'; width: 14px; flex: none; }
            details[open] > summary::before { content: '▾'; }
        </style></head>
        <body>
            <h3>${esc(title)}</h3>
            ${body}
            <script>
                const vscode = acquireVsCodeApi();
                document.addEventListener('click', e => {
                    const el = e.target.closest('[data-start]');
                    if (el) vscode.postMessage({ type: 'jump', start: +el.dataset.start, end: +el.dataset.end });
                });
            </script>
        </body></html>`;
}