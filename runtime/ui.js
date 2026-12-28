// ###################
// arcmoon/ui: what ArcMoon's generated code calls for event modifiers, class.name, @bind and @copy
// (not part of the public API; a page gets only the ones it uses)
// ###################

import { copyText } from "../utils/browser/copyText.js";
import { delay } from "../utils/browser/delay.js";
import { limit } from "../utils/browser/limit.js";

// ###################
// Key combos. Written modifiers (ctrl, shift, alt, meta, mod) must be held and no other one
// (mod is meta or ctrl, not both). With none written, ctrl, meta and alt must be up; Shift is
// ignored. Shift is not checked for symbol keys (the layout decides). Letters are not case
// sensitive; with alt, the key is also matched by its place on the keyboard
// ###################
const isTyping = (t) => Boolean(t) && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || Boolean(t.isContentEditable));
const codeOf = (k) => (/^[a-z]$/.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : null);

function keyMatches(e, o, el) {
	if (!o.keys && !o.mods) return true;
	if (typeof e.key !== "string") return false;
	const m = o.mods;
	if (o.keys) {
		const key = e.key.toLowerCase();
		if (!o.keys.some((k) => key === k.toLowerCase() || (m?.alt && e.code === codeOf(k)))) return false;
	}
	if (!m) {
		if (e.ctrlKey || e.metaKey || e.altKey) return false;
	} else {
		if (m.mod) {
			if (e.ctrlKey === e.metaKey) return false;
		} else if (e.ctrlKey !== Boolean(m.ctrl) || e.metaKey !== Boolean(m.meta)) return false;
		if (e.altKey !== Boolean(m.alt)) return false;
		if ((m.shift || !o.sym) && e.shiftKey !== Boolean(m.shift)) return false;
	}
	// a shortcut like "/" must not run while the user types in a field (unless the listener is on that field)
	if (o.guard && e.target !== el && isTyping(e.target)) return false;
	return true;
}

// ###################
// .busy: while the handler's promise is pending the element is disabled and marked; a form
// gets its submit buttons disabled. What was already disabled stays disabled
// ###################
const CAN_DISABLE = /^(BUTTON|INPUT|SELECT|TEXTAREA|FIELDSET)$/;
function markBusy(el) {
	const touched = [];
	const disable = (node) => {
		if (!node.disabled) {
			node.disabled = true;
			touched.push(node);
		}
	};
	el.setAttribute("aria-busy", "true");
	el.setAttribute("data-busy", "");
	if (el.tagName === "FORM") el.querySelectorAll('button:not([type]), button[type="submit"], input[type="submit"]').forEach(disable);
	else if (CAN_DISABLE.test(el.tagName)) disable(el);
	return () => {
		el.removeAttribute("aria-busy");
		el.removeAttribute("data-busy");
		touched.forEach((node) => (node.disabled = false));
	};
}

// ###################
// onkeydown.enter.prevent.delay.300: the order of work is fixed (key, outside, prevent and stop,
// delay or limit, once, busy, handler). get() gives the handler when the event happens
// ###################
export function on(el, event, o, get) {
	let unbusy = null;
	const call = (e) => {
		if (o.busy && unbusy) return;
		const handler = get();
		if (typeof handler !== "function") throw new TypeError(`on${event} expected a function, got ${typeof handler}`);
		const result = handler.call(el, e);
		if (o.busy && result && typeof result.then === "function") {
			unbusy = markBusy(el);
			// finally() gives a new promise: a failure is still reported as unhandled, not hidden
			Promise.resolve(result).finally(() => {
				unbusy();
				unbusy = null;
			});
		}
		return result;
	};
	const run = o.delay !== undefined ? delay(call, o.delay) : o.limit !== undefined ? limit(call, o.limit) : call;
	const target = o.window ? window : o.outside ? document : el;
	const listener = (e) => {
		if (!keyMatches(e, o, el)) return;
		if (o.outside && el.contains(e.target)) return;
		if (o.prevent) e.preventDefault();
		if (o.stop) e.stopPropagation();
		if (o.once) target.removeEventListener(event, listener);
		run(e);
	};
	target.addEventListener(event, listener);
}

