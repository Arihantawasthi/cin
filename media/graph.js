// @ts-check
// The graph view: a pan/zoom canvas of boxes. Clicking a function opens its flowchart in place.
// Loaded before outline.js, which owns the header and feeds this the current state.

/**
 * @param {{
 *   host: HTMLElement,
 *   h: (tag: string, attrs?: Record<string, any> | null, ...kids: any[]) => HTMLElement,
 *   icons: Record<string, string>,
 *   kindClass: (kind: string) => string,
 *   post: (type: string, data?: Record<string, any>) => void,
 *   open: Record<string, boolean>,
 *   onOpenChange: () => void,
 *   explain: (ids: string[]) => void,
 * }} deps
 */
// eslint-disable-next-line no-unused-vars
function createCinGraph({ host, h, icons, kindClass, post, open, onOpenChange, explain }) {
	const FILE = '@';
	const NS = 'http://www.w3.org/2000/svg';
	const dagre = /** @type {any} */ (globalThis).dagre;
	const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
	const range = (s, e) => 'L' + (s === e ? s + 1 : `${s + 1}–${e + 1}`);
	const kidsOf = n => (n.branches || []).flatMap(b => b.flow).concat(n.flow || []);
	const count = ns => ns.reduce((c, n) => c + 1 + count(kidsOf(n)), 0);
	/** Turns design pixels into the current cin.fontSize scale. */
	let scale = 1;

	function svg(tag, attrs) {
		const el = document.createElementNS(NS, tag);
		for (const [k, v] of Object.entries(attrs || {})) { el.setAttribute(k, String(v)); }
		return el;
	}

	// ── shell ───────────────────────────────────────────

	const edges = svg('svg', { class: 'edges', 'aria-hidden': 'true' });
	const defs = svg('defs');
	for (const [id, size] of [['cin-arrow', 11], ['cin-arrow-small', 7]]) {
		const m = svg('marker', { id, viewBox: '0 0 10 10', refX: 8.5, refY: 5, markerWidth: size, markerHeight: size, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' });
		m.append(svg('path', { d: 'M1 1L9 5L1 9z', fill: 'context-stroke', stroke: 'none' }));
		defs.append(m);
	}
	edges.append(defs);
	const world = h('div', { class: 'world' });
	world.append(edges);
	const map = svg('svg', { class: 'map', 'aria-hidden': 'true' });
	const pct = h('button', { type: 'button', title: 'Reset zoom', 'aria-label': 'Reset zoom to 100%', onclick: () => zoomAt(1) }, '100%');
	const controls = h('div', { class: 'graph-ctl' }, map, h('div', { class: 'zoom' },
		h('button', { type: 'button', title: 'Zoom out', 'aria-label': 'Zoom out', onclick: () => zoomAt(cam.z / 1.25) }, '−'), pct,
		h('button', { type: 'button', title: 'Zoom in', 'aria-label': 'Zoom in', onclick: () => zoomAt(cam.z * 1.25) }, '+'),
		h('button', { type: 'button', title: 'Fit everything', onclick: () => fit() }, 'Fit')));
	const tip = h('div', { class: 'graph-tip' }, 'Drag or scroll to move. Pinch or Ctrl/⌘ + scroll to zoom. Click a box to have it explained. Dashed arrows are callbacks.');
	const cover = h('div', { class: 'graph-cover', hidden: true });
	const view = h('div', {
		class: 'graph-view', tabindex: 0, role: 'application',
		'aria-label': 'Graph of this file. Arrow keys move, plus and minus zoom, 0 fits everything.',
	}, world, tip, controls, cover);
	host.append(view);

	// ── state ───────────────────────────────────────────

	/** @typedef {{ el: HTMLElement, card: HTMLElement, kids: HTMLElement, sig: string, row: any, x: number, y: number, w: number, h: number, ax: number, prevX: number }} Group */
	/** @type {Record<string, Group>} */ let groups = {};
	/** @type {Array<{ from: string, to: string, kind: string, lines: number[], row?: number, el: SVGElement, at?: number[], start?: number[], end?: number[] }>} */ let links = [];
	/** @type {any} */ let latest = null;
	let uri = null, linkSig = '', dirty = false, needsHome = true;
	/** Decisions and loops folded inside an open function. */
	const folded = new Set();
	const openKey = id => `${uri}::${id}`;
	const isOpen = id => !!open[openKey(id)] && !!groups[id]?.row.flow?.length;

	// ── flowchart layout: the main path runs straight down, side branches go right ──

	const px = n => n * scale;
	const VG = () => px(34), HG = () => px(58);
	const shift = (b, dx, dy) => ({
		items: b.items.map(i => ({ ...i, x: i.x + dx, y: i.y + dy })),
		lines: b.lines.map(l => ({ ...l, p: l.p.map(([x, y]) => [x + dx, y + dy]) })),
		labels: b.labels.map(l => ({ ...l, x: l.x + dx, y: l.y + dy })),
		tails: b.tails.map(t => ({ ...t, x: t.x + dx, y: t.y + dy })),
	});
	const merge = (to, b) => { for (const k of ['items', 'lines', 'labels']) { to[k].push(...b[k]); } };
	const joinTo = (t, y) => t.x === 0 ? [[0, t.y], [0, y]] : [[t.x, t.y], [t.x, y - px(15)], [0, y - px(15)], [0, y]];

	/** Stacks nodes on one axis. `tails` are the loose ends that lead on to whatever comes next. */
	function layoutFlow(nodes, key, size) {
		const out = { L: 0, R: 0, H: 0, items: [], lines: [], labels: [], tails: [] };
		/** Side branches that ended: they only push down boxes wide enough to reach them. */
		const ended = [];
		let spine = 0;
		nodes.forEach((n, i) => {
			const b = layoutNode(n, `${key}.${i}`, size);
			const y = i ? Math.max(spine + VG(), ...ended.filter(r => b.R + px(16) > r.left).map(r => r.bottom + VG())) : 0;
			for (const t of out.tails) {
				out.lines.push({ p: joinTo(t, y) });
				if (t.label) { out.labels.push({ x: t.x, y: t.y + px(11), text: t.label }); }
			}
			const m = shift(b, 0, y);
			merge(out, m);
			out.tails = m.tails;
			out.L = Math.max(out.L, b.L);
			out.R = Math.max(out.R, b.R);
			out.H = Math.max(out.H, y + b.H);
			spine = y + (b.spine ?? b.H);
			if (b.ended) { ended.push({ left: b.ended.left, bottom: y + b.ended.bottom }); }
		});
		return out;
	}

	function layoutNode(n, key, size) {
		const { w, h: high } = size(key);
		const self = y => ({ key, x: -w / 2, y, w, h: high });
		/** @type {any} */
		const base = { L: w / 2, R: w / 2, H: high, items: [self(0)], lines: [], labels: [], tails: n.kind === 'exit' ? [] : [{ x: 0, y: high }] };
		if (folded.has(openKey(key))) { return base; }

		if (n.kind === 'loop' && n.flow?.length) {
			const b = layoutFlow(n.flow, key + '.f', size), y = high + VG() + px(6), m = shift(b, 0, y);
			const left = -Math.max(w / 2, b.L) - px(20), right = Math.max(w / 2, b.R) + px(20), bottom = y + b.H + px(18);
			merge(base, m);
			base.lines.push({ p: [[0, high], [0, y]] });
			base.labels.push({ x: 0, y: high + px(13), text: 'each' });
			const ends = m.tails.length ? m.tails : [{ x: 0, y: y + b.H }];
			ends.forEach((t, i) => base.lines.push({
				back: true, bare: i > 0,
				p: i ? [[t.x, t.y], [t.x, bottom], [ends[0].x, bottom]] : [[t.x, t.y], [t.x, bottom], [left, bottom], [left, high / 2], [-w / 2, high / 2]],
			}));
			// The way out leaves from the loop box's right side, so it never crosses the body
			base.lines.push({ p: [[w / 2, high / 2], [right, high / 2]], bare: true });
			base.labels.push({ x: right, y: high / 2 + px(16), text: 'done' });
			base.tails = [{ x: right, y: high / 2 }];
			return { ...base, L: -left, R: right + px(16), H: bottom + px(4) };
		}

		const ways = (n.branches || []).map((b, i) => ({ label: b.label, b: layoutFlow(b.flow, `${key}.b${i}`, size) }));
		if (!ways.length) { return base; }
		const dead = ways.filter(x => !x.b.tails.length);
		if (ways.length === 1 || (ways.length === 2 && dead.length === 1)) {
			const side = ways.length === 1 ? ways[0] : dead[0], main = ways.find(x => x !== side);
			const first = side.b.items[0], d = high / 2 - first.h / 2 - first.y;
			const ny = Math.max(0, -d), sy = Math.max(0, d), ax = w / 2 + HG() + side.b.L, mid = ny + high / 2;
			const m = shift(side.b, ax, sy), out = { items: [self(ny)], lines: [], labels: [], tails: [] };
			merge(out, m);
			out.lines.push({ p: [[w / 2, mid], [ax + first.x, mid]] });
			out.labels.push({ x: w / 2 + HG() / 2 - px(3), y: mid, text: side.label });
			const left = ax - side.b.L, done = !side.b.tails.length;
			let H = Math.max(ny + high, sy + side.b.H), L = w / 2, R = ax + side.b.R, spine = done ? ny + high : H;
			const endedAt = done ? { left, bottom: sy + side.b.H } : null;
			if (main) {
				const y = (main.b.R + px(16) > left ? H : ny + high) + VG(), mm = shift(main.b, 0, y);
				merge(out, mm);
				out.lines.push({ p: [[0, ny + high], [0, y]] });
				out.labels.push({ x: 0, y: ny + high + px(11), text: main.label });
				out.tails = mm.tails;
				spine = y + main.b.H;
				H = Math.max(H, spine);
				L = Math.max(L, main.b.L);
				R = Math.max(R, main.b.R);
			} else {
				const other = { yes: 'no', no: 'yes' }[side.label.toLowerCase()] || 'otherwise';
				out.tails = [{ x: 0, y: ny + high, label: other }, ...m.tails.map(t => ({ ...t, label: '' }))];
			}
			return { ...out, L, R, H, spine, ended: endedAt };
		}

		// Several ways on: fan them out below
		const gap = px(22), total = ways.reduce((s, x) => s + x.b.L + x.b.R, 0) + gap * (ways.length - 1), y = high + px(56);
		let x = -total / 2, H = 0;
		const tails = [];
		for (const { label, b } of ways) {
			const ax = x + b.L, m = shift(b, ax, y);
			merge(base, m);
			tails.push(...m.tails.map(t => ({ ...t, label: '' })));
			base.lines.push({ p: Math.abs(ax) < 1 ? [[0, high], [0, y]] : [[0, high], [0, high + px(18)], [ax, high + px(18)], [ax, y]] });
			base.labels.push({ x: ax, y: high + px(34), text: label });
			x += b.L + b.R + gap;
			H = Math.max(H, y + b.H);
		}
		return { ...base, tails, L: Math.max(w / 2, total / 2), R: Math.max(w / 2, total / 2), H };
	}

	/** SVG path through points, with softened corners. */
	function rounded(p) {
		let d = `M${p[0]}`;
		for (let i = 1; i < p.length - 1; i++) {
			const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
			const before = Math.hypot(b[0] - a[0], b[1] - a[1]), after = Math.hypot(c[0] - b[0], c[1] - b[1]), r = Math.min(8, before / 2, after / 2);
			if (!r) { continue; }
			d += `L${b[0] - (b[0] - a[0]) / before * r},${b[1] - (b[1] - a[1]) / before * r}Q${b} ${b[0] + (c[0] - b[0]) / after * r},${b[1] + (c[1] - b[1]) / after * r}`;
		}
		return d + `L${p[p.length - 1]}`;
	}

	// ── boxes ───────────────────────────────────────────

	const linesButton = (s, e) => h('button', {
		type: 'button', class: 'lines', title: 'Show in editor (double-click to edit)', 'aria-label': `Show lines ${s + 1} to ${e + 1} in the editor`,
		onclick: () => post('jump', { start: s, end: e, preserveFocus: true }),
		ondblclick: () => post('jump', { start: s, end: e, preserveFocus: false }),
	}, range(s, e));

	function makeCard(row) {
		const u = row.unit, file = u.id === FILE;
		const boxes = latest.rows.filter(r => !r.unit.container);
		const noun = boxes.every(r => /Function|Method|Constructor/.test(r.unit.kind)) ? 'function' : 'block';
		const tag = file ? `${boxes.length} ${noun}${boxes.length === 1 ? '' : 's'}` : u.container ? u.kind.toLowerCase() : u.exported ? 'exported' : '';
		const card = h('div', { class: `gcard ${kindClass(u.kind)}`, 'data-s': u.start, 'data-e': u.end },
			h('div', { class: 'gname', title: u.label }, h('span', { class: 'gname-text' }, u.label), h('span', { class: 'gtag' }, tag)));
		if (row.error) {
			card.append(h('p', { class: 'gerror', title: row.error }, 'Couldn’t explain this one'));
		} else if (row.summary === undefined && !row.busy) {
			if (u.signature) { card.append(h('p', { class: 'gsig', title: u.signature }, u.signature)); }
		} else if (row.summary === undefined) {
			card.append(h('div', { class: 'gwait', 'aria-label': 'Explaining' }, h('span', { class: 'sk' }), h('span', { class: 'sk short' }), h('span', { class: 'sk thin' }), h('span', { class: 'sk thin short' })));
		} else {
			card.append(h('p', { class: 'gwhat', title: row.summary }, row.summary), row.how ? h('p', { class: 'ghow', title: row.how }, row.how) : '');
		}
		const vars = latest.vars.filter(v => v.parent === u.id);
		if (vars.length) {
			const chips = vars.map((v, i) => h('button', {
				type: 'button', class: `var${v.type ? ' type' : ''}`, 'data-var': latest.vars.indexOf(v), 'data-s': v.start, 'data-e': v.end, hidden: i >= 24,
				title: v.type ? 'Type' : 'Variable', onclick: () => post('jump', { start: v.start, end: v.end, preserveFocus: true }),
			}, v.name));
			const box = h('div', { class: 'vars' }, chips);
			if (vars.length > 24) {
				const more = h('button', { type: 'button', class: 'var more', onclick: () => { chips.forEach(c => { c.hidden = false; }); more.remove(); buildInside(u.id); relayout(u.id); } }, `+${vars.length - 24} more`);
				box.append(more);
			}
			card.append(box);
		}
		const ask = row.summary === undefined && !row.busy;
		if (!file || ask) {
			// Clicks on these buttons are handled by the card itself
			card.append(h('div', { class: 'foot' },
				ask ? h('button', { type: 'button', class: 'open-btn' }, h('span', { class: 'ico', svg: icons.sparkle }), row.error ? 'Try again' : 'Explain') : null,
				row.flow?.length ? h('button', { type: 'button', class: 'open-btn', 'data-open': '' }) : null,
				file ? null : linesButton(u.start, u.end)));
		}
		card.classList.toggle('ask', ask);
		return card;
	}

	/** Draws a function's flowchart (when open) and measures the whole box. */
	function buildInside(id, fresh = false) {
		const g = groups[id], opened = isOpen(id), width = g.card.offsetWidth;
		const flow = g.row.flow || [], btn = g.card.querySelector('[data-open]');
		if (btn) {
			const n = count(flow);
			btn.replaceChildren(h('span', { class: 'ico', svg: opened ? icons.minus : icons.plus }), opened ? 'Close' : `Open · ${n} ${n === 1 ? 'box' : 'boxes'}`);
			btn.setAttribute('aria-expanded', String(opened));
		}
		g.el.classList.toggle('open', opened);
		g.kids.replaceChildren();
		g.kids.classList.toggle('fresh', fresh);
		const top0 = g.card.offsetHeight;
		if (!opened) {
			g.card.style.left = '0px';
			Object.assign(g, { w: width, h: top0, ax: width / 2 });
			return sizeGroup(g);
		}

		/** @type {Record<string, HTMLElement>} */
		const els = {};
		const make = (nodes, key) => nodes.forEach((n, i) => {
			const k = `${key}.${i}`, inner = count(kidsOf(n)), shut = folded.has(openKey(k));
			const targets = n.kind === 'call' ? links.filter(l => l.from === id && l.lines.some(x => x >= n.start && x <= n.end)).map(l => l.to) : [];
			const el = h('div', { class: `n ${n.kind}`, 'data-k': k, 'data-s': n.start, 'data-e': n.end },
				h('div', { class: 'row' }, icons[n.kind] ? h('span', { class: 'ico', svg: icons[n.kind] }) : null, h('span', { class: 'txt' }, n.title)),
				h('div', { class: 'sub' },
					targets.map(t => h('button', { type: 'button', class: 'go', title: `Go to ${groups[t]?.row.unit.label ?? t}`, onclick: () => goTo(t) }, groups[t]?.row.unit.name || t)),
					inner ? h('button', { type: 'button', class: 'more', 'data-fold': k, 'aria-expanded': String(!shut) }, shut ? `+${inner} hidden` : 'fold') : null,
					linesButton(n.start, n.end)));
			g.kids.append(el);
			els[k] = el;
			if (shut) { return; }
			(n.branches || []).forEach((b, j) => make(b.flow, `${k}.b${j}`));
			make(n.flow || [], `${k}.f`);
		});
		make(flow, id);
		const sizes = Object.fromEntries(Object.entries(els).map(([k, el]) => [k, { w: el.offsetWidth, h: el.offsetHeight }]));
		const b = layoutFlow(flow, id, k => sizes[k]), pad = px(20), top = top0 + px(30);
		const ax = Math.max(width / 2, b.L + pad), right = Math.max(width / 2, b.R + pad), m = shift(b, ax, top);
		for (const i of m.items) { els[i.key].style.left = `${i.x}px`; els[i.key].style.top = `${i.y}px`; }
		const art = svg('svg', { 'aria-hidden': 'true' });
		for (const l of [{ p: [[ax, top0], [ax, top]] }, ...m.lines]) {
			const path = svg('path', { class: `fe${l.back ? ' back' : ''}`, d: rounded(l.p) });
			if (!l.bare) { path.setAttribute('marker-end', 'url(#cin-arrow-small)'); }
			art.append(path);
		}
		g.kids.prepend(art);
		for (const l of m.labels) {
			const el = h('span', { class: 'lab' }, l.text);
			el.style.left = `${l.x}px`;
			el.style.top = `${l.y}px`;
			g.kids.append(el);
		}
		g.card.style.left = `${ax - width / 2}px`;
		Object.assign(g, { w: ax + right, h: top + b.H + pad, ax });
		sizeGroup(g);
	}
	function sizeGroup(g) { g.el.style.width = `${g.w}px`; g.el.style.height = `${g.h}px`; }

	// ── graph layout ────────────────────────────────────

	const ROW_GAP = () => px(84);

	/**
	 * Places the boxes and passing arrows of every row, keeping dagre's left-to-right order: each one is pulled
	 * towards what it connects to, as far as its neighbours allow. Dagre's own columns get very wide in big files.
	 * @param {Array<Array<{ x: number, left: number, right: number, box: boolean, near: any[] }>>} rows
	 */
	function squeeze(rows) {
		for (const row of rows) { row.sort((a, b) => a.x - b.x); }
		for (let pass = 0; pass < 30; pass++) {
			for (const row of pass % 2 ? [...rows].reverse() : rows) {
				let offset = 0;
				/** @type {Array<{ sum: number, n: number, items: Array<{ slot: any, offset: number }> }>} */
				const blocks = [];
				row.forEach((slot, i) => {
					const prev = row[i - 1];
					if (prev) { offset += prev.right + slot.left + px(prev.box && slot.box ? 34 : prev.box || slot.box ? 22 : 12); }
					const want = slot.near.length ? slot.near.reduce((t, o) => t + o.x, 0) / slot.near.length : slot.x;
					blocks.push({ sum: want - offset, n: 1, items: [{ slot, offset }] });
					// Slots that would overlap move as one block, to the average of where they want to be
					while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n > blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
						const b = /** @type {any} */ (blocks.pop()), a = blocks[blocks.length - 1];
						a.sum += b.sum;
						a.n += b.n;
						a.items.push(...b.items);
					}
				});
				for (const b of blocks) { for (const { slot, offset } of b.items) { slot.x = b.sum / b.n + offset; } }
			}
		}
	}

	/** Lets dagre choose rows and their order, then aligns each row to its top edge so opening a box never shifts its neighbours down. */
	function arrange() {
		const d = new dagre.graphlib.Graph();
		d.setGraph({ rankdir: 'TB', nodesep: px(34), edgesep: px(26), ranksep: px(80) });
		for (const [id, g] of Object.entries(groups)) { d.setNode(id, { width: g.w, height: g.h }); }
		// Heavy entry links keep functions nobody calls in the top rows; minlen wraps long rows
		for (const l of links) { d.setEdge(l.from, l.to, l.kind === 'entry' ? { weight: 12, minlen: 1 + (l.row || 0) } : { weight: 1, minlen: 1 }); }
		dagre.layout(d);
		/** @type {Array<{ cy: number, h: number, top: number, ids: string[] }>} */
		const rows = [];
		for (const id in groups) {
			const n = d.node(id);
			let r = rows.find(x => Math.abs(x.cy - n.y) < 1);
			if (!r) { rows.push(r = { cy: n.y, h: 0, top: 0, ids: [] }); }
			r.h = Math.max(r.h, n.height);
			r.ids.push(id);
		}
		rows.sort((a, b) => a.cy - b.cy);
		/** @type {Record<string, { x: number, y: number, row: number }>} */
		const to = {};
		/** @type {Record<string, any>} */
		const slots = {};
		const slotRows = rows.map(r => r.ids.map(id => {
			const g = groups[id];
			return (slots[id] = { x: d.node(id).x - g.w / 2 + g.ax, left: g.ax, right: g.w - g.ax, box: true, near: [] });
		}));
		let y = 0;
		rows.forEach((r, i) => {
			r.top = y;
			for (const id of r.ids) { to[id] = { x: 0, y, row: i }; }
			y += r.h + ROW_GAP();
		});
		/** Where each arrow passes the rows between its ends. @type {Map<any, any[]>} */
		const passing = new Map();
		for (const l of links) {
			const a = to[l.from].row, b = to[l.to].row;
			if (b <= a) { continue; }
			const points = d.edge(l.from, l.to).points, chain = [slots[l.from]];
			for (let i = a + 1; i < b; i++) {
				const q = points.reduce((m, c) => Math.abs(c.y - rows[i].cy) < Math.abs(m.y - rows[i].cy) ? c : m);
				const slot = { x: q.x, left: 0, right: 0, box: false, near: [] };
				slotRows[i].push(slot);
				chain.push(slot);
			}
			chain.push(slots[l.to]);
			for (let i = 1; i < chain.length; i++) { chain[i].near.push(chain[i - 1]); chain[i - 1].near.push(chain[i]); }
			passing.set(l, chain.slice(1, -1));
		}
		squeeze(slotRows);
		for (const id in to) { to[id].x = slots[id].x - groups[id].ax; }
		for (const l of links) {
			const a = to[l.from], b = to[l.to], ga = groups[l.from], gb = groups[l.to];
			if (b.row <= a.row) {
				// Calls back up the graph swing round the right-hand side
				l.end = [a.x + ga.w, a.y + px(40), b.x + gb.w, b.y + px(24)];
				continue;
			}
			const sx = a.x + ga.ax;
			const p = [sx, a.y + ga.h, sx, rows[a.row].top + rows[a.row].h];
			(passing.get(l) || []).forEach((slot, i) => {
				const r = rows[a.row + 1 + i];
				p.push(slot.x, r.top, slot.x, r.top + r.h);
			});
			p.push(b.x + gb.ax, b.y);
			l.end = p;
		}
		return to;
	}

	function wire(p) {
		if (p.length === 4) {
			const out = Math.max(p[0], p[2]) + px(70);
			return `M${p[0]},${p[1]}C${out},${p[1]} ${out},${p[3]} ${p[2]},${p[3]}`;
		}
		let d = `M${p[0]},${p[1]}L${p[2]},${p[3]}`;
		for (let i = 4; i < p.length; i += 4) {
			const m = (p[i - 1] + p[i + 1]) / 2;
			d += `C${p[i - 2]},${m} ${p[i]},${m} ${p[i]},${p[i + 1]}`;
			if (i + 3 < p.length) { d += `L${p[i + 2]},${p[i + 3]}`; }
		}
		return d;
	}

	let tween = 0;
	/** Cleared when the user moves the view themselves, so an unfinished animation doesn't pull it back. */
	let holding = false;
	/** The box explained last, which stays put when its answer arrives. */
	let asked = '';
	/** Moves every box to its new place. The box named by `hold` stays put on screen while the rest makes room. */
	function relayout(hold = '', animate = true) {
		lightUp(...lit);
		const to = arrange(), ms = animate && !still ? 280 : 0, t0 = performance.now(), from = {};
		for (const id in groups) { from[id] = { x: groups[id].x, y: groups[id].y }; }
		const held = groups[hold], hx = held && held.prevX * cam.z + cam.x, hy = held && held.y * cam.z + cam.y;
		for (const l of links) { l.start = l.at && l.end && l.at.length === l.end.length ? l.at : l.end; }
		cancelAnimationFrame(tween);
		holding = !!held;
		const frame = now => {
			const t = ms ? Math.min(1, Math.max(0, now - t0) / ms) : 1, e = 1 - (1 - t) ** 3;
			for (const id in groups) {
				const g = groups[id];
				g.x = from[id].x + (to[id].x - from[id].x) * e;
				g.y = from[id].y + (to[id].y - from[id].y) * e;
				g.el.style.transform = `translate(${g.x}px, ${g.y}px)`;
			}
			for (const l of links) {
				const start = l.start || [];
				l.at = (l.end || []).map((v, i) => start[i] + (v - start[i]) * e);
				l.el.setAttribute('d', wire(l.at));
			}
			if (held && holding) { cam.x = hx - (held.x + held.ax) * cam.z; cam.y = hy - held.y * cam.z; }
			applyCamera();
			if (t < 1) { tween = requestAnimationFrame(frame); }
		};
		frame(t0);
	}

	/** Runs a change to one box, then makes room for it. */
	function reshape(id, change) {
		const g = groups[id], before = g.ax;
		g.prevX = g.x + before;
		change();
		buildInside(id, true);
		g.x += before - g.ax;
		relayout(id);
	}

	/** Opens or closes a box. One that hasn't been explained is explained first, then opens by itself. */
	function toggle(id) {
		const row = groups[id]?.row;
		if (row && row.summary === undefined && !row.busy) {
			open[openKey(id)] = true;
			asked = id;
			tip.hidden = true;
			explain([id]);
			onOpenChange();
			return;
		}
		if (!row?.flow?.length) { return; }
		reshape(id, () => { open[openKey(id)] = !isOpen(id); });
		tip.hidden = true;
		onOpenChange();
	}

	// ── camera ──────────────────────────────────────────

	const cam = { x: 0, y: 0, z: 1 }, MIN = .1, MAX = 2.5;
	const clampZoom = z => Math.min(MAX, Math.max(MIN, z));

	function applyCamera() {
		world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
		const s = 22 * cam.z * (cam.z < .5 ? 2 : 1);
		view.style.backgroundSize = `${s}px ${s}px`;
		view.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
		pct.textContent = `${Math.round(cam.z * 100)}%`;
		const b = bounds(), m = 60;
		if (!b) { return; }
		map.setAttribute('viewBox', `${b.x - m} ${b.y - m} ${b.w + 2 * m} ${b.h + 2 * m}`);
		map.replaceChildren(
			...Object.entries(groups).map(([id, g]) => svg('rect', { x: g.x, y: g.y, width: g.w, height: g.h, rx: 12, class: isOpen(id) ? 'o' : '' })),
			svg('rect', { class: 'v', x: -cam.x / cam.z, y: -cam.y / cam.z, width: view.clientWidth / cam.z, height: view.clientHeight / cam.z }));
	}

	function bounds() {
		const all = Object.values(groups);
		if (!all.length) { return null; }
		const x = Math.min(...all.map(g => g.x)), y = Math.min(...all.map(g => g.y));
		return { x, y, w: Math.max(...all.map(g => g.x + g.w)) - x, h: Math.max(...all.map(g => g.y + g.h)) - y };
	}

	function zoomAt(z, x = view.clientWidth / 2, y = view.clientHeight / 2) {
		z = clampZoom(z);
		cam.x = x - (x - cam.x) * z / cam.z;
		cam.y = y - (y - cam.y) * z / cam.z;
		cam.z = z;
		applyCamera();
	}

	let flight = 0;
	function moveTo(x, y, z = cam.z) {
		cancelAnimationFrame(flight);
		holding = false;
		const a = { ...cam }, t0 = performance.now(), ms = still ? 0 : 320;
		const frame = now => {
			const t = ms ? Math.min(1, Math.max(0, now - t0) / ms) : 1, e = 1 - (1 - t) ** 3;
			Object.assign(cam, { x: a.x + (x - a.x) * e, y: a.y + (y - a.y) * e, z: a.z + (z - a.z) * e });
			applyCamera();
			if (t < 1) { flight = requestAnimationFrame(frame); }
		};
		frame(t0);
	}

	function fit() {
		const b = bounds();
		if (!b) { return; }
		const z = clampZoom(Math.min(1.1, (view.clientWidth - 48) / b.w, (view.clientHeight - 48) / b.h));
		moveTo((view.clientWidth - b.w * z) / 2 - b.x * z, (view.clientHeight - b.h * z) / 2 - b.y * z, z);
	}

	/** Opening view: readable text, with the file box at the top. */
	function home() {
		const b = bounds(), g = groups[FILE];
		if (!b || !g) { return; }
		cam.z = Math.min(1, Math.max(.72, (view.clientWidth - 48) / b.w));
		cam.x = b.w * cam.z <= view.clientWidth ? (view.clientWidth - b.w * cam.z) / 2 - b.x * cam.z : view.clientWidth / 2 - (g.x + g.ax) * cam.z;
		cam.y = 24 - b.y * cam.z;
		applyCamera();
	}

	function goTo(id) {
		const g = groups[id];
		if (!g) { return; }
		const z = Math.max(.8, Math.min(1.2, cam.z));
		moveTo(view.clientWidth / 2 - (g.x + g.ax) * z, Math.max(40, view.clientHeight * .16) - g.y * z, z);
		g.el.classList.add('ping');
		setTimeout(() => g.el.classList.remove('ping'), 1300);
	}

	/** Pans just enough to centre an element that is off screen. */
	function reveal(el) {
		const b = el.getBoundingClientRect(), r = view.getBoundingClientRect();
		if (b.left >= r.left && b.right <= r.right && b.top >= r.top && b.bottom <= r.bottom) { return; }
		moveTo(cam.x + r.left + r.width / 2 - (b.left + b.right) / 2, cam.y + r.top + r.height / 2 - (b.top + b.bottom) / 2);
	}

	view.addEventListener('wheel', e => {
		e.preventDefault();
		cancelAnimationFrame(flight);
		holding = false;
		const unit = e.deltaMode === 1 ? 16 : 1, r = view.getBoundingClientRect();
		if (e.ctrlKey || e.metaKey) {
			zoomAt(cam.z * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * unit)) * .009), e.clientX - r.left, e.clientY - r.top);
			return;
		}
		const sideways = e.shiftKey && !e.deltaX;
		cam.x -= (sideways ? e.deltaY : e.deltaX) * unit;
		cam.y -= sideways ? 0 : e.deltaY * unit;
		applyCamera();
	}, { passive: false });

	/** @type {Map<number, number[]>} */
	const pointers = new Map();
	let dragged = false, pressed = [0, 0];
	view.addEventListener('pointerdown', e => {
		if (e.button > 1 || controls.contains(/** @type {Node} */ (e.target))) { return; }
		if (!pointers.size) { dragged = false; pressed = [e.clientX, e.clientY]; }
		pointers.set(e.pointerId, [e.clientX, e.clientY]);
		cancelAnimationFrame(flight);
		holding = false;
	});
	addEventListener('pointermove', e => {
		const last = pointers.get(e.pointerId);
		if (!last) { return; }
		const now = [e.clientX, e.clientY];
		if (!dragged && pointers.size < 2 && Math.hypot(now[0] - pressed[0], now[1] - pressed[1]) < 5) { return; }
		if (!dragged) {
			dragged = true;
			view.classList.add('drag');
			try { view.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
		}
		if (pointers.size === 2) {
			const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1] ?? now, r = view.getBoundingClientRect();
			const apart = p => Math.hypot(p[0] - other[0], p[1] - other[1]);
			cam.x += (now[0] - last[0]) / 2;
			cam.y += (now[1] - last[1]) / 2;
			zoomAt(cam.z * apart(now) / Math.max(1, apart(last)), (now[0] + other[0]) / 2 - r.left, (now[1] + other[1]) / 2 - r.top);
		} else {
			cam.x += now[0] - last[0];
			cam.y += now[1] - last[1];
			applyCamera();
		}
		pointers.set(e.pointerId, now);
	});
	const lift = e => {
		if (!pointers.delete(e.pointerId) || pointers.size) { return; }
		view.classList.remove('drag');
		// The click that ends a drag still has to see `dragged`; keyboard clicks after it must not
		setTimeout(() => { dragged = false; });
	};
	addEventListener('pointerup', lift);
	addEventListener('pointercancel', lift);

	view.addEventListener('scroll', () => view.scrollTo(0, 0)); // focusing an off-screen box must not shift the canvas
	view.addEventListener('focusin', e => {
		const t = /** @type {HTMLElement} */ (e.target);
		if (world.contains(t) && t.matches(':focus-visible')) { reveal(t); }
	});
	view.addEventListener('keydown', e => {
		if (e.metaKey || e.ctrlKey || e.altKey) { return; }
		const step = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
		if (step) { cam.x += step[0]; cam.y += step[1]; applyCamera(); }
		else if (e.key === '+' || e.key === '=') { zoomAt(cam.z * 1.2); }
		else if (e.key === '-') { zoomAt(cam.z / 1.2); }
		else if (e.key === '0') { fit(); }
		else { return; }
		e.preventDefault();
	});
	map.addEventListener('click', e => {
		const ctm = /** @type {SVGSVGElement} */ (map).getScreenCTM();
		if (!ctm) { return; }
		const p = new DOMPoint(/** @type {MouseEvent} */ (e).clientX, /** @type {MouseEvent} */ (e).clientY).matrixTransform(ctm.inverse());
		moveTo(view.clientWidth / 2 - p.x * cam.z, view.clientHeight / 2 - p.y * cam.z);
	});

	// ── clicks and hover ────────────────────────────────

	world.addEventListener('click', e => {
		if (dragged) { e.stopPropagation(); return; }
		const t = /** @type {HTMLElement} */ (e.target), id = /** @type {HTMLElement | null} */ (t.closest('.g'))?.dataset.g;
		if (!id || t.closest('.lines, .go, .var')) { return; }
		const box = t.closest('.n'), fold = /** @type {HTMLElement | null} */ (box?.querySelector('[data-fold]'))?.dataset.fold;
		if (fold) {
			const k = openKey(fold), byKey = document.activeElement?.matches('[data-fold]:focus-visible');
			reshape(id, () => { if (!folded.delete(k)) { folded.add(k); } });
			if (byKey) { /** @type {HTMLElement | null} */ (groups[id].kids.querySelector(`[data-fold="${CSS.escape(fold)}"]`))?.focus({ preventScroll: true }); }
		} else if (!box && t.closest('.gcard')) {
			toggle(id);
		}
	}, true);

	/** The visible box holding a line. When its parent is folded, that is the parent. */
	function boxAt(id, line) {
		let best = null;
		for (const n of /** @type {NodeListOf<HTMLElement>} */ (groups[id].kids.querySelectorAll('.n'))) {
			const s = Number(n.dataset.s), e = Number(n.dataset.e);
			if (line >= s && line <= e && (!best || e - s <= Number(best.dataset.e) - Number(best.dataset.s))) { best = n; }
		}
		return best;
	}

	/** @type {[string, string]} */
	let lit = ['', ''];
	/**
	 * Lights up a unit's arrows, the boxes at their far ends, and the exact boxes that make each call.
	 * With `key`, only the calls made by that one box.
	 */
	function lightUp(id, key) {
		lit = [id, key];
		for (const n of /** @type {NodeListOf<HTMLElement>} */ (world.querySelectorAll('.n.caller'))) { n.classList.remove('caller'); delete n.dataset.calls; }
		/** @type {Map<HTMLElement, Set<string>>} */
		const calls = new Map();
		const on = new Set();
		for (const l of id && groups[id] ? links : []) {
			if (l.from !== id && l.to !== id) { continue; }
			if (l.kind === 'entry') { if (!key) { on.add(l); } continue; }
			const boxes = l.lines.map(line => boxAt(l.from, line)).filter(n => n && (!key || n.dataset.k === key));
			if (key && (l.from !== id || !boxes.length)) { continue; }
			on.add(l);
			for (const n of boxes) { calls.set(n, (calls.get(n) || new Set()).add(groups[l.to].row.unit.name)); }
		}
		calls.forEach((names, n) => { n.dataset.calls = `→ ${[...names].join(', ')}`; n.classList.add('caller'); });
		world.classList.toggle('lit', on.size > 0);
		for (const l of links) { l.el.classList.toggle('on', on.has(l)); }
		for (const g in groups) { groups[g].el.classList.toggle('on', g !== id && g !== FILE && [...on].some(l => l.from === g || l.to === g)); }
	}

	let hovered = null;
	world.addEventListener('mouseover', e => {
		if (pointers.size) { return; }
		const t = /** @type {HTMLElement} */ (e.target), chip = /** @type {HTMLElement | null} */ (t.closest('.var[data-var]'));
		const box = chip || /** @type {HTMLElement | null} */ (t.closest('.n, .gcard')), id = /** @type {HTMLElement | null} */ (t.closest('.g'))?.dataset.g;
		if (box === hovered) { return; }
		hovered = box;
		const users = chip ? latest.vars[Number(chip.dataset.var)]?.users : null;
		for (const g in groups) {
			groups[g].el.classList.toggle('uses', !!users?.includes(g));
			groups[g].el.classList.toggle('dim', users ? !users.includes(g) && g !== id : !!query && !hits.includes(g));
		}
		lightUp(box && !chip && id && id !== FILE ? id : '', box?.dataset.k || '');
		post('hover', box && (chip || id !== FILE) ? { start: Number(box.dataset.s), end: Number(box.dataset.e) } : {});
	});
	world.addEventListener('mouseleave', () => {
		if (!hovered) { return; }
		hovered = null;
		lightUp('', '');
		for (const g in groups) { groups[g].el.classList.remove('uses'); }
		find(query);
		post('hover');
	});

	// ── find ────────────────────────────────────────────

	let query = '';
	/** @type {string[]} */ let hits = [];
	let turn = 0;
	function find(q) {
		if (q !== query) { turn = 0; }
		query = q;
		const words = r => [r.unit.label, r.summary, r.how, ...(function titles(ns) { return ns.flatMap(n => [n.title, ...titles(kidsOf(n))]); })(r.flow || [])].join('\n').toLowerCase();
		hits = q && latest ? latest.rows.filter(r => r.unit.id !== FILE && words(r).includes(q)).map(r => r.unit.id) : [];
		for (const g in groups) { groups[g].el.classList.toggle('dim', !!q && !hits.includes(g)); }
		return hits.length;
	}

	// ── public ──────────────────────────────────────────

	const visible = () => view.clientWidth > 0;

	/** Takes the latest state and redraws only the boxes that changed. */
	function update(state) {
		latest = state;
		if (!visible()) { dirty = true; return; }
		dirty = false;
		const next = state.file?.uri ?? null;
		const size = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
		if (next !== uri || size !== scale) {
			for (const g of Object.values(groups)) { g.el.remove(); }
			for (const l of links) { l.el.remove(); }
			if (next !== uri) { folded.clear(); needsHome = true; }
			groups = {};
			links = [];
			linkSig = '';
			hovered = null;
			lit = ['', ''];
			uri = next;
			scale = size;
		}

		const ids = new Set(state.rows.map(r => r.unit.id));
		const sig = JSON.stringify(state.links);
		let changed = false;
		const relinked = sig !== linkSig;
		if (relinked) {
			for (const l of links) { l.el.remove(); }
			links = state.links.filter(l => ids.has(l.from) && ids.has(l.to)).map(l => {
				const el = svg('path', { class: `e ${l.kind}`, 'marker-end': 'url(#cin-arrow)' });
				edges.append(el);
				return { ...l, el };
			});
			linkSig = sig;
			changed = true;
		}
		for (const id in groups) { if (!ids.has(id)) { groups[id].el.remove(); delete groups[id]; changed = true; } }
		const rebuilt = [];
		for (const row of state.rows) {
			const id = row.unit.id, vars = state.vars.filter(v => v.parent === id);
			const s = JSON.stringify([row, vars, id === FILE ? state.rows.length : 0]);
			let g = groups[id];
			if (g?.sig === s) { g.row = row; if (relinked && isOpen(id)) { rebuilt.push(id); } continue; }
			const card = makeCard(row);
			if (!g) {
				const kids = h('div', { class: 'kids' }), el = h('div', { class: `g${id === FILE ? ' file' : ''}`, 'data-g': id }, card, kids);
				world.append(el);
				g = groups[id] = { el, card, kids, sig: s, row, x: 0, y: 0, w: 0, h: 0, ax: 0, prevX: 0 };
			} else {
				g.card.replaceWith(card);
				Object.assign(g, { card, sig: s, row });
			}
			rebuilt.push(id);
		}
		const hold = rebuilt.includes(asked) && onScreen(asked) ? asked : nearest();
		if (hold) { groups[hold].prevX = groups[hold].x + groups[hold].ax; }
		rebuilt.forEach(id => buildInside(id));
		if (changed || rebuilt.length) {
			relayout(needsHome ? '' : hold, !needsHome);
			if (query) { find(query); }
			if (needsHome && state.rows.length) { needsHome = false; home(); }
		}
	}

	function onScreen(id) {
		const g = groups[id];
		return !!g?.w && (g.y + g.h) * cam.z + cam.y > 0 && g.y * cam.z + cam.y < view.clientHeight
			&& (g.x + g.w) * cam.z + cam.x > 0 && g.x * cam.z + cam.x < view.clientWidth;
	}

	/** The box that should stay still when explanations arrive: the file while it is on screen, else whatever is in the middle. */
	function nearest() {
		if (onScreen(FILE)) { return FILE; }
		const cx = (view.clientWidth / 2 - cam.x) / cam.z, cy = (view.clientHeight / 2 - cam.y) / cam.z;
		let best = '', far = Infinity;
		for (const id in groups) {
			const g = groups[id], d = Math.hypot(g.x + g.ax - cx, g.y - cy);
			if (g.w && d < far) { best = id; far = d; }
		}
		return best;
	}

	new ResizeObserver(() => {
		if (!visible()) { return; }
		if (dirty) { update(latest); } else { applyCamera(); }
	}).observe(view);

	const openable = () => (latest?.rows || []).filter(r => r.flow?.length).map(r => r.unit.id);
	return {
		update,
		find,
		focus: () => view.focus(),
		/** Flies to the next search hit. */
		nextHit: () => { if (hits.length) { goTo(hits[turn++ % hits.length]); } },
		anyOpen: () => openable().some(id => open[openKey(id)]),
		canOpen: () => openable().length > 0,
		setAll(want) {
			for (const id of openable()) { open[openKey(id)] = want; }
			if (!visible()) { dirty = true; return; }
			for (const id of openable()) { buildInside(id); }
			relayout('', false);
			fit();
		},
		/** Marks the box under the editor cursor, optionally bringing it into view. */
		cursor(line, follow) {
			for (const el of world.querySelectorAll('.here')) { el.classList.remove('here'); }
			if (line === null || !latest) { return; }
			const unit = latest.rows.map(r => r.unit).filter(u => u.id !== FILE && line >= u.start && line <= u.end)
				.sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
			const g = unit && groups[unit.id];
			if (!g) { return; }
			g.el.classList.add('here');
			const box = boxAt(unit.id, line);
			box?.classList.add('here');
			if (follow && visible()) { reveal(box || g.card); }
		},
		/** Covers the canvas with a message, or clears it. */
		message(el) {
			cover.hidden = !el;
			cover.replaceChildren(...(el ? [el] : []));
			controls.hidden = !!el;
			if (el) { tip.classList.add('off'); } else { tip.classList.remove('off'); }
		},
	};
}
