import * as vscode from 'vscode';
import { Agent, AgentId } from './types';
import { claudeAgent } from './claude';
import { grokAgent } from './grok';

export { Agent, AgentId } from './types';

/** Builds the agent selected by the `cin.agent` setting. */
export function getAgent(): Agent {
	const cfg = vscode.workspace.getConfiguration('cin');
	const id = cfg.get<AgentId>('agent', 'claude');
	switch (id) {
		case 'grok':
			return grokAgent({
				path: cfg.get<string>('grok.path') || 'grok',
				model: cfg.get<string>('grok.model', ''),
				args: cfg.get<string[]>('grok.args', []),
			});
		case 'claude':
		default:
			return claudeAgent({
				path: cfg.get<string>('claude.path') || 'claude',
				model: cfg.get<string>('claude.model', 'haiku'),
			});
	}
}
