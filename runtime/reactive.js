// ###################
// arcmoon/reactive: signals for runtime code, built on alien-signals
// ###################

import { effect as baseEffect, effectScope, setActiveSub, signal } from "alien-signals";

export { signal, computed } from "alien-signals";

// ###################
// Only a returned function is kept as cleanup
// ###################
export const effect = (fn) =>
	baseEffect(() => {
		const result = fn();
		return typeof result === "function" ? result : undefined;
	});

// ###################
// mediaQuery("(max-width: 400px)") -> a signal that only reads: true or false, and it changes
// when the window does. false where there is no window (at build time)
// ###################
export function mediaQuery(query) {
	if (typeof query !== "string" || !query.trim()) throw new TypeError(`mediaQuery expected a media query like "(max-width: 400px)", got ${typeof query === "string" ? "an empty text" : typeof query}`);
	const state = signal(false);
	if (typeof matchMedia === "function") {
		const list = matchMedia(query);
		state(list.matches);
		list.addEventListener("change", (e) => state(e.matches));
	}
	return (...args) => {
		if (args.length) throw new TypeError("mediaQuery is read only: write narrow(), not narrow(value)");
		return state();
	};
}

// ###################
// resource(url, options?) -> { data(), loading(), error(), reload() }
// Data from the server, which may not be here yet. url is text, or a function that gives the
// text (a signal it reads makes it fetch again); a false value (null, "") means don't fetch.
// GET and JSON only. Only the newest request counts: an older one is cancelled and its answer
// is ignored. A bad status is an error. Not run at build time
// ###################
export function resource(source, options = {}) {
	if (typeof source !== "string" && typeof source !== "function") {
		throw new TypeError(`resource expected a URL text or a function that gives one, got ${typeof source}`);
	}
	if (options === null || typeof options !== "object") throw new TypeError(`resource expected options like { headers: {...} }, got ${typeof options}`);
	if (options.method !== undefined && String(options.method).toUpperCase() !== "GET") {
		throw new TypeError(`resource only reads (GET), not ${options.method}; saving data is a click handler`);
	}
	const data = signal(null);
	const loading = signal(false);
	const error = signal(null);
	const again = signal(0);
	let controller = null;
	let turn = 0;
	let lastUrl;

	effect(() => {
		again();
		const url = typeof source === "function" ? source() : source;
		controller?.abort();
		controller = null;
		const mine = ++turn;
		if (!url) {
			lastUrl = url;
			data(null);
			loading(false);
			error(null);
			return;
		}
		// a new address: the old answer is for something else. reload(): keep it until the new one comes
		if (url !== lastUrl) data(null);
		lastUrl = url;
		loading(true);
		error(null);
		const mineController = (controller = new AbortController());
		fetch(url, { ...options, method: "GET", signal: mineController.signal })
			.then(async (res) => {
				if (!res.ok) throw new Error(res.statusText ? `${res.status} ${res.statusText}` : String(res.status));
				const text = res.status === 204 ? "" : await res.text();
				if (!text) return null;
				try {
					return JSON.parse(text);
				} catch (err) {
					throw new Error(`the answer is not JSON (${err.message})`);
				}
			})
			.then(
				(value) => {
					if (mine !== turn) return;
					data(value);
					loading(false);
				},
				(err) => {
					if (mine !== turn || err?.name === "AbortError") return;
					error(err instanceof Error ? err : new Error(String(err)));
					loading(false);
				}
			);
	});

	return Object.freeze({
		data: () => data(),
		loading: () => loading(),
		error: () => error(),
		reload: () => again(again() + 1)
	});
}

// ###################
// Live [for-each] (used by ArcMoon's generated code, not part of arcmoon/reactive's API).
// One row per item, in list order, before the <template>. With a key, a row stays with its
// item: rows are added, removed and moved, never redrawn. Rows written at build time
// (<!--arcm-row:key-->) are adopted. Each row's values run in its own effect scope,
// stopped when the row goes away
// ###################
const COMMENT = 8;
const ELEMENT = 1;

