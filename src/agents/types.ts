export type AgentId = 'claude' | 'grok';

/**
 * A CLI coding agent that can answer a single prompt.
 * Adapters hide how each CLI is invoked and how it wraps its reply,
 * so callers only ever see the model's plain-text answer.
 */
export interface Agent {
	readonly id: AgentId;
	/** Model name as configured; empty means the CLI's default. */
	readonly model: string;
	/** Identifies everything that can change the answer (agent, model, extra args). Part of the cache key. */
	readonly fingerprint: string;
	/** Runs the prompt and returns the model's reply as plain text, already unwrapped. */
	complete(prompt: string): Promise<string>;
}