// ###################
// onvisible: runs when the element scrolls into view (and again each time it comes back,
// unless .once). The handler gets the observer entry
// ###################
export function visible(el, o, get) {
	let done = false;
	const io = new IntersectionObserver((entries) => {
		for (const entry of entries) {
			if (!entry.isIntersecting || done) continue;
			if (o.once) {
				done = true;
				io.disconnect();
			}
			const handler = get();
			if (typeof handler !== "function") throw new TypeError(`onvisible expected a function, got ${typeof handler}`);
			handler.call(el, entry);
		}
	});
	io.observe(el);
}

// ###################
// class.active: runtime ${ cond }$
// ###################
export const cls = (el, name, on) => el.classList.toggle(name, Boolean(on));

// ###################
// @bind: the field and the signal follow each other
// ###################
export function bind(el, sig, effect, o = {}) {
	if (typeof sig !== "function") throw new TypeError("@bind expected a signal, like @bind: runtime ${ name }$");
	const tag = el.tagName;
	const type = tag === "INPUT" ? el.type : "";
	// a checkbox with a value, and a select multiple, hold a list of values (compared as text);
	// a file field holds the list of chosen files
	const group = type === "checkbox" && el.hasAttribute("value");
	const multi = tag === "SELECT" && el.multiple;
	const files = type === "file";
	const list = (v) => {
		if (!Array.isArray(v)) throw new TypeError(`@bind on ${group ? "a checkbox with value" : files ? "a file field" : "a select multiple"} needs a signal that holds a list, like signal([])`);
		return v;
	};
	if (group || multi || files) list(sig());
	const has = (v, text) => list(v).some((x) => String(x) === text);
	const set = (v) => {
		if (files) {
			const want = list(v);
			const have = Array.from(el.files ?? []);
			if (want.length === have.length && want.every((f, i) => f === have[i])) return;
			// a field can only be emptied, or filled with a DataTransfer; an old browser keeps the field as it is
			if (!want.length) el.value = "";
			else {
				try {
					const transfer = new DataTransfer();
					want.forEach((f) => transfer.items.add(f));
					el.files = transfer.files;
				} catch {}
			}
		} else if (group) el.checked = has(v, el.value);
		else if (multi) for (const option of el.options) option.selected = has(v, option.value);
		else if (type === "checkbox") el.checked = Boolean(v);
		else if (type === "radio") el.checked = v === el.value;
		else {
			const text = v === null || v === undefined ? "" : String(v);
			// .trim: the field may hold spaces the user is still typing; only a different text replaces it
			if (el.value !== text && !(o.trim && el.value.trim() === text)) {
				el.value = text;
				el.dispatchEvent(new Event("arcm:value"));
			}
		}
	};
	const get = () => {
		if (files) return Array.from(el.files ?? []);
		if (group) {
			const rest = list(sig()).filter((x) => String(x) !== el.value);
			return el.checked ? [...rest, el.value] : rest;
		}
		if (multi) return Array.from(el.selectedOptions, (option) => option.value);
		if (type === "checkbox") return el.checked;
		if (type === "number" || type === "range") return el.value === "" ? null : Number(el.value);
		return o.trim ? el.value.trim() : el.value;
	};
	const event = tag === "SELECT" || type === "checkbox" || type === "radio" || files || o.lazy ? "change" : "input";
	el.addEventListener(event, () => {
		if (type === "radio" && !el.checked) return;
		sig(get());
	});
	// .trim: the field itself is trimmed when the user leaves it
	if (o.trim) {
		el.addEventListener("change", () => {
			const text = el.value.trim();
			if (el.value !== text) {
				el.value = text;
				el.dispatchEvent(new Event("arcm:value"));
			}
		});
	}
	effect(() => set(sig()));
}

// ###################
// @copy: a click copies the text; data-copied is on the element for one second
// ###################
export function copy(el, get) {
	let timer;
	el.addEventListener("click", async () => {
		if (!(await copyText(String(get() ?? "")))) return;
		el.setAttribute("data-copied", "");
		clearTimeout(timer);
		timer = setTimeout(() => el.removeAttribute("data-copied"), 1000);
	});
}

// ###################
// @modal: a <dialog> and a signal follow each other. The browser gives the backdrop, the
// focus trap and Escape; when it closes the dialog, the signal becomes false
// ###################
export function modal(el, sig, effect) {
	if (typeof sig !== "function") throw new TypeError("@modal expected a signal, like @modal: runtime ${ open }$");
	el.addEventListener("close", () => {
		if (sig()) sig(false);
	});
	effect(() => {
		const want = Boolean(sig());
		if (want && !el.open) el.showModal();
		else if (!want && el.open) el.close();
	});
}

