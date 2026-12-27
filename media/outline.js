// @ts-check
// Client side of the outline webview. The extension posts the whole view state;
// this script owns the header, the list view and everything purely visual: expand state,
// filter, focus, animation. The graph view lives in graph.js.
(function () {
	// @ts-ignore: provided by the webview host
	const vscode = acquireVsCodeApi();
	const persisted = vscode.getState() || {};
	/** @type {Record<string, boolean>} user's expand/collapse overrides, by node key */
	const open = persisted.open || {};
	/** @type {Record<string, boolean>} functions whose flowchart is open in the graph */
	const graphOpen = persisted.graphOpen || {};
	/** @type {'graph' | 'list'} */ let mode = 'graph';
	const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

	/** @type {any} */ let state = null;
	/** @type {number | null} */ let cursor = null;
	/** @type {string | null} */ let uri = null;
	let filter = '';
	let matches = 0;
	let animateAll = false;
	/** @type {string | null} */ let hoverKey = null;
	const revealed = new Set();

	const ICONS = {
		refresh: '<svg viewBox="0 0 16 16"><path d="M13.25 8a5.25 5.25 0 1 1-1.54-3.71"/><path d="M13.25 2.75v2.5h-2.5"/></svg>',
		sparkle: '<svg viewBox="0 0 16 16"><path d="M7 1.75l1.3 3.45 3.45 1.3-3.45 1.3L7 11.25 5.7 7.8 2.25 6.5 5.7 5.2z"/><path d="M12.25 10.25l.55 1.45 1.45.55-1.45.55-.55 1.45-.55-1.45-1.45-.55 1.45-.55z"/></svg>',
		collapse: '<svg viewBox="0 0 16 16"><path d="M4.5 2.5L8 6l3.5-3.5"/><path d="M4.5 13.5L8 10l3.5 3.5"/></svg>',
		expand: '<svg viewBox="0 0 16 16"><path d="M4.5 6L8 2.5 11.5 6"/><path d="M4.5 10L8 13.5l3.5-3.5"/></svg>',
		copy: '<svg viewBox="0 0 16 16"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 3.5v-.2A1.3 1.3 0 0 0 9.2 2H3.3A1.3 1.3 0 0 0 2 3.3v5.9a1.3 1.3 0 0 0 1.3 1.3h.2"/></svg>',
		search: '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.4 10.4L14 14"/></svg>',
		close: '<svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>',
		chevron: '<svg viewBox="0 0 16 16"><path d="M6 3.5L10.5 8 6 12.5"/></svg>',
		warning: '<svg viewBox="0 0 16 16"><path d="M8 2.2l6 10.6H2z"/><path d="M8 6.6v2.9"/><path d="M8 11.4v.1"/></svg>',
		check: '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg>',
		graph: '<svg viewBox="0 0 16 16"><rect x="5" y="1.75" width="6" height="4" rx="1"/><rect x="1.5" y="10.25" width="5" height="4" rx="1"/><rect x="9.5" y="10.25" width="5" height="4" rx="1"/><path d="M8 5.75V8M4 10.25V8h8v2.25"/></svg>',
		list: '<svg viewBox="0 0 16 16"><path d="M2.5 4h11M5 8h8.5M7.5 12h6"/></svg>',
		plus: '<svg viewBox="0 0 16 16"><path d="M8 4v8M4 8h8"/></svg>',
		minus: '<svg viewBox="0 0 16 16"><path d="M4 8h8"/></svg>',
		call: '<svg viewBox="0 0 16 16"><path d="M3 8h9"/><path d="M8.5 4.5L12 8l-3.5 3.5"/></svg>',
		decision: '<svg viewBox="0 0 16 16"><path d="M8 2.3L13.7 8 8 13.7 2.3 8z"/></svg>',
		loop: '<svg viewBox="0 0 16 16"><path d="M12.6 6.2A4.8 4.8 0 1 0 12.8 9.5"/><path d="M12.9 3.4v3h-3"/></svg>',
		exit: '<svg viewBox="0 0 16 16"><path d="M12.5 3.5v4.2A1.3 1.3 0 0 1 11.2 9H4"/><path d="M6.5 6.4L3.9 9l2.6 2.6"/></svg>',
		outline: '<svg viewBox="0 0 16 16"><rect x="1.5" y="2" width="13" height="12" rx="2"/><path d="M4.5 5.5h7M6.5 8h5M6.5 10.5h3.5"/></svg>',
	};

	/** VS Code SymbolKind name -> [badge glyph, css kind] */
	const KINDS = {
		File: ['{}', 'module'], Module: ['{}', 'module'], Namespace: ['{}', 'namespace'], Package: ['{}', 'module'],
		Class: ['C', 'class'], Method: ['ƒ', 'method'], Property: ['p', 'property'], Field: ['p', 'field'],
		Constructor: ['ƒ', 'constructor'], Enum: ['E', 'enum'], Interface: ['I', 'interface'], Function: ['ƒ', 'function'],
		Variable: ['x', 'variable'], Constant: ['k', 'constant'], String: ['"', 'string'], Number: ['#', 'number'],
		Boolean: ['?', 'boolean'], Array: ['[]', 'array'], Object: ['{}', 'object'], Key: ['k', 'key'], Null: ['∅', 'variable'],
		EnumMember: ['e', 'enumMember'], Struct: ['S', 'struct'], Event: ['ϟ', 'event'], Operator: ['±', 'operator'],
		TypeParameter: ['T', 'typeParameter'],
	};

	// ── tiny DOM helpers ────────────────────────────────

	/** @param {string} tag @param {Record<string, any> | null} [attrs] @param {...any} kids */
	function h(tag, attrs, ...kids) {
		const el = document.createElement(tag);
		for (const [k, v] of Object.entries(attrs || {})) {
			if (v === null || v === undefined || v === false) { continue; }
			if (k === 'class') { el.className = v; }
			else if (k === 'svg') { el.innerHTML = v; } // only ever our own static ICONS
			else if (k.startsWith('on')) { el.addEventListener(k.slice(2), v); }
			else { el.setAttribute(k, v === true ? '' : String(v)); }
		}
		for (const c of kids.flat(2)) {
			if (c !== null && c !== undefined && c !== false) { el.append(c instanceof Node ? c : String(c)); }
		}
		return el;
	}
	/** @param {keyof typeof ICONS} name */
	const icon = name => h('span', { class: 'ico', svg: ICONS[name], 'aria-hidden': 'true' });
	/** @param {keyof typeof ICONS} name @param {string} label @param {() => void} onclick */
	const iconButton = (name, label, onclick) => /** @type {HTMLButtonElement} */ (
		h('button', { class: 'icon-btn', title: label, 'aria-label': label, svg: ICONS[name], onclick }));
	/** @param {string} type @param {Record<string, any>} [data] */
	const post = (type, data) => vscode.postMessage({ type, ...data });

	const lineSpan = (s, e) => (s === e ? `${s + 1}` : `${s + 1}–${e + 1}`);
	const has = (text, q) => String(text || '').toLowerCase().includes(q);

	/** Splits text into plain strings and <mark>s for the active filter. Never uses innerHTML. */
	function hl(text, q) {
		text = String(text ?? '');
		if (!q) { return text; }
		const out = [], lower = text.toLowerCase();
		let i = 0, j;
		while ((j = lower.indexOf(q, i)) !== -1) {
			if (j > i) { out.push(text.slice(i, j)); }
			out.push(h('mark', null, text.slice(j, j + q.length)));
			i = j + q.length;
		}
		out.push(text.slice(i));
		return out;
	}

	// ── static shell ────────────────────────────────────

	const fileName = h('div', { class: 'file-name' });
	const fileDir = h('div', { class: 'file-dir' });
	const btnRefresh = iconButton('refresh', 'Refresh', () => post('refresh'));
	const btnRegen = iconButton('sparkle', 'Explain again (replaces the saved explanations)', () => post('regenerate'));
	const btnExplain = /** @type {HTMLButtonElement} */ (h('button', { class: 'text-btn primary', onclick: () => post(state.units.some(r => r.busy) ? 'stop' : 'explain') }));
	const btnFold = /** @type {HTMLButtonElement} */ (h('button', { class: 'text-btn', onclick: toggleAll }, 'Open all'));
	const btnCopy = iconButton('copy', 'Copy outline as Markdown', copyMarkdown);
	const search = /** @type {HTMLInputElement} */ (h('input', {
		class: 'search-input', type: 'text', placeholder: 'Find a box', spellcheck: 'false', 'aria-label': 'Find a box',
	}));
	const searchCount = h('span', { class: 'search-count' });
	const searchClear = iconButton('close', 'Clear filter', () => { setFilter(''); search.focus(); });
	const agentChip = h('button', { class: 'chip', title: 'Choose agent and model', onclick: () => post('openSettings') });
	const status = h('span', { class: 'status', role: 'status' });
	const progressBar = h('div', { class: 'progress-bar' });
	const progress = h('div', { class: 'progress' }, progressBar);
	const btnGraph = iconButton('graph', 'Graph view', () => chooseMode('graph'));
	const btnList = iconButton('list', 'List view', () => chooseMode('list'));
	const actions = h('div', { class: 'actions' }, btnExplain, btnFold, btnRefresh, btnRegen, btnCopy,
		h('div', { class: 'switch', role: 'group', 'aria-label': 'View' }, btnGraph, btnList));
	const searchBox = h('div', { class: 'search' }, icon('search'), search, searchCount, searchClear);
	const header = h('header', { class: 'top' },
		h('div', { class: 'file' }, fileName, fileDir),
		h('div', { class: 'meta' }, agentChip, status),
		searchBox,
		actions,
		progress);
	const banner = h('div', { class: 'banner', role: 'alert', hidden: true });
	const list = h('main', { class: 'list', role: 'tree', 'aria-label': 'Code outline' });
	const kbd = t => h('kbd', null, t);
	const hint = h('footer', { class: 'hint' },
		h('span', null, kbd('↑'), kbd('↓'), ' move'),
		h('span', null, kbd('←'), kbd('→'), ' fold'),
		h('span', null, kbd('⏎'), ' edit'),
		h('span', null, kbd('Space'), ' peek'),
		h('span', null, kbd('/'), ' filter'));
	const graphHost = h('div', { class: 'graph' });
	const toast = h('div', { class: 'toast', role: 'status' });
	/** @type {HTMLElement} */ (document.getElementById('app')).append(header, banner, list, hint, graphHost, toast);
	const graph = createCinGraph({
		host: graphHost, h, icons: ICONS, post, open: graphOpen, onOpenChange: () => { persist(); renderHeader(); },
		explain: ids => post('explain', { ids }),
		kindClass: kind => `k-${KINDS[kind]?.[1] ?? 'default'}`,
	});
	searchClear.hidden = true;

	new ResizeObserver(() => {
		document.documentElement.style.setProperty('--header-h', `${header.offsetHeight}px`);
	}).observe(header);
	addEventListener('scroll', () => header.classList.toggle('scrolled', scrollY > 2), { passive: true });

	// ── expand state ────────────────────────────────────

	/** Cards show their blocks by default; deeper blocks start folded. Filtering opens everything. */
	function isOpen(key, depth) {
		if (filter.trim()) { return true; }
		return key in open ? open[key] : depth === 0;
	}

	function persist() {
		for (const map of [open, graphOpen]) {
			const keys = Object.keys(map);
			for (const k of keys.slice(0, Math.max(0, keys.length - 500))) { delete map[k]; }
		}
		vscode.setState({ open, graphOpen });
	}

	function cardKeys(rows) {
		const seen = {};
		return rows.map(r => {
			const n = (seen[r.chunk.label] = (seen[r.chunk.label] || 0) + 1);
			return `${uri}::${r.chunk.label}#${n}`;
		});
	}

	/** Every foldable key in the current outline, whether or not it is on screen. */
	function foldables() {
		const out = [];
		const walk = (nodes, parent, depth) => nodes.forEach((n, i) => {
			const key = `${parent}/${i}`;
			if (n.children.length) { out.push([key, depth]); walk(n.children, key, depth + 1); }
		});
		const keys = cardKeys(state.rows);
		state.rows.forEach((r, i) => {
			if (r.children.length) { out.push([keys[i], 0]); walk(r.children, keys[i], 1); }
		});
		return out;
	}

	function toggle(key) {
		const el = list.querySelector(`[data-key="${CSS.escape(key)}"]`);
		open[key] = el?.getAttribute('aria-expanded') !== 'true';
		persist();
		renderList();
		renderHeader();
	}

	const anyBlockOpen = () => foldables().some(([k, d]) => isOpen(k, d));

	function toggleAll() {
		if (mode === 'graph') {
			graph.setAll(!graph.anyOpen());
			persist();
			renderHeader();
			return;
		}
		const all = foldables();
		const anyOpen = anyBlockOpen();
		for (const [k] of all) { open[k] = !anyOpen; }
		persist();
		render();
	}

	/** Switches between graph and list. The extension remembers the choice. */
	function chooseMode(next) {
		if (next === mode) { return; }
		post('setView', { view: next });
		applyMode(next);
		render();
		if (mode === 'graph') { graph.cursor(cursor, true); }
	}

	function applyMode(next) {
		mode = next;
		document.body.classList.toggle('graph-mode', mode === 'graph');
		btnGraph.setAttribute('aria-pressed', String(mode === 'graph'));
		btnList.setAttribute('aria-pressed', String(mode === 'list'));
	}

	/** The list shows the same flowcharts as nested blocks, with branch names in front. */
	function toBlocks(flow) {
		return (flow || []).map(n => ({
			title: n.title, start: n.start, end: n.end,
			children: n.branches ? n.branches.flatMap(b => {
				const inner = toBlocks(b.flow);
				return inner.length === 1 ? [{ ...inner[0], title: `${b.label} → ${inner[0].title}` }]
					: [{ title: b.label, start: b.flow[0].start, end: b.flow[b.flow.length - 1].end, children: inner }];
			}) : toBlocks(n.flow),
		}));
	}

	// ── rendering ───────────────────────────────────────

	function render() {
		if (!state) { return; }
		if (mode === 'graph') { renderGraph(); } else { renderList(); }
		renderHeader();
		renderBanner();
	}

	function renderGraph() {
		const empty = !state.units.length;
		if (!state.file) {
			graph.message(emptyState('Open a file to see it explained', 'The graph follows your active editor. Click any box to have it explained.'));
		} else if (empty && state.phase === 'done') {
			graph.message(emptyState('Nothing to explain', 'This file has no code to explain yet.'));
		} else if (empty && state.phase === 'indexing') {
			graph.message(emptyState('Reading structure…', 'Finding the functions in this file and who calls whom.'));
		} else {
			graph.message(null);
		}
		graph.update({ ...state, rows: state.units });
		graph.cursor(cursor, false);
		if (filter) { countHits(graph.find(filter.trim().toLowerCase())); }
	}

	function countHits(n) { searchCount.textContent = filter.trim() ? (n === 1 ? '1 match' : `${n} matches`) : ''; }

	function renderHeader() {
		const f = state.file, a = state.agent, rows = state.units;
		fileName.textContent = f ? f.name : 'Outline';
		fileDir.textContent = f?.dir || '';
		fileDir.hidden = !f?.dir;
		fileName.title = f ? (f.dir ? `${f.dir}/${f.name}` : f.name) : '';

		searchBox.hidden = actions.hidden = !f;
		agentChip.hidden = !a;
		if (a) {
			agentChip.replaceChildren(
				h('span', { class: `dot agent-${a.id}` }), a.id,
				h('span', { class: 'muted' }, `· ${a.model || 'default'}`));
		}

		const total = rows.length;
		const done = rows.filter(r => r.summary !== undefined).length;
		const failed = rows.filter(r => r.error).length;
		const busy = rows.filter(r => r.busy).length;
		const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

		let cls = '', parts = [];
		if (!f) { parts = []; }
		else if (state.phase === 'indexing') { parts = [h('span', { class: 'spinner' }), 'Reading structure…']; }
		else if (busy) { parts = [h('span', { class: 'spinner' }), `Explaining · ${busy} left`]; }
		else if (state.phase === 'error' || failed) { cls = 'bad'; parts = [icon('warning'), failed ? `${failed} of ${plural(total, 'block')} failed` : 'Outline failed']; }
		else if (state.phase === 'done') {
			const boxes = rows.filter(r => !r.unit.container), told = boxes.filter(r => r.summary !== undefined).length;
			cls = 'ok';
			parts = [told ? icon('check') : '', `${plural(boxes.length, 'block')} · ${told === boxes.length ? 'all explained' : told ? `${told} explained` : 'none explained yet'}`];
		}
		status.className = `status ${cls}`;
		status.replaceChildren(...parts);

		progress.classList.toggle('active', state.phase === 'indexing' || busy > 0);
		progress.classList.toggle('indeterminate', state.phase === 'indexing');
		progressBar.style.width = busy ? `${Math.max(4, done / (done + busy) * 100)}%` : '0%';

		const waiting = total - done - busy;
		btnExplain.hidden = !busy && !waiting;
		btnExplain.textContent = busy ? 'Stop' : 'Explain all';
		btnExplain.title = busy ? 'Drop the boxes still waiting' : `Sends the code of ${plural(waiting, 'box').replace('boxs', 'boxes')} to ${a?.id ?? 'the agent'}`;

		const inGraph = mode === 'graph';
		btnFold.textContent = (inGraph ? graph.anyOpen() : anyBlockOpen()) ? 'Close all' : 'Open all';
		btnFold.disabled = inGraph ? !graph.canOpen() : !foldables().length;
		btnRefresh.disabled = !f;
		btnRegen.disabled = !done || busy > 0;
		btnCopy.disabled = !rows.some(r => r.summary);
		hint.hidden = !rows.length;
	}

	function renderBanner() {
		const failed = state.units.filter(r => r.error);
		const msg = state.error || failed[0]?.error;
		banner.hidden = !msg;
		if (!msg) { return; }
		const title = state.error ? 'Couldn’t build the outline'
			: failed.length === state.units.length ? 'Couldn’t explain this file'
				: `Couldn’t explain ${failed.length} of ${state.units.length} blocks`;
		banner.replaceChildren(icon('warning'), h('div', { class: 'banner-body' },
			h('div', { class: 'banner-title' }, title),
			h('div', { class: 'banner-msg', title: msg }, msg),
			h('div', { class: 'banner-actions' },
				h('button', { class: 'btn primary', onclick: () => (state.error ? post('refresh') : post('explain', { ids: failed.map(r => r.unit.id) })) }, 'Retry'),
				h('button', { class: 'btn', onclick: () => post('openSettings') }, 'Agent settings'))));
	}

	function emptyState(title, text) {
		return h('div', { class: 'empty' },
			h('div', { class: 'empty-icon', svg: ICONS.outline }),
			h('div', { class: 'empty-title' }, title),
			h('div', { class: 'empty-text' }, text));
	}

	function ghostCard(i) {
		return h('article', { class: 'card ghost', 'aria-hidden': 'true' },
			h('div', { class: 'card-main' },
				h('div', { class: 'card-head' }, h('span', { class: 'sk badge-sk' }), h('span', { class: 'sk label-sk' })),
				h('div', { class: 'skeleton' }, h('span', { class: 'sk' }), i % 2 ? null : h('span', { class: 'sk short' }))));
	}

	function renderList() {
		const focused = /** @type {HTMLElement | null} */ (document.activeElement)?.closest?.('[data-key]');
		const focusKey = focused instanceof HTMLElement ? focused.dataset.key : null;
		const q = filter.trim().toLowerCase();
		matches = 0;

		if (!state.file) {
			list.replaceChildren(emptyState('Open a file to see it explained',
				'The outline follows your active editor. Click any block to jump straight to its code.'));
		} else if (!state.rows.length && state.phase === 'indexing') {
			list.replaceChildren(ghostCard(0), ghostCard(1), ghostCard(2));
		} else if (!state.rows.length && state.phase === 'done') {
			list.replaceChildren(emptyState('Nothing to outline', 'This file has no code to summarize yet.'));
		} else if (!state.rows.length) {
			list.replaceChildren();
		} else {
			const keys = cardKeys(state.rows);
			const cards = state.rows.map((row, i) => card(row, keys[i], i, q)).filter(Boolean);
			list.replaceChildren(...(cards.length ? cards : [emptyState('No matches', `Nothing in this file matches “${filter.trim()}”.`)]));
			if (cards.length) { animateAll = false; }
		}

		countHits(matches);
		if (focusKey) {
			const el = list.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
			if (el instanceof HTMLElement) { el.focus({ preventScroll: true }); }
		}
		applyActive(false);
	}

	const nodeMatches = (n, q) => has(n.title, q) || n.children.some(k => nodeMatches(k, q));

	function card(row, key, index, q) {
		const c = row.chunk;
		const phase = row.error ? 'error' : row.summary !== undefined ? 'done' : row.busy ? 'pending' : 'idle';
		const [glyph, kind] = KINDS[c.kind] || ['•', 'default'];
		const selfMatch = !!q && (has(c.label, q) || has(row.summary, q) || has(row.how, q));
		if (q && !selfMatch && !row.children.some(n => nodeMatches(n, q))) { return null; }
		if (selfMatch) { matches++; }

		const hasKids = row.children.length > 0;
		const opened = hasKids && isOpen(key, 0);
		const lines = c.end - c.start + 1;

		let body;
		if (phase === 'pending') {
			revealed.delete(key);
			body = h('div', { class: 'skeleton', 'aria-label': 'Explaining' }, h('span', { class: 'sk' }), h('span', { class: 'sk short' }));
		} else if (phase === 'error') {
			body = h('div', { class: 'card-error' }, icon('warning'), 'Couldn’t explain this block');
		} else if (phase === 'idle') {
			revealed.delete(key);
			body = h('div', { class: 'not-yet' }, h('code', { class: 'signature' }, c.signature),
				h('button', { class: 'text-btn', onclick: e => { e.stopPropagation(); post('explain', { ids: [c.id] }); } }, 'Explain'));
		} else {
			body = h('div', null, h('p', { class: 'summary' }, hl(row.summary, q)), row.how ? h('p', { class: 'how' }, hl(row.how, q)) : null);
		}

		const main = h('div', {
			class: 'card-main', tabindex: 0, role: 'treeitem', 'aria-level': 1,
			'aria-expanded': hasKids ? String(opened) : null,
			'data-key': key, 'data-nav': true, 'data-start': c.start, 'data-end': c.end,
			title: `${c.label} · ${lines} line${lines === 1 ? '' : 's'}`,
		},
			h('div', { class: 'card-head' },
				hasKids ? h('span', { class: `twisty${opened ? ' open' : ''}`, 'data-toggle': key, svg: ICONS.chevron, title: opened ? 'Hide blocks' : 'Show blocks' }) : null,
				h('span', { class: `badge k-${kind}`, title: c.kind || 'Code' }, glyph),
				h('span', { class: 'label' }, hl(c.label, q)),
				hasKids && !opened ? h('span', { class: 'count', title: `${row.children.length} blocks inside` }, row.children.length) : null,
				h('span', { class: 'range' }, `L${lineSpan(c.start, c.end)}`)),
			body);

		const el = h('article', { class: `card ${phase}`, 'data-start': c.start, 'data-end': c.end }, main);
		if (opened) { el.append(tree(row.children, key, 1, q, !q || selfMatch)); }

		if (phase === 'done' && !revealed.has(key)) {
			revealed.add(key);
			if (!reducedMotion) {
				el.classList.add('reveal');
				if (animateAll) { el.style.animationDelay = `${Math.min(index * 35, 350)}ms`; }
			}
		}
		return el;
	}

	function tree(nodes, parentKey, depth, q, showAll) {
		const wrap = h('div', { class: 'tree', role: 'group' });
		nodes.forEach((n, i) => {
			const key = `${parentKey}/${i}`;
			const selfMatch = !!q && has(n.title, q);
			if (!showAll && !selfMatch && !n.children.some(k => nodeMatches(k, q))) { return; }
			if (selfMatch) { matches++; }
			const hasKids = n.children.length > 0;
			const opened = hasKids && isOpen(key, depth);
			const row = h('div', {
				class: 'node-row', tabindex: 0, role: 'treeitem', 'aria-level': depth + 1,
				'aria-expanded': hasKids ? String(opened) : null,
				'data-key': key, 'data-nav': true, 'data-start': n.start, 'data-end': n.end,
			},
				hasKids ? h('span', { class: `twisty${opened ? ' open' : ''}`, 'data-toggle': key, svg: ICONS.chevron }) : h('span', { class: 'bullet' }),
				h('span', { class: 'node-title' }, hl(n.title, q)),
				h('span', { class: 'range' }, lineSpan(n.start, n.end)));
			const node = h('div', { class: 'node' }, row);
			if (opened) { node.append(tree(n.children, key, depth + 1, q, showAll || selfMatch)); }
			wrap.append(node);
		});
		return wrap;
	}

	/** Marks the innermost block containing the editor cursor, and the path down to it. */
	function applyActive(scroll) {
		list.querySelectorAll('.is-active, .on-path').forEach(el => el.classList.remove('is-active', 'on-path'));
		if (cursor === null) { return; }
		/** @type {HTMLElement | null} */ let best = null;
		let bestSpan = Infinity;
		list.querySelectorAll('[data-nav]').forEach(el => {
			if (!(el instanceof HTMLElement)) { return; }
			const s = +(el.dataset.start ?? -1), e = +(el.dataset.end ?? -1);
			if (cursor !== null && cursor >= s && cursor <= e && e - s <= bestSpan) { best = el; bestSpan = e - s; }
		});
		if (!best) { return; }
		const target = /** @type {HTMLElement} */ (best);
		target.classList.add('is-active');
		target.closest('.card')?.classList.add('on-path');
		for (let n = target.closest('.node'); n; n = n.parentElement?.closest('.node') ?? null) { n.classList.add('on-path'); }
		if (scroll) { target.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' }); }
	}

	// ── actions ─────────────────────────────────────────

	function setFilter(value, syncInput = true) {
		filter = value;
		if (syncInput) { search.value = value; }
		searchClear.hidden = !value;
		if (!state) { return; }
		if (mode === 'graph') { countHits(graph.find(filter.trim().toLowerCase())); return; }
		renderList();
		renderHeader();
	}

	function jump(el, preserveFocus = false) {
		post('jump', { start: +el.dataset.start, end: +el.dataset.end, preserveFocus });
	}

	function setHover(el) {
		const key = el ? el.dataset.key : null;
		if (key === hoverKey) { return; }
		hoverKey = key;
		post('hover', el ? { start: +el.dataset.start, end: +el.dataset.end } : {});
	}

	function copyMarkdown() {
		if (!state?.file) { return; }
		const out = [`# ${state.file.name}`, ''];
		const walk = (nodes, depth) => nodes.forEach(n => {
			out.push(`${'  '.repeat(depth)}- ${n.title} (L${lineSpan(n.start, n.end)})`);
			walk(n.children, depth + 1);
		});
		const about = state.units.find(r => r.unit.id === '@');
		if (about?.summary) { out.push(`${about.summary}. ${about.how}`, ''); }
		for (const r of state.rows) {
			if (r.summary === undefined) { continue; }
			out.push(`- **${r.chunk.label}** (L${lineSpan(r.chunk.start, r.chunk.end)}): ${r.summary}. ${r.how}`);
			walk(r.children, 1);
		}
		post('copy', { text: out.join('\n') + '\n' });
		showToast('Copied outline as Markdown');
	}

	let toastTimer = 0;
	function showToast(text) {
		toast.textContent = text;
		toast.classList.add('show');
		window.clearTimeout(toastTimer);
		toastTimer = window.setTimeout(() => toast.classList.remove('show'), 1600);
	}

	const navItems = () => /** @type {HTMLElement[]} */ ([...list.querySelectorAll('[data-nav]')]);
	const focusItem = el => { if (el) { el.focus(); el.scrollIntoView({ block: 'nearest' }); } };

	function parentItem(el) {
		if (el.classList.contains('card-main')) { return null; }
		const parentNode = el.closest('.node')?.parentElement?.closest('.node');
		return parentNode ? parentNode.querySelector(':scope > .node-row') : el.closest('.card')?.querySelector('.card-main');
	}

	// ── events ──────────────────────────────────────────

	list.addEventListener('click', e => {
		const t = /** @type {HTMLElement} */ (e.target);
		const toggler = t.closest('[data-toggle]');
		if (toggler instanceof HTMLElement) { toggle(toggler.dataset.toggle); return; }
		const item = t.closest('[data-nav]');
		// Single click shows the code but keeps focus here so the keyboard keeps working
		if (item) { jump(item, true); }
	});

	list.addEventListener('dblclick', e => {
		const t = /** @type {HTMLElement} */ (e.target);
		if (t.closest('[data-toggle]')) { return; }
		const item = t.closest('[data-nav]');
		if (item) { jump(item); }
	});

	list.addEventListener('mouseover', e => setHover(/** @type {HTMLElement} */ (e.target).closest('[data-nav]')));
	list.addEventListener('mouseleave', () => setHover(null));
	list.addEventListener('focusin', e => setHover(/** @type {HTMLElement} */ (e.target).closest('[data-nav]')));
	list.addEventListener('focusout', e => { if (!list.contains(/** @type {Node | null} */ (e.relatedTarget))) { setHover(null); } });

	list.addEventListener('keydown', e => {
		const el = /** @type {HTMLElement} */ (e.target).closest('[data-nav]');
		if (!(el instanceof HTMLElement)) { return; }
		const items = navItems();
		const i = items.indexOf(el);
		const expanded = el.getAttribute('aria-expanded');
		switch (e.key) {
			case 'ArrowDown': focusItem(items[i + 1]); break;
			case 'ArrowUp': if (i === 0) { search.focus(); } else { focusItem(items[i - 1]); } break;
			case 'Home': focusItem(items[0]); break;
			case 'End': focusItem(items[items.length - 1]); break;
			case 'ArrowRight':
				if (expanded === 'false') { toggle(/** @type {string} */ (el.dataset.key)); }
				else if (expanded === 'true') { focusItem(items[i + 1]); }
				break;
			case 'ArrowLeft':
				if (expanded === 'true') { toggle(/** @type {string} */ (el.dataset.key)); }
				else { focusItem(parentItem(el)); }
				break;
			case 'Enter': jump(el); break;
			case ' ': jump(el, true); break;
			default: return;
		}
		e.preventDefault();
	});

	document.addEventListener('keydown', e => {
		if (e.target === search) { return; }
		if (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f')) {
			e.preventDefault();
			search.focus();
			search.select();
			return;
		}
		if (mode === 'graph') { return; }
		// Nothing in the outline focused yet (e.g. the view was just clicked): arrows enter the tree
		const inTree = e.target instanceof Element && e.target.closest('[data-nav]');
		if (!inTree && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
			const items = navItems();
			if (!items.length) { return; }
			e.preventDefault();
			const active = list.querySelector('[data-nav].is-active');
			focusItem(e.key === 'End' ? items[items.length - 1]
				: e.key === 'Home' ? items[0]
				: active instanceof HTMLElement ? active : items[0]);
		}
	});

	search.addEventListener('input', () => setFilter(search.value, false));
	search.addEventListener('keydown', e => {
		if (e.key === 'Escape') { setFilter(''); search.blur(); if (mode === 'graph') { graph.focus(); } }
		else if (mode === 'graph') { if (e.key === 'Enter') { graph.nextHit(); } }
		else if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); focusItem(navItems()[0]); }
	});

	/** @param {unknown} px base size from the cin.fontSize setting; 0 follows the editor font size */
	function applyFontSize(px) {
		const size = typeof px === 'number' && px > 0 ? `${Math.min(32, Math.max(8, px))}px` : 'var(--vscode-editor-font-size, 14px)';
		document.documentElement.style.setProperty('--cin-font-size', size);
	}

	addEventListener('message', ({ data }) => {
		if (data?.type === 'state') {
			applyFontSize(data.fontSize);
			applyMode(data.view === 'list' ? 'list' : 'graph');
			const next = data.state;
			const nextUri = next.file?.uri ?? null;
			if (nextUri !== uri) {
				uri = nextUri;
				revealed.clear();
				animateAll = true;
				filter = search.value = '';
				searchClear.hidden = true;
				scrollTo(0, 0);
			}
			state = {
				...next,
				units: next.rows,
				rows: next.rows.filter(r => r.unit.id !== '@').map(r => ({ chunk: r.unit, summary: r.summary, how: r.how, children: toBlocks(r.flow), error: r.error, busy: r.busy })),
			};
			if (next.cursor !== undefined) { cursor = next.cursor; }
			render();
		} else if (data?.type === 'cursor') {
			cursor = data.line;
			// Moving through the graph itself also moves the cursor; only follow it from the editor
			if (mode === 'graph') { graph.cursor(cursor, !document.hasFocus()); } else { applyActive(true); }
		}
	});

	post('ready');
})();
