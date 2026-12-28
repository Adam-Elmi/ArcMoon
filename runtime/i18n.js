// ###################
// arcmoon/i18n: the language of the page. The dictionary is data in the page (<script id="arcm-i18n">),
// so every page shares this code.
//   t(key, params?)  the text of a key in the current language (reads lang(), so it updates by itself)
//   lang()           the current language code (a signal to read)
//   setLang(code)    change it; gives a promise (done when the language is shown)
//   languages        the codes
// Elements the build marked with data-arcm-t (text) and data-arcm-a (attributes) are changed in one loop.
// A language that is not in the page (a lazy file, or a { url }) is loaded when it is chosen.
// ###################

import { signal, effect } from "./reactive.js";
import { direction, flatten } from "../core/i18n.js";

const SAVED = "arcmoon-lang";
const ISLAND = "arcm-i18n";

const readData = () => {
	if (typeof document === "undefined") return null;
	try {
		return JSON.parse(document.getElementById(ISLAND)?.textContent ?? "null");
	} catch {
		return null;
	}
};
const data = readData();
const dict = { ...(data?.dict ?? {}) };
const remote = data?.remote ?? {};
const main = data?.default ?? "";
export const languages = Object.freeze([...(data?.languages ?? [])]);

const saved = () => {
	try {
		return globalThis.localStorage?.getItem(SAVED);
	} catch {
		return null;
	}
};
const wanted = saved();
// a saved language that is not in the page yet is loaded after the start; until then the page is in the default
const current = signal(wanted && dict[wanted] ? wanted : main);
export const lang = () => current();

// ###################
// {name} is replaced from params; {{ and }} are a plain { and }
// ###################
const warned = new Set();
const fill = (text, params) =>
	text.replace(/\{\{|\}\}|\{([A-Za-z_]\w*)\}/g, (match, name) => {
		if (match === "{{") return "{";
		if (match === "}}") return "}";
		if (params && name in params) return String(params[name]);
		if (!warned.has(name)) {
			warned.add(name);
			console.warn(`arcmoon/i18n: the text has {${name}} but no param "${name}" was given`);
		}
		return match;
	});

const lookup = (key, code) => dict[code]?.[key] ?? dict[main]?.[key];
export function t(key, params) {
	const text = lookup(key, current());
	if (text === undefined) return String(key);
	return text.includes("{") || text.includes("}") ? fill(text, params) : text;
}

// the key may come from code: a text, a number, null (nothing)
export function translate(el, attr, key) {
	const text = key === null || key === undefined || key === false ? "" : t(String(key));
	if (attr === null) el.textContent = text;
	else el.setAttribute(attr, text);
}

// ###################
// Change the page: <html lang dir>, and the elements the build marked
// ###################
const own = typeof document === "undefined" ? null : document.documentElement.getAttribute("lang");
const apply = (code) => {
	const root = document.documentElement;
	root.setAttribute("lang", code === main && own ? own : code);
	root.setAttribute("dir", direction(code));
	for (const el of document.querySelectorAll("[data-arcm-t]")) el.textContent = t(el.getAttribute("data-arcm-t"));
	for (const el of document.querySelectorAll("[data-arcm-a]")) {
		let map;
		try {
			map = JSON.parse(el.getAttribute("data-arcm-a"));
		} catch {
			continue;
		}
		for (const [name, key] of Object.entries(map)) el.setAttribute(name, t(key));
	}
};

// ###################
// A language that is not in the page: asked for once (a second call shares the first), checked like a file
// ###################
const loading = new Map();
const load = (code) => {
	if (!loading.has(code)) {
		const url = remote[code];
		const failed = (why) => new Error(`arcmoon/i18n: could not load "${code}" from ${url}: ${why}`);
		loading.set(
			code,
			(async () => {
				let res;
				try {
					res = await fetch(url);
				} catch (err) {
					throw failed(err?.message ?? err);
				}
				if (!res.ok) throw failed(`${res.status}${res.statusText ? ` ${res.statusText}` : ""}`);
				let json;
				try {
					json = await res.json();
				} catch (err) {
					throw failed(`the answer is not JSON (${err?.message ?? err})`);
				}
				if (json === null || typeof json !== "object" || Array.isArray(json)) throw new Error(`arcmoon/i18n: ${url} is not a dictionary: it must be an object, like { "hello": "Hello" }`);
				const problems = [];
				const flat = flatten(json, problems);
				if (problems.length) throw new Error(`arcmoon/i18n: ${url} is not a dictionary: ${problems[0]}`);
				dict[code] = flat;
			})().catch((err) => {
				// a failed load can be tried again
				loading.delete(code);
				throw err;
			})
		);
	}
	return loading.get(code);
};

let latest = current();
const commit = (code) => {
	current(code);
	try {
		globalThis.localStorage?.setItem(SAVED, code);
	} catch {}
};

export function setLang(code) {
	if (!languages.includes(code)) throw new TypeError(`setLang expected one of ${languages.join(", ")}, got ${JSON.stringify(code)}`);
	latest = code;
	if (dict[code]) {
		commit(code);
		return Promise.resolve();
	}
	// the old language stays until the new one is here; if another call came meanwhile, that one wins
	return load(code).then(() => {
		if (latest === code) commit(code);
	});
}

if (data && typeof document !== "undefined") {
	let first = true;
	effect(() => {
		const code = current();
		// the page is built in the default language: nothing to change until another one is chosen
		if (first && code === main) {
			first = false;
			return;
		}
		first = false;
		apply(code);
	});
	// the saved language is not in the page: load it now (the choice is kept if it fails)
	if (wanted && wanted !== main && languages.includes(wanted) && !dict[wanted]) {
		setLang(wanted).catch((err) => console.error(err instanceof Error ? err.message : err));
	}
}