// ###################
// @autosize: a textarea as tall as its text. It fits when the page loads, when the user types,
// when the value is set by @bind, when it becomes visible and when its width changes
// (rows is the smallest height; a CSS max-height stops it and gives a scrollbar)
// ###################
export function autosize(el, on = true) {
	if (!on) return;
	el.style.resize = "none";
	const fit = () => {
		// hidden (display: none): nothing to measure yet; the width observer fits it when it shows
		if (!el.getClientRects().length) return;
		el.style.overflowY = "hidden";
		el.style.height = "auto";
		const box = getComputedStyle(el);
		const height = box.boxSizing === "border-box" ? el.scrollHeight + (el.offsetHeight - el.clientHeight) : el.scrollHeight - parseFloat(box.paddingTop) - parseFloat(box.paddingBottom);
		el.style.height = `${height}px`;
		// a max-height in CSS cut it: the text that doesn't fit scrolls
		if (el.scrollHeight > el.clientHeight) el.style.overflowY = "auto";
	};
	el.addEventListener("input", fit);
	el.addEventListener("arcm:value", fit);
	if (typeof ResizeObserver === "function") {
		let width = el.clientWidth;
		new ResizeObserver(() => {
			if (el.clientWidth === width) return;
			width = el.clientWidth;
			fit();
		}).observe(el);
	}
	if (globalThis.document?.fonts?.ready) document.fonts.ready.then(fit);
	fit();
}

// ###################
// @print: a click prints the page, or only the part that matches the selector. For a part, the
// other parts (the siblings of the part and of each of its ancestors) are hidden for the print
// only, and shown again when the print dialog closes. Nothing is copied: form values, canvas and
// live values stay, and so does your own CSS
// ###################
const KEEP = /^(SCRIPT|STYLE|LINK|TEMPLATE|META)$/;
let undo = null;

function printPart(part) {
	undo?.();
	const hidden = [];
	const style = document.createElement("style");
	style.media = "print";
	style.textContent = "[data-arcm-print-off]{display:none!important}";
	document.head.append(style);
	for (let node = part; node !== document.body; node = node.parentElement) {
		for (const sibling of node.parentElement.children) {
			if (sibling === node || KEEP.test(sibling.tagName)) continue;
			sibling.setAttribute("data-arcm-print-off", "");
			hidden.push(sibling);
		}
	}
	undo = () => {
		hidden.forEach((el) => el.removeAttribute("data-arcm-print-off"));
		style.remove();
		window.removeEventListener("afterprint", undo);
		undo = null;
	};
	window.addEventListener("afterprint", undo);
	window.print();
}

export function print(el, target = true) {
	el.addEventListener("click", (e) => {
		// a link does not go to its href
		if (el.tagName === "A") e.preventDefault();
		if (target === true) return window.print();
		let part;
		try {
			part = document.querySelector(target);
		} catch {
			throw new SyntaxError(`@print: "${target}" is not a valid selector`);
		}
		if (!part || !document.body.contains(part)) throw new Error(`@print: nothing matches "${target}"`);
		printPart(part);
	});
}

// ###################
// @drop: files dropped on the element go into the signal (a list); the element has data-over while
// a file is dragged over it. dragenter and dragleave also fire for child elements, so the depth is
// counted. Only files count: text and links are left to the browser
// ###################
export function drop(el, sig) {
	if (typeof sig !== "function") throw new TypeError("@drop expected a signal, like @drop: runtime ${ files }$");
	if (!Array.isArray(sig())) throw new TypeError("@drop needs a signal that holds a list, like signal([])");
	const hasFiles = (e) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
	let depth = 0;
	const clear = () => {
		depth = 0;
		el.removeAttribute("data-over");
	};
	el.addEventListener("dragenter", (e) => {
		if (!hasFiles(e)) return;
		e.preventDefault();
		depth++;
		el.setAttribute("data-over", "");
	});
	el.addEventListener("dragover", (e) => {
		if (hasFiles(e)) e.preventDefault();
	});
	el.addEventListener("dragleave", (e) => {
		if (!hasFiles(e)) return;
		depth = Math.max(0, depth - 1);
		if (!depth) el.removeAttribute("data-over");
	});
	el.addEventListener("drop", (e) => {
		if (!hasFiles(e)) return;
		e.preventDefault();
		clear();
		const dropped = Array.from(e.dataTransfer.files ?? []);
		if (dropped.length) sig(dropped);
	});
}
