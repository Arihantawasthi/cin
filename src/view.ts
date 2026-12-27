import * as vscode from 'vscode';
import { randomBytes } from 'crypto';

/** Static shell; the outline itself is rendered client-side by media/outline.js and media/graph.js from posted state. */
export function page(webview: vscode.Webview, extensionUri: vscode.Uri): string {
	const nonce = randomBytes(16).toString('base64');
	const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', name));
	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy"
		content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:;">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<link rel="stylesheet" href="${asset('outline.css')}">
	<link rel="stylesheet" href="${asset('graph.css')}">
	<title>Outline</title>
</head>
<body>
	<div id="app"></div>
	<script nonce="${nonce}" src="${asset('vendor/dagre.min.js')}"></script>
	<script nonce="${nonce}" src="${asset('graph.js')}"></script>
	<script nonce="${nonce}" src="${asset('outline.js')}"></script>
</body>
</html>`;
}
