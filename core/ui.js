// ###################
// UI props: event modifiers (onkeydown.enter), class.name, @hide, @bind, @copy, @fallback-src
// They stay ordinary props until here. This file reads their names (no DOM, runs anywhere),
// checks them and does what can be done at build time; core/runtime.js writes the live ones
// ###################

import closest from "./suggest.js";

// ###################
// The four names, and the long form each can also be written in (arcm-hide = @hide)
// ###################
export const UI_DIRECTIVES = ["hide", "bind", "copy", "fallback-src", "modal", "autosize", "print", "drop", "translate"];
export const UI_LONG = Object.fromEntries(UI_DIRECTIVES.map((n) => [`arcm-${n}`, `@${n}`]));
// arcm-bind.trim is @bind.trim (only @bind has modifiers)
export const uiLong = (word) => UI_LONG[word] ?? (word.startsWith("arcm-bind.") ? `@bind.${word.slice(10)}` : undefined);

// ###################
// Event modifiers. A key modifier is the value of event.key
// ###################
const KEYS = {
	enter: "Enter",
	escape: "Escape",
	space: " ",
	tab: "Tab",
	up: "ArrowUp",
	down: "ArrowDown",
	left: "ArrowLeft",
	right: "ArrowRight",
	backspace: "Backspace",
	delete: "Delete"
};
// symbol keys can't be written in a prop name, so each has a word
const SYMBOLS = { slash: "/", comma: ",", period: ".", question: "?", plus: "+", minus: "-" };
const SYMBOL_KEYS = Object.values(SYMBOLS);
const MOD_KEYS = ["ctrl", "shift", "alt", "meta", "mod"];
const FLAGS = ["prevent", "stop", "once", "outside", "window", "busy"];
const TIMED = ["delay", "limit"];
const MODIFIERS = [...Object.keys(KEYS), ...Object.keys(SYMBOLS), ...MOD_KEYS, ...FLAGS, ...TIMED];
const KEY_EVENTS = new Set(["keydown", "keyup", "keypress"]);
const WAIT = 300;
const MAX_WAIT = 2147483647;

// ###################
// onkeydown.enter.prevent -> { type: "event", event: "keydown", opts, warnings } or { error }
// A name with no dot is an ordinary event prop: null
// ###################
const parseEvent = (key) => {
	const parts = key.split(".");
	const head = parts[0];
	if (!/^on[a-z][a-z0-9]*$/i.test(head)) return null;
	// onvisible is not a browser event: it runs when the element scrolls into view; only .once goes with it
	if (head.toLowerCase() === "onvisible") {
		const rest = parts.slice(1);
		const other = rest.find((p) => p !== "once");
		if (other) return { error: `${key}: only .once goes with onvisible, not .${other}` };
		return { type: "visible", opts: rest.length ? { once: true } : {}, warnings: [] };
	}
	if (parts.length < 2) return null;
	const event = head.slice(2).toLowerCase();
	const opts = {};
	const warnings = [];
	let last = null;
	for (const part of parts.slice(1)) {
		if (/^\d+$/.test(part)) {
			// a digit right after delay or limit is the wait; a single digit anywhere else is the digit key
			if (!TIMED.includes(last) && part.length === 1) {
				(opts.keys ??= []).push(part);
				last = part;
				continue;
			}
			if (!TIMED.includes(last)) return { error: `"${part}" in ${key} must come right after delay or limit, like ${head}.delay.${part}` };
			const ms = Number(part);
			if (ms > MAX_WAIT) return { error: `${last}.${part} in ${key} is too long: the most is ${MAX_WAIT} ms` };
			opts[last] = ms;
			last = null;
			continue;
		}
		last = part;
		if (part in KEYS) (opts.keys ??= []).push(KEYS[part]);
		else if (part in SYMBOLS) (opts.keys ??= []).push(SYMBOLS[part]);
		else if (/^[a-z]$/i.test(part)) (opts.keys ??= []).push(part.toLowerCase());
		else if (MOD_KEYS.includes(part)) (opts.mods ??= {})[part] = true;
		else if (FLAGS.includes(part)) opts[part] = true;
		else if (TIMED.includes(part)) opts[part] = WAIT;
		else {
			const hint = closest(part, MODIFIERS);
			warnings.push(`"${part}" in ${key} is not an event modifier, so it does nothing${hint ? ` (did you mean "${hint}"?)` : ""}; they are ${MODIFIERS.join(", ")}`);
		}
	}
	if ((opts.keys || opts.mods) && !KEY_EVENTS.has(event)) return { error: `${key}: a key name or ctrl, shift, alt, meta, mod only works with onkeydown, onkeyup or onkeypress, not on${event}` };
	if (opts.mods?.mod && (opts.mods.ctrl || opts.mods.meta)) return { error: `${key}: mod already means ctrl or meta (Cmd on a Mac); don't write both` };
	// symbol keys: the layout decides if Shift is needed, so Shift is not checked for them
	if (opts.keys?.every((k) => SYMBOL_KEYS.includes(k))) opts.sym = true;
	// a plain letter, digit or symbol is not for typing in a field (a shortcut like "/" or "k")
	const held = opts.mods && (opts.mods.ctrl || opts.mods.meta || opts.mods.mod || opts.mods.alt);
	if (!held && opts.keys?.some((k) => /^[a-z0-9]$/.test(k) || SYMBOL_KEYS.includes(k))) opts.guard = true;
	if (opts.delay !== undefined && opts.limit !== undefined) return { error: `${key} has both delay and limit; use one` };
	if (opts.window && opts.outside) return { error: `${key} has both window and outside; use one` };
	return { type: "event", event, opts, warnings };
};

