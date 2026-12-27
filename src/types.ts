/** Id of the box that stands for the file itself. */
export const FILE_ID = '@';

export type FlowKind = 'step' | 'call' | 'decision' | 'loop' | 'exit';
/** One box of a flowchart. Decisions carry branches, loops carry a body in `flow`. */
export type FlowNode = {
	kind: FlowKind;
	title: string;
	start: number;
	end: number;
	branches?: Array<{ label: string; flow: FlowNode[] }>;
	flow?: FlowNode[];
};

/** What the agent says about one unit. */
export type Explanation = { summary: string; how: string; flow: FlowNode[] };

/** A box in the graph: a function, method, class, stretch of top-level code, or the file itself. */
export type Unit = {
	id: string;
	/** Shown name, including the class it belongs to: `Cache.get`. */
	label: string;
	/** Bare identifier, used to find calls. Empty for top-level code. */
	name: string;
	nameLine: number;
	nameChar: number;
	kind: string;
	start: number;
	end: number;
	/** Id of the enclosing class or the file. Empty for the file itself. */
	parent: string;
	/** Classes, namespaces and the file hold other units instead of a flowchart. */
	container: boolean;
	exported: boolean;
	/** The line that declares it, shown until it has been explained. */
	signature: string;
};

/** A variable, field or type. Shown as a chip on its class or file. */
export type Var = { name: string; type: boolean; start: number; end: number; parent: string; users: string[] };

/** An arrow. `entry` links hang units with no caller off their class or file. */
export type Link = {
	from: string;
	to: string;
	kind: 'entry' | 'call' | 'ref';
	/** Lines in `from` where `to` is called or passed along. */
	lines: number[];
	/** For entry links: which row to sit in, so many siblings wrap instead of forming one endless row. */
	row?: number;
};

export type Graph = { units: Unit[]; vars: Var[]; links: Link[] };
/** A unit with whatever is known about it: explained, being explained (`busy`), failed, or none of these yet. */
export type Row = { unit: Unit; busy?: boolean; error?: string } & Partial<Explanation>;
