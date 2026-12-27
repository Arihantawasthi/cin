import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

/** Runs the real extension with a stand-in for the claude CLI that logs every prompt it gets. */
suite('extension', function () {
	this.timeout(60_000);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cin-test-'));
	const log = path.join(dir, 'calls.log'), cli = path.join(dir, 'claude.js'), file = path.join(dir, 'sample.ts');
	const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
	const config = () => vscode.workspace.getConfiguration('cin');
	const settled = async (n: number) => {
		for (let i = 0; i < 100 && calls().length < n; i++) { await new Promise(r => setTimeout(r, 200)); }
		await new Promise(r => setTimeout(r, 1500)); // long enough to notice calls that shouldn't happen
		return calls().sort();
	};

	suiteSetup(async function () {
		if (process.platform === 'win32') { this.skip(); }
		fs.writeFileSync(cli, `#!/usr/bin/env node
let p = '';
process.stdin.on('data', d => p += d).on('end', () => {
	require('fs').appendFileSync(${JSON.stringify(log)}, /(?:Chunk label|Name): (.*)/.exec(p)[1] + '\\n');
	console.log(JSON.stringify({ result: JSON.stringify({ summary: 'Does it', how: 'Somehow.', flow: [] }) }));
});
`, { mode: 0o755 });
		fs.writeFileSync(file, 'function a() {\n\treturn b();\n}\nfunction b() {\n\treturn 1;\n}\n');
		await config().update('claude.path', cli, vscode.ConfigurationTarget.Global);
	});

	suiteTeardown(async () => {
		await config().update('claude.path', undefined, vscode.ConfigurationTarget.Global);
		await vscode.commands.executeCommand('workbench.action.closeAllEditors');
		fs.rmSync(dir, { recursive: true, force: true });
	});

	test('explains each box once, then only what changed', async () => {
		const doc = await vscode.workspace.openTextDocument(file);
		await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
		assert.deepStrictEqual(await settled(3), ['a', 'b', 'sample.ts']);
		assert.ok(vscode.window.tabGroups.all.some(g => g.tabs.some(t => t.label === 'Outline · sample.ts')), 'the graph panel should be open');

		// Editing one body and saving asks about that function only
		const edit = new vscode.WorkspaceEdit();
		edit.replace(doc.uri, new vscode.Range(4, 0, 4, 10), '\treturn 2;');
		await vscode.workspace.applyEdit(edit);
		await doc.save();
		assert.deepStrictEqual(await settled(4), ['a', 'b', 'b', 'sample.ts']);

		// Saving again without changes asks nothing
		await doc.save();
		await vscode.commands.executeCommand('cin.open');
		assert.strictEqual((await settled(4)).length, 4);
	});
});