// ###################
// What a prop name means: an event with modifiers, a class toggle, @bind or @copy; null for anything else
// ###################
const BIND_MODIFIERS = ["trim", "lazy"];
const parseBind = (key) => {
	const parts = key.split(".").slice(1);
	if (parts.some((p) => !p)) return { error: `${key}: a modifier name is missing after a dot; the @bind modifiers are .trim and .lazy` };
	const opts = {};
	const warnings = [];
	for (const p of parts) {
		if (BIND_MODIFIERS.includes(p)) opts[p] = true;
		else {
			const hint = closest(p, BIND_MODIFIERS);
			warnings.push(`${key}: .${p} is not a @bind modifier${hint ? ` (did you mean .${hint}?)` : ""}; the modifiers are .trim and .lazy`);
		}
	}
	return { type: "bind", opts, warnings };
};

export const uiOf = (key) => {
	if (typeof key !== "string") return null;
	if (key === "@bind" || key.startsWith("@bind.")) return parseBind(key);
	if (key === "@autosize") return { type: "autosize" };
	if (key === "@print") return { type: "print" };
	if (key === "@drop") return { type: "drop" };
	if (key === "@translate") return { type: "translate", attr: null };
	if (key === "@copy") return { type: "copy" };
	if (key === "@modal") return { type: "modal" };
	if (key.startsWith("class.")) {
		const name = key.slice(6);
		return /^[A-Za-z0-9_-]+$/.test(name) ? { type: "class", name } : { error: `${key}: a class name here is letters, digits, - and _ (for a name like md:flex write class: "md:flex")` };
	}
	// placeholder.translate: "search" (class.translate and css.translate keep their own meaning)
	const named = /^([A-Za-z_:][\w:.-]*)\.translate$/.exec(key);
	if (named && !/^(css|class|style)\b|^on/i.test(named[1])) return { type: "translate", attr: named[1] };
	return parseEvent(key);
};

const classes = (value) => String(value ?? "").split(/\s+/).filter(Boolean);
export const addClass = (props, name) => {
	const all = classes(props.class);
	if (!all.includes(name)) props.class = [...all, name].join(" ");
};

const FIELDS = new Set(["input", "textarea", "select"]);
const VOID = new Set(["input", "img", "br", "hr", "meta", "link", "area", "base", "col", "embed", "source", "track", "wbr"]);
const I18N_SHAPE = 'i18n: { default: "en", languages: { en: "lang/en.json", so: "lang/so.json" } }';
const TEXT_FIELDS = new Set(["text", "email", "search", "url", "tel", "password", "textarea"]);

