// ###################
// onKey(combo, handler, options?) -> dispose
// combo: "Escape", "k", "mod+k", "ctrl+shift+s". "mod" is Cmd on Mac, Ctrl elsewhere (either works).
// Modifiers must match exactly: "mod+k" does not fire on mod+shift+k.
// options: { target = document, ignoreInputs = combo !== "Escape", prevent = false }
// ###################
const isTyping = (el) => {
	if (!el) return false;
	if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
	return Boolean(el.isContentEditable);
};

export function onKey(combo, handler, options = {}) {
	if (typeof combo !== "string" || !combo.trim()) throw new TypeError(`onKey expected a key combo like "mod+k", got ${typeof combo}`);
	if (typeof handler !== "function") throw new TypeError(`onKey expected a function, got ${typeof handler}`);

	const target = options.target ?? (typeof document === "undefined" ? null : document);
	if (!target) return () => {};

	const { ignoreInputs = combo !== "Escape", prevent = false } = options;
	const parts = combo.toLowerCase().split("+").map((p) => p.trim());
	const key = parts.pop() || "+"; // "mod++" means the + key
	const wants = (name) => parts.includes(name);
	const mod = wants("mod");
	const ctrl = wants("ctrl");
	const shift = wants("shift");
	const alt = wants("alt");
	// Shift makes "?" and "+", so it only has to match for letters, digits and named keys
	const shiftMatters = /^[a-z0-9]$/.test(key) || key.length > 1;

	const listener = (e) => {
		// autofill and some IME events send keydown with no key
		if (typeof e.key !== "string" || e.isComposing) return;
		if (ignoreInputs && isTyping(e.target)) return;

		const hasMod = mod ? e.metaKey || e.ctrlKey : false;
		if (mod) {
			if (!hasMod) return;
			// "mod" takes the one modifier it stands for; ctrl+meta together is something else
			if (e.metaKey && e.ctrlKey) return;
		} else {
			if (e.metaKey) return;
			if (e.ctrlKey !== ctrl) return;
		}
		if (mod && ctrl) return;
		if (e.altKey !== alt) return;
		if (shiftMatters && e.shiftKey !== shift) return;
		if (e.key.toLowerCase() !== key) return;

		if (prevent) e.preventDefault();
		handler(e);
	};

	target.addEventListener("keydown", listener);
	return () => target.removeEventListener("keydown", listener);
}
