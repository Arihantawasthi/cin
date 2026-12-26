// @ts-check
// Client side of the outline webview. The extension posts the whole view state;
// this script owns everything purely visual: expand state, filter, focus, animation.
(function () {
	// @ts-ignore: provided by the webview host
	const vscode = acquireVsCodeApi();
	const persisted = vscode.getState() || {};
	/** @type {Record<string, boolean>} user's expand/collapse overrides, by node key */
	const open = persisted.open || {};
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
	const btnRegen = iconButton('sparkle', 'Regenerate (ignore cache)', () => post('regenerate'));
	const btnFold = iconButton('collapse', 'Collapse all', toggleAll);
	const btnCopy = iconButton('copy', 'Copy outline as Markdown', copyMarkdown);
	const search = /** @type {HTMLInputElement} */ (h('input', {
		class: 'search-input', type: 'text', placeholder: 'Filter blocks…', spellcheck: 'false', 'aria-label': 'Filter blocks',
	}));
	const searchCount = h('span', { class: 'search-count' });
	const searchClear = iconButton('close', 'Clear filter', () => { setFilter(''); search.focus(); });
	const agentChip = h('button', { class: 'chip', title: 'Choose agent and model', onclick: () => post('openSettings') });
	const status = h('span', { class: 'status', role: 'status' });
	const progressBar = h('div', { class: 'progress-bar' });
	const progress = h('div', { class: 'progress' }, progressBar);
	const actions = h('div', { class: 'actions' }, btnRefresh, btnRegen, btnFold, btnCopy);
	const searchBox = h('div', { class: 'search' }, icon('search'), search, searchCount, searchClear);
	const header = h('header', { class: 'top' },
		h('div', { class: 'title-row' }, h('div', { class: 'file' }, fileName, fileDir), actions),
		searchBox,
		h('div', { class: 'meta' }, agentChip, status),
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
	const toast = h('div', { class: 'toast', role: 'status' });
	/** @type {HTMLElement} */ (document.getElementById('app')).append(header, banner, list, hint, toast);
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
		const keys = Object.keys(open);
		for (const k of keys.slice(0, Math.max(0, keys.length - 500))) { delete open[k]; }
		vscode.setState({ open });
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

	function toggleAll() {
		const all = foldables();
		const anyOpen = all.some(([k, d]) => isOpen(k, d));
		for (const [k] of all) { open[k] = !anyOpen; }
		persist();
		render();
	}

	// ── rendering ───────────────────────────────────────

	function render() {
		if (!state) { return; }
		renderList();
		renderHeader();
		renderBanner();
	}

	function renderHeader() {
		const f = state.file, a = state.agent, rows = state.rows;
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
		const done = rows.filter(r => r.summary !== undefined || r.error).length;
		const failed = rows.filter(r => r.error).length;
		const cached = rows.filter(r => r.cached).length;
		const running = state.phase === 'indexing' || state.phase === 'summarizing';
		const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

		let cls = '', parts = [];
		if (!f) { parts = []; }
		else if (state.phase === 'indexing') { parts = [h('span', { class: 'spinner' }), 'Reading structure…']; }
		else if (state.phase === 'summarizing') { parts = [h('span', { class: 'spinner' }), `Summarizing · ${done} of ${total}`]; }
		else if (state.phase === 'error' || failed) { cls = 'bad'; parts = [icon('warning'), failed ? `${failed} of ${plural(total, 'block')} failed` : 'Outline failed']; }
		else if (state.phase === 'done') {
			cls = 'ok';
			const note = state.fromCache ? 'from cache' : cached ? `${cached} cached` : 'fresh';
			parts = [icon('check'), `${plural(total, 'block')} · ${note}`];
		}
		status.className = `status ${cls}`;
		status.replaceChildren(...parts);

		progress.classList.toggle('active', running);
		progress.classList.toggle('indeterminate', state.phase === 'indexing' || !total);
		progressBar.style.width = total ? `${Math.max(4, (done / total) * 100)}%` : '0%';

		const anyOpen = foldables().some(([k, d]) => isOpen(k, d));
		btnFold.innerHTML = anyOpen ? ICONS.collapse : ICONS.expand;
		btnFold.title = anyOpen ? 'Collapse all' : 'Expand all';
		btnFold.setAttribute('aria-label', btnFold.title);
		btnFold.disabled = !foldables().length;
		btnRefresh.disabled = !f;
		btnRegen.disabled = !f || running;
		btnCopy.disabled = !rows.some(r => r.summary);
		hint.hidden = !rows.length;
	}

	function renderBanner() {
		const failed = state.rows.filter(r => r.error);
		const msg = state.error || failed[0]?.error;
		banner.hidden = !msg;
		if (!msg) { return; }
		const title = state.error ? 'Couldn’t build the outline'
			: failed.length === state.rows.length ? 'Couldn’t summarize this file'
				: `Couldn’t summarize ${failed.length} of ${state.rows.length} blocks`;
		banner.replaceChildren(icon('warning'), h('div', { class: 'banner-body' },
			h('div', { class: 'banner-title' }, title),
			h('div', { class: 'banner-msg', title: msg }, msg),
			h('div', { class: 'banner-actions' },
				h('button', { class: 'btn primary', onclick: () => post('refresh') }, 'Retry'),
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
		} else if (!state.rows.length && (state.phase === 'indexing' || state.phase === 'summarizing')) {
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

		searchCount.textContent = q ? (matches === 1 ? '1 match' : `${matches} matches`) : '';
		if (focusKey) {
			const el = list.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
			if (el instanceof HTMLElement) { el.focus({ preventScroll: true }); }
		}
		applyActive(false);
	}

	const nodeMatches = (n, q) => has(n.title, q) || n.children.some(k => nodeMatches(k, q));

	function card(row, key, index, q) {
		const c = row.chunk;
		const phase = row.error ? 'error' : row.summary !== undefined ? 'done' : 'pending';
		const [glyph, kind] = KINDS[c.kind] || ['•', 'default'];
		const selfMatch = !!q && (has(c.label, q) || has(row.summary, q));
		if (q && !selfMatch && !row.children.some(n => nodeMatches(n, q))) { return null; }
		if (selfMatch) { matches++; }

		const hasKids = row.children.length > 0;
		const opened = hasKids && isOpen(key, 0);
		const lines = c.end - c.start + 1;

		let body;
		if (phase === 'pending') {
			revealed.delete(key);
			body = h('div', { class: 'skeleton', 'aria-label': 'Summarizing' }, h('span', { class: 'sk' }), h('span', { class: 'sk short' }));
		} else if (phase === 'error') {
			body = h('div', { class: 'card-error' }, icon('warning'), 'Couldn’t summarize this block');
		} else {
			body = h('p', { class: 'summary' }, hl(row.summary, q));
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
		if (state) { renderList(); renderHeader(); }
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
		for (const r of state.rows) {
			if (r.summary === undefined) { continue; }
			out.push(`- **${r.chunk.label}** (L${lineSpan(r.chunk.start, r.chunk.end)}): ${r.summary}`);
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
		if (e.key === 'Escape') { setFilter(''); search.blur(); }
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
			state = next;
			if (next.cursor !== undefined) { cursor = next.cursor; }
			render();
		} else if (data?.type === 'cursor') {
			cursor = data.line;
			applyActive(true);
		}
	});

	post('ready');
})();