// ###################
// Every element of a page: check the UI props and do the build-time part. isLive tells if a
// value is runtime code. Returns what the page needs (hide: the [hidden] rule)
// ###################
export const applyUi = (tree, { isLive, warn, fail, i18n = null }) => {
	const found = { hide: false, i18n: null };
	const walk = (nodes, inTemplate = false) => {
		for (const node of nodes) {
			if (node.type !== "element") continue;
			const tag = String(node.tagName).toLowerCase();
			if (node.children?.length) walk(node.children, inTemplate || tag === "template");
			const props = node.properties;
			const at = node.data ?? {};
			const translated = {};
			for (const key of Object.keys(props)) {
				const live = isLive(props[key]);
				const bad = (message) => fail(at.source, at.position, message);
				const note = (message) => warn(at.source, at.position, message);

				if (key.startsWith("@") && !key.startsWith("@bind.") && !UI_DIRECTIVES.some((n) => key === `@${n}`)) {
					const hint = closest(key.slice(1), UI_DIRECTIVES);
					if (hint) note(`${key} on <${tag}> is not an ArcMoon prop (did you mean @${hint}?); ignore this if a script library reads it`);
					continue;
				}

				if (key === "@hide") {
					if ("hidden" in props) bad(`<${tag}> has both @hide and hidden; use one`);
					props.hidden = props[key];
					delete props[key];
					if (!live) {
						if (!props.hidden) delete props.hidden;
						else props.hidden = true;
					}
					found.hide = true;
					continue;
				}

				if (key === "@fallback-src") {
					if (tag !== "img") bad(`@fallback-src works on <img>, not <${tag}>`);
					if (live) bad(`@fallback-src needs a URL written as text, like @fallback-src: "/no-cover.png"; it can't be runtime code`);
					if (typeof props[key] !== "string" || !props[key]) bad(`@fallback-src needs a URL as text, like @fallback-src: "/no-cover.png"`);
					if ("onerror" in props) bad(`<img> has both @fallback-src and onerror; use one`);
					// the browser can fail to load the image before the page's script runs, so this is an attribute
					props.onerror = `this.onerror=null;this.src=${JSON.stringify(props[key])}`;
					delete props[key];
					continue;
				}

				if (key === "@autosize") {
					if (tag !== "textarea") bad(`@autosize works on <textarea>, not <${tag}>`);
					if (props[key] === false) {
						delete props[key];
						continue;
					}
					if (!live || props[key].code !== "true") bad(`@autosize needs no value: write [textarea = @autosize]`);
					continue;
				}

				if (key === "@translate" || (key.endsWith(".translate") && uiOf(key)?.type === "translate")) {
					const attr = uiOf(key).attr;
					if (!i18n) bad(`${key} needs the i18n setting in arcmoon.config.js, like ${I18N_SHAPE}`);
					found.i18n ??= { keys: new Set(), dynamic: false, warned: new Set() };
					if (attr === null) {
						if (VOID.has(tag)) bad(`@translate gives the text of an element, and <${tag}> has none. For an attribute, write it like placeholder.translate: "search"`);
						if (node.children?.length) bad(`@translate gives the text; remove the body of <${tag}> (the text comes from the dictionary)`);
					} else if (attr in props) bad(`<${tag}> has both ${attr} and ${key}; use one`);
					// a key that comes from code is looked up in the browser (the page then carries every key)
					if (live) {
						found.i18n.dynamic = true;
						continue;
					}
					const value = props[key];
					if (typeof value !== "string" || !value) bad(`${key} takes a key as text, like ${key}: "nav.books", or runtime code that gives one`);
					if (inTemplate) bad(`${key} isn't supported inside a live [for-each] row yet: the rows are made in the browser. Use ${key}: runtime \${ "${value}" }$ there`);
					const main = i18n.dict[i18n.default];
					if (!(value in main)) {
						const hint = closest(value, Object.keys(main));
						bad(`${key}: "${value}" is not in the ${i18n.default} dictionary (${i18n.files[i18n.default]})${hint ? ` (did you mean "${hint}"?)` : ""}`);
					}
					for (const code of i18n.codes) {
						const id = `${code}\0${value}`;
						// a { url } language has no dictionary at build time: nothing to check
						if (code === i18n.default || !i18n.dict[code] || value in i18n.dict[code] || found.i18n.warned.has(id)) continue;
						found.i18n.warned.add(id);
						note(`"${value}" is missing in ${code} (${i18n.files[code]}); ${code} shows the ${i18n.default} text`);
					}
					found.i18n.keys.add(value);
					// the page is built in the default language; the browser changes it when the language changes
					if (attr === null) {
						node.children = [{ type: "text", value: main[value] }];
						props["data-arcm-t"] = value;
					} else {
						props[attr] = main[value];
						translated[attr] = value;
					}
					delete props[key];
					continue;
				}

				if (key === "@drop") {
					if (!live) bad(`@drop needs the signal as runtime code, like @drop: runtime \${ files }$`);
					continue;
				}

				if (key === "@print") {
					if (props[key] === false) {
						delete props[key];
						continue;
					}
					// the parser made the text (or the missing value) into the code "#invoice" (or true)
					if (!live || !/^(true|"(?:[^"\\]|\\.)*")$/.test(String(props[key].code).trim())) bad(`@print takes a selector as text, like @print: "#invoice", or no value for the whole page; it can't be runtime code`);
					if (props[key].code.trim() === '""') bad(`@print needs a selector, like @print: "#invoice" (or no value to print the whole page)`);
					continue;
				}

				if (key === "@bind" || key.startsWith("@bind.")) {
					const ui = uiOf(key);
					if (ui.error) bad(ui.error);
					ui.warnings.forEach(note);
					if (!live) bad(`${key} needs the signal as runtime code, like @bind: runtime \${ name }$`);
					if (!FIELDS.has(tag)) bad(`@bind works on <input>, <textarea> and <select>, not <${tag}>`);
					const type = tag === "input" ? String(props.type ?? "text").toLowerCase() : tag;
					// a checkbox with a value is one of a group: the signal holds the list of ticked values
					if (type === "checkbox" && "value" in props && isLive(props.value)) bad(`a checkbox in a group needs its value written as text, like value: "css"`);
					const what = tag === "input" ? `<input type="${type}">` : `<${tag}>`;
					if (ui.opts?.trim && !TEXT_FIELDS.has(type)) bad(`${key}: .trim works on text fields (text, email, search, url, tel, password) and <textarea>, not ${what}`);
					if (ui.opts?.lazy && !TEXT_FIELDS.has(type) && type !== "number" && type !== "range") bad(`${key}: .lazy works on text fields, number and range, not ${what} (it already changes when the user picks)`);
					continue;
				}

				if (key === "@modal") {
					if (!live) bad(`@modal needs the signal as runtime code, like @modal: runtime \${ open }$`);
					if (tag !== "dialog") bad(`@modal works on <dialog>, not <${tag}>`);
					continue;
				}

				if (key === "@copy") {
					if (!live) bad(`@copy needs text or runtime code, like @copy: "npm i arcmoon" or @copy: runtime \${ text() }$`);
					continue;
				}

				const ui = uiOf(key);
				if (!ui) continue;
				if (ui.error) bad(ui.error);
				if (ui.type === "event" || ui.type === "visible") {
					if (!live) bad(`${key} needs runtime code, like ${key}: runtime \${ handler }$`);
					ui.warnings.forEach(note);
				} else if (ui.type === "class") {
					if (isLive(props.class)) bad(`<${tag}> has a live class and ${key}; the live class would replace the toggle. Use class.name for each live class`);
					if (!live) {
						if (props[key]) addClass(props, ui.name);
						delete props[key];
					}
				}
			}
			// the attributes the browser changes when the language changes: { placeholder: "search" }
			if (Object.keys(translated).length) props["data-arcm-a"] = JSON.stringify(translated);
		}
	};
	walk(tree.children ?? []);
	return found;
};