// a row value's place inside the row's own nodes: the <!--arcm:id--> before live text, or an element
const findIn = (nodes, target) => {
	for (const n of nodes) {
		if (target.text) {
			if (n.nodeType === COMMENT && n.data === `arcm:${target.id}`) return n;
			if (n.nodeType !== ELEMENT) continue;
			const walker = document.createTreeWalker(n, NodeFilter.SHOW_COMMENT);
			for (let c = walker.nextNode(); c; c = walker.nextNode()) if (c.data === `arcm:${target.id}`) return c;
		} else if (n.nodeType === ELEMENT) {
			const selector = `[data-arcm-in="${target.id}"]`;
			if (n.matches(selector)) return n;
			const found = n.querySelector(selector);
			if (found) return found;
		}
	}
	return null;
};

// live text: a fresh text node between <!--arcm:id--> and <!--/arcm-->
const textAfter = (mark) => {
	while (mark.nextSibling && !(mark.nextSibling.nodeType === COMMENT && mark.nextSibling.data === "/arcm")) mark.nextSibling.remove();
	const node = document.createTextNode("");
	mark.after(node);
	return node;
};

const rowKey = (k) => encodeURIComponent(JSON.stringify(k));

// rows written at build time: after <!--arcm-each:id-->, each starts at <!--arcm-row:key-->.
// A key written twice (a list with duplicate keys) leaves the earlier row in extra, to remove.
// A loop that is the very first thing on a page loses its first comments: browsers move comments
// before the first element out of <body>. Then the nodes before the first row comment are a
// row whose key is gone: extra too (drawn again)
const writtenRows = (template, id) => {
	const before = [];
	let n = template.previousSibling;
	for (; n && !(n.nodeType === COMMENT && n.data === `arcm-each:${id}`); n = n.previousSibling) before.unshift(n);
	const rows = new Map();
	const extra = [];
	let current = n ? null : [];
	if (current) extra.push(current);
	for (const n of before) {
		if (n.nodeType === COMMENT && n.data.startsWith("arcm-row:")) {
			const k = n.data.slice(9);
			if (rows.has(k)) extra.push(rows.get(k));
			rows.set(k, (current = [n]));
		} else if (current) current.push(n);
	}
	return { rows, extra };
};

export const each = ({ template, id, key, inner }, list, rowFn) => {
	const parent = template.parentNode;
	const { rows: written, extra } = writtenRows(template, id);
	let rows = new Map();

	const makeRow = (item, index, k) => {
		const nodes = written.get(rowKey(k)) ?? [...template.content.cloneNode(true).childNodes];
		written.delete(rowKey(k));
		// the item is boxed, so the row's values update whenever the list does (even when
		// an item was changed in place)
		const row = { key: k, nodes, item: signal({ v: item }), index: signal(index) };
		const api = { item: () => row.item().v, index: () => row.index() };
		row.stop = effectScope(() =>
			rowFn(api, (j, bind) => {
				const place = findIn(nodes, inner[j]);
				if (place) bind(inner[j].text ? textAfter(place) : place);
			})
		);
		return row;
	};

	const update = (items) => {
		const next = [];
		const keys = new Set();
		items.forEach((item, index) => {
			let k = key === null ? index : item?.[key];
			if (keys.has(k)) {
				console.error(`ArcMoon: live [for-each] has the key ${JSON.stringify(k)} twice; each item's ${key} must be different`);
				k = { duplicate: index };
			}
			keys.add(k);
			const row = rows.get(k);
			if (row) {
				row.item({ v: item });
				row.index(index);
				next.push(row);
			} else next.push(makeRow(item, index, k));
		});
		const kept = new Set(next);
		for (const row of rows.values()) {
			if (kept.has(row)) continue;
			row.stop();
			row.nodes.forEach((n) => n.remove());
		}
		// build-time rows the browser's list doesn't have
		for (const nodes of [...written.values(), ...extra.splice(0)]) nodes.forEach((n) => n.remove());
		written.clear();
		// place the rows in order before the <template>, moving only those out of place
		let before = template;
		for (let j = next.length - 1; j >= 0; j--) {
			const { nodes } = next[j];
			if (!nodes.length) continue;
			if (nodes[nodes.length - 1].nextSibling !== before || nodes[0].parentNode !== parent) {
				for (const n of nodes) parent.insertBefore(n, before);
			}
			before = nodes[0];
		}
		rows = new Map(next.map((row) => [row.key, row]));
	};

	// the list is read inside the effect (so it re-runs when the list changes); the rows are
	// made outside it, so their effects belong to their own scopes, not to this effect
	baseEffect(() => {
		const items = Array.from(list() ?? []);
		const prev = setActiveSub(undefined);
		try {
			update(items);
		} finally {
			setActiveSub(prev);
		}
	});
};
