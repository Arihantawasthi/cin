import { Agent } from './types';
import { runProcess } from './process';

export type GrokConfig = { path: string; model: string; args: string[] };

/**
 * `grok -p` may print the reply as plain text or wrapped in a JSON envelope,
 * depending on the CLI version. Accept both: unwrap a known text field if
 * present, otherwise hand back stdout as-is.
 */
export function unwrapGrok(stdout: string): string {
	const text = stdout.trim();
	try {
		const j = JSON.parse(text);
		for (const k of ['result', 'content', 'text']) {
			if (typeof j?.[k] === 'string') { return j[k]; }
		}
	} catch { /* not JSON: plain-text reply */ }
	return text;
}

export function grokAgent({ path, model, args }: GrokConfig): Agent {
	const base = [...args, ...(model ? ['--model', model] : [])];
	return {
		id: 'grok',
		model,
		fingerprint: JSON.stringify(['grok', model, args]),
		complete: async prompt => unwrapGrok(
			await runProcess(path, [...base, '-p', prompt], { pathSetting: 'cin.grok.path' })
		),
	};
}
