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
	const calls = (): string[] => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
	const config = () => vscode.workspace.getConfiguration('cin');
	const settled = async (n: number) => {
		for (let i = 0; i < 40 && calls().length < n; i++) { await new Promise(r => setTimeout(r, 200)); }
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

	const panels = () => vscode.window.tabGroups.all.flatMap(g => g.tabs).filter(t => t.label.startsWith('Outline'));
	const show = async (f: string) => {
		const doc = await vscode.workspace.openTextDocument(f);
		await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
		return doc;
	};

	test('sends nothing until asked, then only what is missing', async () => {
		const doc = await show(file);
		await settled(1);
		assert.strictEqual(panels().length, 0, 'opening a file should not open the panel');

		await vscode.commands.executeCommand('cin.open');
		assert.deepStrictEqual(await settled(1), [], 'drawing the graph should not call the agent');
		assert.deepStrictEqual(panels().map(t => t.label), ['Outline · sample.ts']);

		await vscode.commands.executeCommand('cin.explainFile');
		assert.deepStrictEqual(await settled(3), ['a', 'b', 'sample.ts']);

		// Saving an edit asks nothing by itself; asking again only covers the edited function
		const edit = new vscode.WorkspaceEdit();
		edit.replace(doc.uri, new vscode.Range(4, 0, 4, 10), '\treturn 2;');
		await vscode.workspace.applyEdit(edit);
		await doc.save();
		assert.strictEqual((await settled(4)).length, 3);
		await vscode.commands.executeCommand('cin.explainFile');
		assert.deepStrictEqual(await settled(4), ['a', 'b', 'b', 'sample.ts']);
	});

	test('follows the editor while open and stays closed once closed', async () => {
		const other = path.join(dir, 'other.ts');
		fs.writeFileSync(other, 'export function c() {\n\treturn 3;\n}\n');
		await show(other);
		await new Promise(r => setTimeout(r, 1500));
		assert.deepStrictEqual(panels().map(t => t.label), ['Outline · other.ts']);

		await vscode.window.tabGroups.close(panels());
		await show(file);
		await new Promise(r => setTimeout(r, 1000));
		assert.strictEqual(panels().length, 0);
		assert.strictEqual(calls().length, 4, 'switching files should not call the agent');
	});
});
