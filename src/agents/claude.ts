import { Agent } from './types';
import { runProcess } from './process';

export type ClaudeConfig = { path: string; model: string };

/** `claude -p --output-format json` prints `{ "result": "<reply>", "is_error": bool, ... }`. */
export function unwrapClaude(stdout: string): string {
	const res = JSON.parse(stdout);
	if (res?.is_error) { throw new Error(`claude: ${res.result ?? 'unknown error'}`); }
	if (typeof res?.result !== 'string') { throw new Error('claude: unexpected output format'); }
	return res.result;
}

export function claudeAgent({ path, model }: ClaudeConfig): Agent {
	const args = ['-p', '--output-format', 'json', ...(model ? ['--model', model] : [])];
	return {
		id: 'claude',
		model,
		fingerprint: JSON.stringify(['claude', model]),
		complete: async prompt => unwrapClaude(
			await runProcess(path, args, { stdin: prompt, pathSetting: 'cin.claude.path' })
		),
	};
}
