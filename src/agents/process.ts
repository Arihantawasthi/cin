import { spawn } from 'child_process';
import * as os from 'os';

export type RunOptions = {
	/** Written to the process's stdin; stdin is closed either way so the CLI never waits on it. */
	stdin?: string;
	timeoutMs?: number;
	/** Setting to point the user at when the binary can't be found. */
	pathSetting: string;
};

export function runProcess(bin: string, args: string[], opts: RunOptions): Promise<string> {
	const timeoutMs = opts.timeoutMs ?? 120_000;
	return new Promise((resolve, reject) => {
		// Run outside the workspace so the agent doesn't pick up project config or files
		const p = spawn(bin, args, { cwd: os.tmpdir() });
		let out = '', err = '', settled = false;
		const settle = (fn: () => void) => {
			if (settled) { return; }
			settled = true;
			clearTimeout(timer);
			fn();
		};
		const timer = setTimeout(() => {
			p.kill();
			settle(() => reject(new Error(`${bin} timed out after ${timeoutMs / 1000}s`)));
		}, timeoutMs);

		p.stdout.on('data', d => (out += d));
		p.stderr.on('data', d => (err += d));
		p.stdin.on('error', () => { /* surfaced via 'error' / 'close' */ });
		p.on('error', (e: NodeJS.ErrnoException) => settle(() => reject(
			e.code === 'ENOENT' ? new Error(`"${bin}" not found; set "${opts.pathSetting}" to its absolute path`) : e
		)));
		p.on('close', code => settle(() => (
			code === 0 ? resolve(out) : reject(new Error(err.trim() || `${bin} exited with code ${code}`))
		)));

		if (opts.stdin !== undefined) { p.stdin.write(opts.stdin); }
		p.stdin.end();
	});
}
