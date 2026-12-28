// ###################
// UI props: event modifiers (onkeydown.enter), class.name, @hide, @bind, @copy, @fallback-src
// Each page is built, then run in jsdom and used like a visitor would
// ###################

import { describe, it, expect } from "vitest";
import { JSDOM } from "jsdom";
import { vi } from "vitest";
import ArcMoon from "../node/compiler.js";
import { uiOf } from "../core/ui.js";
import { mediaQuery } from "../runtime/reactive.js";

const build = (src, options = {}) => new ArcMoon({ src, cwd: process.cwd(), ...options }).compile();
// jsdom doesn't run module scripts; the bundle has no import/export left
const run = async (src, options, setup) => {
	const html = await build(src, options);
	const dom = new JSDOM(html.replace(`<script type="module">`, "<script>"), { runScripts: "dangerously", pretendToBeVisual: true, beforeParse: setup });
	await new Promise((r) => setTimeout(r, 10));
	return { html, window: dom.window, doc: dom.window.document };
};
const key = (window, el, name, init = {}) => el.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HEAD = `runtime \${\n\timport { signal } from "arcmoon/reactive";\n`;

describe("uiOf (the prop names)", () => {
	it("reads event modifiers", () => {
		expect(uiOf("onkeydown.enter")).toMatchObject({ type: "event", event: "keydown", opts: { keys: ["Enter"] } });
		expect(uiOf("oninput.delay.250").opts).toEqual({ delay: 250 });
		expect(uiOf("oninput.delay").opts).toEqual({ delay: 300 });
		expect(uiOf("onscroll.limit").opts).toEqual({ limit: 300 });
		expect(uiOf("onclick.prevent.stop.once").opts).toEqual({ prevent: true, stop: true, once: true });
		expect(uiOf("onkeydown.enter.escape").opts.keys).toEqual(["Enter", "Escape"]);
	});
	it("a plain event, a plain prop and anything else is not a UI prop", () => {
		expect(uiOf("onclick")).toBeNull();
		expect(uiOf("href")).toBeNull();
		expect(uiOf("css.color")).toBeNull();
		expect(uiOf("data-x.y")).toBeNull();
	});
	it("errors: a key name on a mouse event, delay with limit, a number in the wrong place", () => {
		expect(uiOf("onclick.enter").error).toMatch(/only works with onkeydown/);
		expect(uiOf("oninput.delay.limit").error).toMatch(/both delay and limit/);
		expect(uiOf("onclick.300").error).toMatch(/right after delay or limit/);
		expect(uiOf("onclick.delay.99999999999").error).toMatch(/too long/);
	});
	it("a modifier that does not exist is a warning with a hint", () => {
		const r = uiOf("onclick.preevent");
		expect(r.warnings[0]).toMatch(/did you mean "prevent"/);
	});
	it("class.name", () => {
		expect(uiOf("class.active")).toEqual({ type: "class", name: "active" });
		expect(uiOf("class.md:flex").error).toMatch(/letters, digits/);
	});
});

describe("event modifiers", () => {
	it("a key name runs the handler only for that key", async () => {
		const { window, doc } = await run(`${HEAD}\tconst count = signal(0);\n\tconst add = () => count(count() + 1);\n}$\n[input = onkeydown.enter: runtime \${ add }$ !]\n[p = arcm-ref: "out"]runtime \${ count() }$[end]`);
		const input = doc.querySelector("input");
		key(window, input, "a");
		key(window, input, "Enter");
		key(window, input, "Enter");
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("2");
	});
	it("prevent stops the browser's action, once runs one time", async () => {
		const { window, doc } = await run(`${HEAD}\tconst n = signal(0);\n\tconst hit = () => n(n() + 1);\n}$\n[form = onsubmit.prevent: runtime \${ hit }$][button]Go[end][end]\n[a = href: "#x", onclick.once: runtime \${ hit }$]x[end]\n[p]runtime \${ n() }$[end]`);
		const form = doc.querySelector("form");
		const submit = new window.Event("submit", { bubbles: true, cancelable: true });
		form.dispatchEvent(submit);
		expect(submit.defaultPrevented).toBe(true);
		const a = doc.querySelector("a");
		a.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
		a.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("2");
	});
	it("outside runs for a click anywhere else, not inside", async () => {
		const { window, doc } = await run(`${HEAD}\tconst n = signal(0);\n\tconst close = () => n(n() + 1);\n}$\n[div = onclick.outside: runtime \${ close }$][span]in[end][end]\n[p]runtime \${ n() }$[end]`);
		doc.querySelector("span").dispatchEvent(new window.Event("click", { bubbles: true }));
		doc.querySelector("p").dispatchEvent(new window.Event("click", { bubbles: true }));
		doc.body.dispatchEvent(new window.Event("click", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("2");
	});
	it("delay waits for a pause, limit runs at most once in the time", async () => {
		const { window, doc } = await run(`${HEAD}\tconst d = signal(0);\n\tconst l = signal(0);\n\tconst dd = () => d(d() + 1);\n\tconst ll = () => l(l() + 1);\n}$\n[input = oninput.delay.30: runtime \${ dd }$, onkeyup.limit.60: runtime \${ ll }$ !]\n[p]runtime \${ d() }$ runtime \${ l() }$[end]`);
		const input = doc.querySelector("input");
		for (let i = 0; i < 5; i++) {
			input.dispatchEvent(new window.Event("input", { bubbles: true }));
			input.dispatchEvent(new window.KeyboardEvent("keyup", { key: "a", bubbles: true }));
		}
		await wait(120);
		const [d, l] = doc.querySelector("p").textContent.split(" ").map(Number);
		expect(d).toBe(1);
		expect(l).toBeGreaterThanOrEqual(1);
		expect(l).toBeLessThan(5);
	});
	it("a handler that is not a function says so", async () => {
		const { window, doc } = await run(`${HEAD}\tconst nope = 5;\n}$\n[button = onclick.once: runtime \${ nope }$]x[end]`);
		const errors = [];
		window.addEventListener("error", (e) => errors.push(e.message));
		doc.querySelector("button").dispatchEvent(new window.Event("click", { bubbles: true }));
		expect(errors.join(" ")).toMatch(/expected a function/);
	});
	it("works in a live [for-each] row, and sees the row's item", async () => {
		const { window, doc } = await run(`${HEAD}\tconst items = signal(["a", "b"]);\n\tconst picked = signal("");\n}$\n[for-each = runtime \${ items() }$, as: "it"]\n\t[button = onclick.once: runtime \${ () => picked(it) }$]runtime \${ it }$[end]\n[end:for-each]\n[p]runtime \${ picked() }$[end]`);
		doc.querySelectorAll("button")[1].dispatchEvent(new window.Event("click", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("b");
	});
	it("build-time errors: no runtime code, a key name on a click", async () => {
		await expect(build(`[button = onclick.prevent: "x"]x[end]`)).rejects.toThrow(/needs runtime code/);
		await expect(build(`runtime \${ const f = () => {}; }$\n[button = onclick.enter: runtime \${ f }$]x[end]`)).rejects.toThrow(/only works with onkeydown/);
	});
	it("a modifier that does not exist builds with a warning", async () => {
		const warnings = [];
		await build(`runtime \${ const f = () => {}; }$\n[button = onclick.preevent: runtime \${ f }$]x[end]`, { onWarning: (w) => warnings.push(w.message) });
		expect(warnings.join("\n")).toMatch(/did you mean "prevent"/);
	});
});

describe("class.name", () => {
	it("adds and removes only that class", async () => {
		const { doc } = await run(`${HEAD}\tconst tab = signal("home");\n\tconst go = () => tab("about");\n}$\n[li = class: "tab", class.active: runtime \${ tab() === "home" }$, class.big: runtime \${ true }$]Home[end]\n[button = onclick: runtime \${ go }$]go[end]`);
		const li = doc.querySelector("li");
		expect([...li.classList].sort()).toEqual(["active", "big", "tab"]);
		doc.querySelector("button").click();
		await wait(5);
		expect([...li.classList].sort()).toEqual(["big", "tab"]);
	});
	it("at build time the class is just there or not", async () => {
		const html = await build(`[p = class: "a", class.on: \${ true }$, class.off: \${ false }$]x[end]`);
		expect(html).toContain('<p class="a on">x</p>');
		expect(html).not.toContain("<script");
	});
	it("a live class with class.name is an error", async () => {
		await expect(build(`runtime \${ import { signal } from "arcmoon/reactive"; const c = signal("a"); }$\n[p = class: runtime \${ c() }$, class.on: runtime \${ true }$]x[end]`)).rejects.toThrow(/live class and class.on/);
	});
});

describe("@hide", () => {
	it("hides and shows, and beats display set in the page's CSS", async () => {
		const { html, doc } = await run(`${HEAD}\tconst open = signal(true);\n\tconst toggle = () => open(!open());\n}$\n[div = @hide: runtime \${ !open() }$]Menu[end]\n[button = onclick: runtime \${ toggle }$]t[end]`);
		expect(html).toContain("[hidden]{display:none!important}");
		const div = doc.querySelector("div");
		expect(div.hidden).toBe(false);
		doc.querySelector("button").click();
		await wait(5);
		expect(div.hidden).toBe(true);
	});
	it("arcm-hide is the same, and a build-time value gives plain hidden", async () => {
		const html = await build(`[p = arcm-hide: \${ true }$]a[end]\n[p = @hide: \${ false }$]b[end]`);
		expect(html).toContain("<p hidden>a</p>");
		expect(html).toContain("<p>b</p>");
	});
	it("a page without it has no rule, @hide with hidden is an error", async () => {
		expect(await build(`[p]x[end]`)).not.toContain("[hidden]");
		await expect(build(`[p = @hide: \${ true }$, hidden: true]x[end]`)).rejects.toThrow(/both @hide and hidden/);
	});
});

describe("@bind", () => {
	it("text: the field and the signal follow each other", async () => {
		const { window, doc } = await run(`${HEAD}\tconst name = signal("Adam");\n\tconst reset = () => name("Omar");\n}$\n[input = @bind: runtime \${ name }$ !]\n[p]runtime \${ name() }$[end]\n[button = onclick: runtime \${ reset }$]r[end]`);
		const input = doc.querySelector("input");
		expect(input.value).toBe("Adam");
		input.value = "Amal";
		input.dispatchEvent(new window.Event("input", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("Amal");
		doc.querySelector("button").click();
		await wait(5);
		expect(input.value).toBe("Omar");
	});
	it("number is a number, empty is null; checkbox is true or false", async () => {
		const { window, doc } = await run(`${HEAD}\tconst age = signal(3);\n\tconst done = signal(false);\n}$\n[input = type: "number", @bind: runtime \${ age }$ !]\n[input = type: "checkbox", arcm-bind: runtime \${ done }$ !]\n[p]runtime \${ typeof age() + ":" + age() + ":" + done() }$[end]`);
		const [num, box] = doc.querySelectorAll("input");
		expect(num.value).toBe("3");
		num.value = "42";
		num.dispatchEvent(new window.Event("input", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("number:42:false");
		num.value = "";
		num.dispatchEvent(new window.Event("input", { bubbles: true }));
		box.checked = true;
		box.dispatchEvent(new window.Event("change", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("object:null:true");
	});
	it("radios hold the value of the chosen one; select holds its value", async () => {
		const { window, doc } = await run(`${HEAD}\tconst size = signal("m");\n\tconst color = signal("red");\n}$\n[input = type: "radio", name: "s", value: "s", @bind: runtime \${ size }$ !]\n[input = type: "radio", name: "s", value: "m", @bind: runtime \${ size }$ !]\n[select = @bind: runtime \${ color }$][option = value: "red"]Red[end][option = value: "blue"]Blue[end][end]\n[p]runtime \${ size() + color() }$[end]`);
		const [s, m] = doc.querySelectorAll("input");
		expect(m.checked).toBe(true);
		s.checked = true;
		s.dispatchEvent(new window.Event("change", { bubbles: true }));
		const select = doc.querySelector("select");
		select.value = "blue";
		select.dispatchEvent(new window.Event("change", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("sblue");
	});
	it("build-time errors: not a signal field, wrong tag, file, no runtime code", async () => {
		await expect(build(`[div = @bind: runtime \${ 1 }$]x[end]`)).rejects.toThrow(/works on <input>, <textarea> and <select>/);
		await expect(build(`[input = @bind: "x" !]`)).rejects.toThrow(/needs the signal as runtime code/);
	});
});

describe("@copy", () => {
	it("copies the text on click and marks data-copied for a moment", async () => {
		const copied = [];
		const html = await build(`[button = @copy: "npm i arcmoon"]Copy[end]`);
		const dom = new JSDOM(html.replace(`<script type="module">`, "<script>"), { runScripts: "dangerously", pretendToBeVisual: true, beforeParse(w) {
			Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async (t) => copied.push(t) } });
		} });
		await wait(10);
		const button = dom.window.document.querySelector("button");
		button.click();
		await wait(10);
		expect(copied).toEqual(["npm i arcmoon"]);
		expect(button.hasAttribute("data-copied")).toBe(true);
	});
	it("a runtime value is read when the click happens", async () => {
		const copied = [];
		const html = await build(`${HEAD}\tconst text = signal("one");\n\tconst next = () => text("two");\n}$\n[button = arcm-copy: runtime \${ text() }$]c[end]\n[a = onclick: runtime \${ next }$]n[end]`);
		const dom = new JSDOM(html.replace(`<script type="module">`, "<script>"), { runScripts: "dangerously", beforeParse(w) {
			Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async (t) => copied.push(t) } });
		} });
		await wait(10);
		const { document } = dom.window;
		document.querySelector("a").click();
		await wait(5);
		document.querySelector("button").click();
		await wait(10);
		expect(copied).toEqual(["two"]);
	});
	it("a build-time value is an error that shows the fix", async () => {
		await expect(build(`[button = @copy: \${ "x" }$]c[end]`)).rejects.toThrow(/@copy needs text or runtime code/);
	});
});

describe("@fallback-src", () => {
	it("writes an onerror that swaps the image once, and needs no script", async () => {
		const html = await build(`[img = src: "/a.png", @fallback-src: "/no-cover.png" !]`);
		expect(html).toContain('onerror="this.onerror=null;this.src=&quot;/no-cover.png&quot;"');
		expect(html).not.toContain("<script");
		const dom = new JSDOM(html, { runScripts: "dangerously" });
		const img = dom.window.document.querySelector("img");
		img.dispatchEvent(new dom.window.Event("error"));
		expect(img.getAttribute("src")).toBe("/no-cover.png");
	});
	it("a book cover from build-time data", async () => {
		const html = await build(`\${ const book = { cover: "/c.png" }; }$\n[img = src: \${ book.cover }$, @fallback-src: "/no.png" !]`);
		expect(html).toContain('src="/c.png"');
		expect(html).toContain("/no.png");
	});
	it("errors: not an image, runtime code, onerror already there", async () => {
		await expect(build(`[div = @fallback-src: "/x.png"]x[end]`)).rejects.toThrow(/works on <img>/);
		await expect(build(`runtime \${ const u = "/x"; }$\n[img = @fallback-src: runtime \${ u }$ !]`)).rejects.toThrow(/written as text/);
		await expect(build(`[img = onerror: "x()", @fallback-src: "/x.png" !]`)).rejects.toThrow(/both @fallback-src and onerror/);
	});
});

describe("on a component and in the language", () => {
	it("props passed to a component land on its root element", async () => {
		const src = `[import = Tab: "./tests/fixtures/components/TabItem.arcm" !]\n${HEAD}\tconst tab = signal("home");\n\tconst pick = () => tab("about");\n}$\n[Tab = class.active: runtime \${ tab() === "home" }$, onclick.once: runtime \${ pick }$]Home[end]\n[Tab = @hide: \${ true }$]Secret[end]\n[p]runtime \${ tab() }$[end]`;
		const { html, doc, window } = await run(src);
		expect(html).toContain('<li class="tab" hidden>Secret</li>');
		const li = doc.querySelector("li");
		expect(li.classList.contains("active")).toBe(true);
		li.dispatchEvent(new window.Event("click", { bubbles: true }));
		await wait(5);
		expect(li.classList.contains("active")).toBe(false);
		expect(doc.querySelector("p").textContent).toBe("about");
	});
	it("@name that is not ours stays a plain prop; a near miss warns", async () => {
		const warnings = [];
		const html = await build(`[p = @click: "go()", @hid: true]x[end]`, { onWarning: (w) => warnings.push(w.message) });
		expect(html).toContain("@click=");
		expect(warnings.join("\n")).toMatch(/did you mean @hide/);
		expect(warnings.join("\n")).not.toMatch(/@click/);
	});
	it("a short name without a value says what to write", async () => {
		await expect(build(`[p = @hide]x[end]`)).rejects.toThrow(/@hide needs a value: @hide: runtime/);
	});
	it("a page that uses none of it has none of the code", async () => {
		const html = await build(`runtime \${ import { signal } from "arcmoon/reactive"; const a = signal(1); }$\n[p = onclick: runtime \${ () => a(2) }$]\${ 1 }$[end]`);
		expect(html).not.toContain("data-copied");
		expect(html).not.toContain("classList.toggle");
	});
});

// ###################
// Batch 2: .window, onvisible, @modal, mediaQuery
// ###################
describe("batch 2 names", () => {
	it(".window is a modifier; with outside it is an error", () => {
		expect(uiOf("onkeydown.window.escape").opts).toEqual({ window: true, keys: ["Escape"] });
		expect(uiOf("onresize.window.limit.200").opts).toEqual({ window: true, limit: 200 });
		expect(uiOf("onclick.window.outside").error).toMatch(/both window and outside/);
	});
	it("onvisible, with or without a dot, and only .once goes with it", () => {
		expect(uiOf("onvisible")).toMatchObject({ type: "visible", opts: {} });
		expect(uiOf("onvisible.once")).toMatchObject({ type: "visible", opts: { once: true } });
		expect(uiOf("onvisible.delay").error).toMatch(/only \.once goes with onvisible/);
	});
	it("@modal", () => {
		expect(uiOf("@modal")).toEqual({ type: "modal" });
	});
});

describe(".window", () => {
	it("hears the whole window, and only the key it names", async () => {
		const { window, doc } = await run(`${HEAD}\tconst n = signal(0);\n\tconst close = () => n(n() + 1);\n}$\n[div = onkeydown.window.escape: runtime \${ close }$]x[end]\n[p]runtime \${ n() }$[end]`);
		window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "a" }));
		window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
		doc.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("2");
	});
	it("with limit, a burst of resizes runs it a few times", async () => {
		const { window, doc } = await run(`${HEAD}\tconst n = signal(0);\n\tconst measure = () => n(n() + 1);\n}$\n[div = onresize.window.limit.50: runtime \${ measure }$]x[end]\n[p]runtime \${ n() }$[end]`);
		for (let i = 0; i < 6; i++) window.dispatchEvent(new window.Event("resize"));
		await wait(100);
		const n = Number(doc.querySelector("p").textContent);
		expect(n).toBeGreaterThanOrEqual(1);
		expect(n).toBeLessThan(6);
	});
	it("in a live [for-each] row it is an error that says why", async () => {
		await expect(build(`${HEAD}\tconst items = signal(["a"]);\n\tconst f = () => {};\n}$\n[for-each = runtime \${ items() }$, as: "it"]\n[b = onkeydown.window.escape: runtime \${ f }$]x[end]\n[end:for-each]`)).rejects.toThrow(/\.window isn't supported inside a live \[for-each\]/);
	});
});

describe("onvisible", () => {
	const observers = (w) => {
		w.__io = [];
		w.IntersectionObserver = class {
			constructor(cb) { this.cb = cb; this.off = false; w.__io.push(this); }
			observe() {}
			disconnect() { this.off = true; }
		};
	};
	it("runs when the element comes into view, again each time", async () => {
		const { window, doc } = await run(`${HEAD}\tconst n = signal(0);\n\tconst seen = () => n(n() + 1);\n}$\n[div = onvisible: runtime \${ seen }$]x[end]\n[p]runtime \${ n() }$[end]`, {}, observers);
		const [io] = window.__io;
		io.cb([{ isIntersecting: false }]);
		io.cb([{ isIntersecting: true }]);
		io.cb([{ isIntersecting: true }]);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("2");
	});
	it(".once runs one time and stops watching; the handler gets the entry", async () => {
		const { window, doc } = await run(`${HEAD}\tconst got = signal("");\n\tconst seen = (entry) => got(entry.tag);\n}$\n[div = onvisible.once: runtime \${ seen }$]x[end]\n[p]runtime \${ got() }$[end]`, {}, observers);
		const [io] = window.__io;
		io.cb([{ isIntersecting: true, tag: "first" }, { isIntersecting: true, tag: "second" }]);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("first");
		expect(io.off).toBe(true);
	});
	it("works inside a live [for-each] row", async () => {
		const { window, doc } = await run(`${HEAD}\tconst items = signal(["a", "b"]);\n\tconst got = signal("");\n}$\n[for-each = runtime \${ items() }$, as: "it"]\n[i = onvisible.once: runtime \${ () => got(it) }$]x[end]\n[end:for-each]\n[p]runtime \${ got() }$[end]`, {}, observers);
		window.__io[1].cb([{ isIntersecting: true }]);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("b");
	});
	it("another modifier is a build error", async () => {
		await expect(build(`runtime \${ const f = () => {}; }$\n[div = onvisible.prevent: runtime \${ f }$]x[end]`)).rejects.toThrow(/only \.once goes with onvisible/);
	});
});

describe("@modal", () => {
	const dialogs = (w) => {
		w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
		w.HTMLDialogElement.prototype.close = function () {
			if (!this.hasAttribute("open")) return;
			this.removeAttribute("open");
			this.dispatchEvent(new w.Event("close"));
		};
	};
	it("opens and closes with the signal, and the signal follows the browser's close", async () => {
		const { window, doc } = await run(`${HEAD}\tconst open = signal(false);\n\tconst show = () => open(true);\n}$\n[dialog = @modal: runtime \${ open }$]Sure?[end]\n[button = onclick: runtime \${ show }$]Open[end]\n[p]runtime \${ String(open()) }$[end]`, {}, dialogs);
		const dialog = doc.querySelector("dialog");
		expect(dialog.open).toBe(false);
		doc.querySelector("button").click();
		await wait(5);
		expect(dialog.open).toBe(true);
		// the user presses Escape: the browser closes it
		dialog.close();
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("false");
		expect(dialog.open).toBe(false);
	});
	it("a signal that starts true opens when the page starts", async () => {
		const { doc } = await run(`${HEAD}\tconst open = signal(true);\n}$\n[dialog = arcm-modal: runtime \${ open }$]x[end]`, {}, dialogs);
		expect(doc.querySelector("dialog").open).toBe(true);
	});
	it("build errors: not a dialog, no runtime code, in a row", async () => {
		await expect(build(`${HEAD}\tconst o = signal(false);\n}$\n[div = @modal: runtime \${ o }$]x[end]`)).rejects.toThrow(/works on <dialog>/);
		await expect(build(`[dialog = @modal: "x"]x[end]`)).rejects.toThrow(/needs the signal as runtime code/);
		await expect(build(`${HEAD}\tconst items = signal(["a"]);\n\tconst o = signal(false);\n}$\n[for-each = runtime \${ items() }$, as: "it"]\n[dialog = @modal: runtime \${ o }$]x[end]\n[end:for-each]`)).rejects.toThrow(/@modal isn't supported inside a live \[for-each\]/);
	});
	it("a short name without a value says what to write", async () => {
		await expect(build(`[dialog = @modal]x[end]`)).rejects.toThrow(/@modal needs a value: @modal: runtime/);
	});
});

describe("mediaQuery", () => {
	const screens = (matches) => (w) => {
		w.__listeners = [];
		w.matchMedia = (query) => ({ matches, media: query, addEventListener: (_, f) => w.__listeners.push(f) });
	};
	it("is true or false for the window, and changes with it", async () => {
		const { window, doc } = await run(`runtime \${\n\timport { mediaQuery } from "arcmoon/reactive";\n\tconst narrow = mediaQuery("(max-width: 400px)");\n}$\n[nav = @hide: runtime \${ narrow() }$]menu[end]\n[p]runtime \${ String(narrow()) }$[end]`, {}, screens(true));
		expect(doc.querySelector("p").textContent).toBe("true");
		expect(doc.querySelector("nav").hidden).toBe(true);
		window.__listeners.forEach((f) => f({ matches: false }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("false");
		expect(doc.querySelector("nav").hidden).toBe(false);
	});
	it("decides how many items a live [for-each] shows", async () => {
		const { window, doc } = await run(`runtime \${\n\timport { signal, mediaQuery } from "arcmoon/reactive";\n\tconst narrow = mediaQuery("(max-width: 400px)");\n\tconst books = signal([1, 2, 3, 4, 5]);\n}$\n[for-each = runtime \${ books().slice(0, narrow() ? 2 : 5) }$, as: "b"]\n[i]runtime \${ b }$[end]\n[end:for-each]`, {}, screens(true));
		expect(doc.querySelectorAll("i").length).toBe(2);
		window.__listeners.forEach((f) => f({ matches: false }));
		await wait(5);
		expect(doc.querySelectorAll("i").length).toBe(5);
	});
	it("is false with no window, only reads, and wants a query", () => {
		const q = mediaQuery("(max-width: 400px)");
		expect(q()).toBe(false);
		expect(() => q(true)).toThrow(/read only/);
		expect(() => mediaQuery(5)).toThrow(/expected a media query/);
		expect(() => mediaQuery("  ")).toThrow(/empty text/);
	});
	it("it is in the list of arcmoon/reactive names", async () => {
		await expect(build(`runtime \${ import { mediaQueryy } from "arcmoon/reactive"; }$`)).rejects.toThrow(/did you mean "mediaQuery"/);
	});
});

// ###################
// Batch 3: key combos and .busy
// ###################
describe("key combos: the names", () => {
	it("letters, digits, symbols and modifier keys", () => {
		expect(uiOf("onkeydown.window.mod.k").opts).toEqual({ window: true, mods: { mod: true }, keys: ["k"] });
		expect(uiOf("onkeydown.window.slash").opts).toEqual({ window: true, keys: ["/"], sym: true, guard: true });
		expect(uiOf("onkeydown.k").opts).toEqual({ keys: ["k"], guard: true });
		expect(uiOf("onkeydown.5").opts).toEqual({ keys: ["5"], guard: true });
		expect(uiOf("onkeydown.ctrl.shift.s").opts).toEqual({ mods: { ctrl: true, shift: true }, keys: ["s"] });
		expect(uiOf("onkeydown.enter").opts).toEqual({ keys: ["Enter"] });
		expect(uiOf("onkeydown.j.k").opts.keys).toEqual(["j", "k"]);
		for (const [word, char] of [["comma", ","], ["period", "."], ["question", "?"], ["plus", "+"], ["minus", "-"]]) expect(uiOf(`onkeydown.${word}`).opts.keys).toEqual([char]);
	});
	it("a digit after delay or limit is still the wait", () => {
		expect(uiOf("oninput.delay.5").opts).toEqual({ delay: 5 });
		expect(uiOf("onkeydown.enter.limit.250").opts).toEqual({ keys: ["Enter"], limit: 250 });
		expect(uiOf("onkeydown.1.delay.20").opts).toMatchObject({ keys: ["1"], delay: 20 });
	});
	it("errors: modifier keys on a click, mod with ctrl or meta, and a typo warns with a hint", () => {
		expect(uiOf("onclick.ctrl").error).toMatch(/only works with onkeydown/);
		expect(uiOf("onclick.k").error).toMatch(/only works with onkeydown/);
		expect(uiOf("onkeydown.mod.ctrl.k").error).toMatch(/mod already means ctrl or meta/);
		expect(uiOf("onkeydown.ctlr.k").warnings[0]).toMatch(/did you mean "ctrl"/);
	});
	it("busy is a flag", () => {
		expect(uiOf("onclick.busy").opts).toEqual({ busy: true });
	});
});

describe("key combos: what runs", () => {
	const combo = async (prop, presses) => {
		const { window, doc } = await run(`${HEAD}\tconst n = signal(0);\n\tconst hit = () => n(n() + 1);\n}$\n[div = ${prop}: runtime \${ hit }$]x[end]\n[input !]\n[p]runtime \${ n() }$[end]`);
		for (const [who, key, init = {}] of presses) {
			const target = who === "window" ? window : who === "input" ? doc.querySelector("input") : doc.body;
			target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
		}
		await wait(5);
		return Number(doc.querySelector("p").textContent);
	};
	const W = "window";

	it("mod is Ctrl or Cmd, exactly one, and no other modifier", async () => {
		const prop = "onkeydown.window.mod.k";
		expect(await combo(prop, [[W, "k", { ctrlKey: true }]])).toBe(1);
		expect(await combo(prop, [[W, "k", { metaKey: true }]])).toBe(1);
		expect(await combo(prop, [[W, "K", { ctrlKey: true }]])).toBe(1);
		expect(await combo(prop, [[W, "k"]])).toBe(0);
		expect(await combo(prop, [[W, "k", { ctrlKey: true, metaKey: true }]])).toBe(0);
		expect(await combo(prop, [[W, "k", { ctrlKey: true, shiftKey: true }]])).toBe(0);
		expect(await combo(prop, [[W, "k", { ctrlKey: true, altKey: true }]])).toBe(0);
		expect(await combo(prop, [[W, "j", { ctrlKey: true }]])).toBe(0);
	});
	it("a plain letter does not run with ctrl, meta or alt held; shift is ignored", async () => {
		expect(await combo("onkeydown.window.k", [[W, "k"], [W, "K", { shiftKey: true }]])).toBe(2);
		expect(await combo("onkeydown.window.k", [[W, "k", { ctrlKey: true }], [W, "k", { metaKey: true }], [W, "k", { altKey: true }]])).toBe(0);
	});
	it("named keys ignore ctrl no more: enter is only Enter, ctrl.enter is Ctrl+Enter", async () => {
		expect(await combo("onkeydown.window.enter", [[W, "Enter"], [W, "Enter", { shiftKey: true }]])).toBe(2);
		expect(await combo("onkeydown.window.enter", [[W, "Enter", { ctrlKey: true }]])).toBe(0);
		expect(await combo("onkeydown.window.ctrl.enter", [[W, "Enter", { ctrlKey: true }]])).toBe(1);
		expect(await combo("onkeydown.window.ctrl.enter", [[W, "Enter"]])).toBe(0);
	});
	it("a shortcut does not run while typing in a field, but ctrl or named keys do", async () => {
		expect(await combo("onkeydown.window.slash", [["body", "/"], ["input", "/"]])).toBe(1);
		expect(await combo("onkeydown.window.k", [["input", "k"]])).toBe(0);
		expect(await combo("onkeydown.window.mod.k", [["input", "k", { ctrlKey: true }]])).toBe(1);
		expect(await combo("onkeydown.window.escape", [["input", "Escape"]])).toBe(1);
		expect(await combo("onkeydown.window.enter", [["input", "Enter"]])).toBe(1);
	});
	it("on the field itself the guard does not apply", async () => {
		const { window, doc } = await run(`${HEAD}\tconst n = signal(0);\n\tconst hit = () => n(n() + 1);\n}$\n[input = onkeydown.slash: runtime \${ hit }$ !]\n[p]runtime \${ n() }$[end]`);
		doc.querySelector("input").dispatchEvent(new window.KeyboardEvent("keydown", { key: "/", bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("1");
	});
	it("symbol keys: Shift is not checked, so mod.question works on a keyboard where ? needs Shift", async () => {
		expect(await combo("onkeydown.window.mod.question", [[W, "?", { ctrlKey: true, shiftKey: true }], [W, "?", { ctrlKey: true }]])).toBe(2);
		expect(await combo("onkeydown.window.mod.comma", [[W, ",", { metaKey: true }]])).toBe(1);
		expect(await combo("onkeydown.window.minus", [[W, "-"]])).toBe(1);
		// a letter still needs exact Shift
		expect(await combo("onkeydown.window.mod.k", [[W, "K", { ctrlKey: true, shiftKey: true }]])).toBe(0);
	});
	it("digits and several keys", async () => {
		expect(await combo("onkeydown.window.5", [[W, "5"], [W, "6"]])).toBe(1);
		expect(await combo("onkeydown.window.j.k", [[W, "j"], [W, "k"], [W, "l"]])).toBe(2);
	});
	it("with alt, a letter is also matched by its place on the keyboard (Option+K on a Mac types another character)", async () => {
		expect(await combo("onkeydown.window.alt.k", [[W, "˚", { altKey: true, code: "KeyK" }]])).toBe(1);
		expect(await combo("onkeydown.window.alt.k", [[W, "˚", { altKey: true, code: "KeyJ" }]])).toBe(0);
	});
});

describe(".busy", () => {
	const page = (tag, prop, extra = "") => `${HEAD}\tconst calls = signal(0);\n\tconst save = () => { calls(calls() + 1); return new Promise((r) => setTimeout(r, 40)); };\n\tconst plain = () => { calls(calls() + 1); };\n\tconst boom = () => { calls(calls() + 1); return new Promise((_, no) => setTimeout(() => no(new Error("boom")), 10)); };\n}$\n[${tag} = ${prop}${extra}]x[end]\n[p]runtime \${ calls() }$[end]`;
	const click = (window, el) => el.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));

	it("a button is disabled and marked while the promise is pending, then back to normal", async () => {
		const { window, doc } = await run(page("button", "onclick.busy: runtime \${ save }$"));
		const button = doc.querySelector("button");
		click(window, button);
		await wait(5);
		expect([button.disabled, button.getAttribute("aria-busy"), button.hasAttribute("data-busy")]).toEqual([true, "true", true]);
		await wait(70);
		expect([button.disabled, button.hasAttribute("aria-busy"), button.hasAttribute("data-busy")]).toEqual([false, false, false]);
		expect(doc.querySelector("p").textContent).toBe("1");
	});
	it("the same event is ignored while busy (an element that can't be disabled too)", async () => {
		const { window, doc } = await run(page("div", "onclick.busy: runtime \${ save }$"));
		const div = doc.querySelector("div");
		click(window, div);
		click(window, div);
		await wait(5);
		click(window, div);
		expect(div.getAttribute("aria-busy")).toBe("true");
		expect(div.disabled).toBeUndefined();
		await wait(70);
		click(window, div);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("2");
	});
	it("a handler that gives no promise changes nothing", async () => {
		const { window, doc } = await run(page("button", "onclick.busy: runtime \${ plain }$"));
		const button = doc.querySelector("button");
		click(window, button);
		await wait(5);
		expect([button.disabled, button.hasAttribute("aria-busy")]).toEqual([false, false]);
	});
	it("a button that was disabled stays disabled", async () => {
		const { window, doc } = await run(page("button", "disabled: true, onclick.busy: runtime \${ save }$"));
		const button = doc.querySelector("button");
		click(window, button);
		await wait(70);
		expect(button.disabled).toBe(true);
	});
	it("a form gets its submit buttons disabled, not its fields", async () => {
		const src = `${HEAD}\tconst save = () => new Promise((r) => setTimeout(r, 40));\n}$\n[form = onsubmit.prevent.busy: runtime \${ save }$][input = name: "a" !][button]Go[end][button = type: "button"]Other[end][end]`;
		const { window, doc } = await run(src);
		const form = doc.querySelector("form");
		form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
		await wait(5);
		const [go, other] = doc.querySelectorAll("button");
		expect([go.disabled, other.disabled, doc.querySelector("input").disabled, form.getAttribute("aria-busy")]).toEqual([true, false, false, "true"]);
		await wait(70);
		expect([go.disabled, form.hasAttribute("aria-busy")]).toEqual([false, false]);
	});
	it("works with other modifiers, and once", async () => {
		const { window, doc } = await run(page("button", "onclick.busy.once: runtime \${ save }$"));
		const button = doc.querySelector("button");
		click(window, button);
		await wait(70);
		click(window, button);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("1");
	});
});

describe(".busy and a failing promise (own process: an unhandled rejection is the point)", () => {
	it("ends the busy state and the error is still reported", async () => {
		const { spawnSync } = await import("node:child_process");
		const script = `
			import { on } from ${JSON.stringify(new URL("../runtime/ui.js", import.meta.url).href)};
			const attrs = new Map();
			let listener;
			const el = { tagName: "DIV", addEventListener: (_, f) => (listener = f), setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), contains: () => true };
			process.on("unhandledRejection", (reason) => { console.log(JSON.stringify({ reported: reason.message, busyAtReport: attrs.has("aria-busy") })); process.exit(0); });
			on(el, "click", { busy: true }, () => () => Promise.reject(new Error("boom")));
			listener({});
			console.log(JSON.stringify({ busyNow: attrs.has("aria-busy") }));
			setTimeout(() => { console.log("no report"); process.exit(2); }, 500);
		`;
		const r = spawnSync("node", ["--input-type=module", "-e", script], { encoding: "utf8" });
		const lines = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
		expect(lines[0]).toEqual({ busyNow: true });
		expect(lines[1]).toEqual({ reported: "boom", busyAtReport: false });
	});
});

describe("resource in a page", () => {
	const answer = (body, status = 200, statusText = "OK") => (w) => {
		w.fetch = async () => ({ ok: status < 300, status, statusText, text: async () => JSON.stringify(body) });
	};
	const SRC = `runtime \${\n\timport { resource } from "arcmoon/reactive";\n\tconst book = resource("/api/book");\n}$\n[p = @hide: runtime \${ !book.loading() }$]Loading[end]\n[p = @hide: runtime \${ !book.error() }$]Failed: runtime \${ book.error()?.message }$[end]\n[h1]runtime \${ book.data()?.title ?? "" }$[end]`;
	it("shows loading, then the data", async () => {
		const { doc } = await run(SRC, {}, answer({ title: "Git tips" }));
		await wait(20);
		const [loading, failed] = doc.querySelectorAll("p");
		expect(doc.querySelector("h1").textContent).toBe("Git tips");
		expect([loading.hidden, failed.hidden]).toEqual([true, true]);
	});
	it("shows the error", async () => {
		const { doc } = await run(SRC, {}, answer({}, 404, "Not Found"));
		await wait(20);
		const [loading, failed] = doc.querySelectorAll("p");
		expect([loading.hidden, failed.hidden]).toEqual([true, false]);
		expect(failed.textContent).toBe("Failed: 404 Not Found");
	});
	it("a bad import name suggests resource", async () => {
		await expect(build(`runtime \${ import { resorce } from "arcmoon/reactive"; }$`)).rejects.toThrow(/did you mean "resource"/);
	});
});

// ###################
// Batch 4: @bind lists, @bind.trim / .lazy, @autosize
// ###################
describe("@bind lists: checkbox groups and select multiple", () => {
	const tick = (window, el, checked) => {
		el.checked = checked;
		el.dispatchEvent(new window.Event("change", { bubbles: true }));
	};
	const GROUP = `${HEAD}\tconst tags = signal(["css"]);\n\tconst set = () => tags(["js", "html"]);\n}$\n[input = type: "checkbox", value: "css", @bind: runtime \${ tags }$ !]\n[input = type: "checkbox", value: "js", @bind: runtime \${ tags }$ !]\n[input = type: "checkbox", value: "html", @bind: runtime \${ tags }$ !]\n[button = onclick: runtime \${ set }$]set[end]\n[p]runtime \${ tags().join(",") }$[end]`;

	it("a checkbox with a value shows if its value is in the list; ticking adds, unticking removes", async () => {
		const { window, doc } = await run(GROUP);
		const [css, js, html] = doc.querySelectorAll("input");
		expect([css.checked, js.checked, html.checked]).toEqual([true, false, false]);
		tick(window, js, true);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("css,js");
		tick(window, css, false);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("js");
		tick(window, html, true);
		tick(window, js, false);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("html");
	});
	it("changing the list from code updates the boxes", async () => {
		const { window, doc } = await run(GROUP);
		doc.querySelector("button").dispatchEvent(new window.Event("click", { bubbles: true }));
		await wait(5);
		const [css, js, html] = doc.querySelectorAll("input");
		expect([css.checked, js.checked, html.checked]).toEqual([false, true, true]);
	});
	it("the signal gets a new list; the old one is not changed", async () => {
		const src = `${HEAD}\tconst tags = signal([]);\n\tconst first = tags();\n\tconst same = () => first.length;\n}$\n[input = type: "checkbox", value: "a", @bind: runtime \${ tags }$ !]\n[p]runtime \${ same() + ":" + tags().length }$[end]`;
		const { window, doc } = await run(src);
		tick(window, doc.querySelector("input"), true);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("0:1");
	});
	it("values are compared as text, and what is added is text", async () => {
		const src = `${HEAD}\tconst nums = signal([1]);\n}$\n[input = type: "checkbox", value: "1", @bind: runtime \${ nums }$ !]\n[input = type: "checkbox", value: "2", @bind: runtime \${ nums }$ !]\n[p]runtime \${ JSON.stringify(nums()) }$[end]`;
		const { window, doc } = await run(src);
		const [one, two] = doc.querySelectorAll("input");
		expect(one.checked).toBe(true);
		tick(window, two, true);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe('[1,"2"]');
		tick(window, one, false);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe('["2"]');
	});
	it("a checkbox without a value is still true or false", async () => {
		const { window, doc } = await run(`${HEAD}\tconst on = signal(false);\n}$\n[input = type: "checkbox", @bind: runtime \${ on }$ !]\n[p]runtime \${ String(on()) }$[end]`);
		tick(window, doc.querySelector("input"), true);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("true");
	});
	it("select multiple holds the chosen values", async () => {
		const src = `${HEAD}\tconst tags = signal(["js"]);\n\tconst set = () => tags(["css", "html"]);\n}$\n[select = multiple: true, @bind: runtime \${ tags }$][option = value: "css"]CSS[end][option = value: "js"]JS[end][option = value: "html"]HTML[end][end]\n[button = onclick: runtime \${ set }$]set[end]\n[p]runtime \${ tags().join(",") }$[end]`;
		const { window, doc } = await run(src);
		const options = [...doc.querySelectorAll("option")];
		expect(options.map((o) => o.selected)).toEqual([false, true, false]);
		options[0].selected = true;
		doc.querySelector("select").dispatchEvent(new window.Event("change", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("css,js");
		doc.querySelector("button").dispatchEvent(new window.Event("click", { bubbles: true }));
		await wait(5);
		expect(options.map((o) => o.selected)).toEqual([true, false, true]);
	});
	it("a signal that does not hold a list is an error that says so", async () => {
		const src = `${HEAD}\tconst on = signal(false);\n}$\n[input = type: "checkbox", value: "a", @bind: runtime \${ on }$ !]`;
		const shown = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			await run(src);
			expect(shown.mock.calls.flat().join("|")).toMatch(/needs a signal that holds a list, like signal\(\[\]\)/);
		} finally {
			shown.mockRestore();
		}
	});
	it("a group checkbox needs its value as text; select multiple is no longer an error", async () => {
		await expect(build(`${HEAD}\tconst t = signal([]);\n\tconst v = signal("a");\n}$\n[input = type: "checkbox", value: runtime \${ v() }$, @bind: runtime \${ t }$ !]`)).rejects.toThrow(/value written as text/);
		await expect(build(`${HEAD}\tconst t = signal([]);\n}$\n[select = multiple: true, @bind: runtime \${ t }$][option = value: "a"]A[end][end]`)).resolves.toContain("<select");
	});
	it("not inside a live for-each row (same as @bind)", async () => {
		await expect(build(`${HEAD}\tconst t = signal([]);\n\tconst rows = signal([1]);\n}$\n[for-each = runtime \${ rows() }$, as: "r"][input = type: "checkbox", value: "a", @bind: runtime \${ t }$ !][end:for-each]`)).rejects.toThrow(/isn't supported inside a live \[for-each\]/);
	});
});

describe("@bind.trim and @bind.lazy", () => {
	const type = (window, el, text, event = "input") => {
		el.value = text;
		el.dispatchEvent(new window.Event(event, { bubbles: true }));
	};
	const TRIM = `${HEAD}\tconst name = signal("");\n\tconst from = () => name("  code  ");\n}$\n[input = @bind.trim: runtime \${ name }$ !]\n[button = onclick: runtime \${ from }$]set[end]\n[p]runtime \${ "[" + name() + "]" }$[end]`;

	it("trim: the signal gets trimmed text, the field is left alone while typing", async () => {
		const { window, doc } = await run(TRIM);
		const input = doc.querySelector("input");
		type(window, input, "John ");
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("[John]");
		expect(input.value).toBe("John ");
		type(window, input, "John S");
		await wait(5);
		expect(input.value).toBe("John S");
		expect(doc.querySelector("p").textContent).toBe("[John S]");
	});
	it("trim: the field is trimmed when the user leaves it", async () => {
		const { window, doc } = await run(TRIM);
		const input = doc.querySelector("input");
		type(window, input, "  Omar  ");
		await wait(5);
		expect(input.value).toBe("  Omar  ");
		input.dispatchEvent(new window.Event("change", { bubbles: true }));
		expect(input.value).toBe("Omar");
		expect(doc.querySelector("p").textContent).toBe("[Omar]");
	});
	it("trim: a value set from code is shown as it is", async () => {
		const { window, doc } = await run(TRIM);
		doc.querySelector("button").dispatchEvent(new window.Event("click", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("input").value).toBe("  code  ");
	});
	it("lazy: the signal changes on change, not on every key", async () => {
		const { window, doc } = await run(`${HEAD}\tconst name = signal("");\n}$\n[input = @bind.lazy: runtime \${ name }$ !]\n[p]runtime \${ "[" + name() + "]" }$[end]`);
		const input = doc.querySelector("input");
		type(window, input, "Amal");
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("[]");
		input.dispatchEvent(new window.Event("change", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("[Amal]");
	});
	it("lazy on a range, and both together", async () => {
		const { window, doc } = await run(`${HEAD}\tconst v = signal(1);\n\tconst name = signal("");\n}$\n[input = type: "range", @bind.lazy: runtime \${ v }$ !]\n[input = @bind.trim.lazy: runtime \${ name }$ !]\n[p]runtime \${ v() + "|" + name() }$[end]`);
		const [range, text] = doc.querySelectorAll("input");
		type(window, range, "7");
		type(window, text, " x ");
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("1|");
		range.dispatchEvent(new window.Event("change"));
		text.dispatchEvent(new window.Event("change"));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("7|x");
	});
	it("the long names work", async () => {
		const { doc } = await run(`${HEAD}\tconst a = signal("");\n}$\n[input = arcm-bind.trim: runtime \${ a }$ !]`);
		expect(doc.querySelector("input")).not.toBeNull();
	});
	it("errors say where the modifier does not work", async () => {
		await expect(build(`${HEAD}\tconst a = signal(false);\n}$\n[input = type: "checkbox", @bind.lazy: runtime \${ a }$ !]`)).rejects.toThrow(/\.lazy works on text fields, number and range, not <input type="checkbox">/);
		await expect(build(`${HEAD}\tconst a = signal("");\n}$\n[select = @bind.trim: runtime \${ a }$][option = value: "a"]A[end][end]`)).rejects.toThrow(/\.trim works on text fields.*not <select>/);
		await expect(build(`${HEAD}\tconst a = signal(0);\n}$\n[input = type: "number", @bind.trim: runtime \${ a }$ !]`)).rejects.toThrow(/\.trim works on text fields/);
		await expect(build(`[input = @bind.trim: "x" !]`)).rejects.toThrow(/needs the signal as runtime code/);
		await expect(build(`[input = @bind.trim !]`)).rejects.toThrow(/@bind.trim needs a value/);
	});
	it("an unknown modifier warns with a hint", async () => {
		const warnings = [];
		await build(`${HEAD}\tconst a = signal("");\n}$\n[input = @bind.trmi: runtime \${ a }$ !]`, { onWarning: (w) => warnings.push(w.message) });
		expect(warnings.join("\n")).toMatch(/\.trmi is not a @bind modifier \(did you mean \.trim\?\)/);
	});
	it("uiOf reads the modifiers", () => {
		expect(uiOf("@bind.trim.lazy")).toMatchObject({ type: "bind", opts: { trim: true, lazy: true } });
		expect(uiOf("@bind")).toMatchObject({ type: "bind", opts: {} });
		expect(uiOf("@bind.").error).toMatch(/modifier name is missing/);
	});
});

describe("@autosize", () => {
	// jsdom has no layout, so a textarea gets fake sizes: the text's lines times 20
	const layout = (window) => {
		const proto = window.HTMLTextAreaElement.prototype;
		const lines = (el) => Math.max(el.rows || 1, el.value.split("\n").length) * 20;
		Object.defineProperty(proto, "scrollHeight", { configurable: true, get() { return lines(this); } });
		Object.defineProperty(proto, "clientHeight", { configurable: true, get() { return this.__max ? Math.min(lines(this), this.__max) : lines(this); } });
		Object.defineProperty(proto, "offsetHeight", { configurable: true, get() { return this.clientHeight; } });
		// like a browser: an element that is not in the page has no boxes
		proto.getClientRects = function () { return this.isConnected ? [{}] : []; };
	};
	const SRC = `[textarea = rows: 2, @autosize][end]`;

	it("fits when the page loads (rows is the smallest), and when the user types", async () => {
		const { window, doc } = await run(SRC, {}, layout);
		const box = doc.querySelector("textarea");
		expect(box.style.height).toBe("40px");
		expect(box.style.resize).toBe("none");
		box.value = "a\nb\nc\nd";
		box.dispatchEvent(new window.Event("input", { bubbles: true }));
		expect(box.style.height).toBe("80px");
		box.value = "a";
		box.dispatchEvent(new window.Event("input", { bubbles: true }));
		expect(box.style.height).toBe("40px");
	});
	it("fits when @bind sets the value from code", async () => {
		const { window, doc } = await run(`${HEAD}\tconst text = signal("");\n\tconst fill = () => text("1\\n2\\n3\\n4\\n5");\n}$\n[textarea = rows: 2, @autosize, @bind: runtime \${ text }$][end]\n[button = onclick: runtime \${ fill }$]fill[end]`, {}, layout);
		doc.querySelector("button").dispatchEvent(new window.Event("click", { bubbles: true }));
		await wait(5);
		expect(doc.querySelector("textarea").style.height).toBe("100px");
	});
	it("a hidden box is not measured", async () => {
		const { window, doc } = await run(SRC, {}, (w) => {
			layout(w);
			w.HTMLTextAreaElement.prototype.getClientRects = () => [];
		});
		expect(doc.querySelector("textarea").style.height).toBe("");
	});
	it("a max-height gives a scrollbar", async () => {
		const { window, doc } = await run(SRC, {}, (w) => {
			layout(w);
			Object.defineProperty(w.HTMLTextAreaElement.prototype, "__max", { configurable: true, value: 60 });
		});
		const box = doc.querySelector("textarea");
		box.value = "1\n2\n3\n4\n5";
		box.dispatchEvent(new window.Event("input", { bubbles: true }));
		expect(box.style.overflowY).toBe("auto");
	});
	it("the long name, @autosize: true and false", async () => {
		const html = await build(`[textarea = arcm-autosize][end]`);
		expect(html).toContain("autosize");
		expect(await build(`[textarea = @autosize: true][end]`)).toContain("autosize");
		expect(await build(`[textarea = @autosize: false][end]`)).not.toContain("autosize");
	});
	it("works in a live for-each row", async () => {
		const { doc } = await run(`${HEAD}\tconst rows = signal([1, 2]);\n}$\n[for-each = runtime \${ rows() }$, as: "r"][textarea = rows: 2, @autosize][end][end:for-each]`, {}, layout);
		// a row is built before it is in the page, so it fits when the browser gives it a width (ResizeObserver, not in jsdom)
		const boxes = [...doc.querySelectorAll("textarea")];
		expect(boxes.map((b) => b.style.resize)).toEqual(["none", "none"]);
	});
	it("errors: wrong tag, and a value other than true", async () => {
		await expect(build(`[div = @autosize][end]`)).rejects.toThrow(/@autosize works on <textarea>, not <div>/);
		await expect(build(`[textarea = @autosize: "yes"][end]`)).rejects.toThrow(/@autosize needs no value/);
		await expect(build(`${HEAD}\tconst a = signal(true);\n}$\n[textarea = @autosize: runtime \${ a() }$][end]`)).rejects.toThrow(/@autosize needs no value/);
	});
	it("a page without it ships none of the code", async () => {
		expect(await build(`[textarea = rows: 2][end]`)).not.toContain("arcm:value");
	});
});

// ###################
// Batch 5: @print
// ###################
describe("@print", () => {
	// jsdom has no print: count the calls, and let a test close the dialog with afterprint
	const printer = (calls) => (w) => {
		w.print = () => calls.push([...w.document.querySelectorAll("[data-arcm-print-off]")].map((el) => el.id || el.tagName.toLowerCase()));
	};
	const PAGE = `[div = id: "page"]
[nav = id: "menu"]menu[end]
[main = id: "main"]
[h1 = id: "title"]Shop[end]
[section = id: "invoice"][p = id: "line"]Line 1[end][end]
[aside = id: "ads"]ads[end]
[end]
[footer = id: "foot"]foot[end]
[end]
[button = id: "go", @print: "#invoice"]Print[end]
[button = id: "all", @print]Print all[end]`;
	const click = (window, el) => {
		const e = new window.Event("click", { bubbles: true, cancelable: true });
		el.dispatchEvent(e);
		return e;
	};

	it("no value prints the whole page, and hides nothing", async () => {
		const calls = [];
		const { window, doc } = await run(PAGE, {}, printer(calls));
		click(window, doc.getElementById("all"));
		expect(calls).toEqual([[]]);
		expect(doc.querySelector("[data-arcm-print-off]")).toBeNull();
	});
	it("a selector prints only that part: the rest is hidden for the print, then shown again", async () => {
		const calls = [];
		const { window, doc } = await run(PAGE, {}, printer(calls));
		click(window, doc.getElementById("go"));
		expect(calls).toHaveLength(1);
		// the siblings along the way up: title and ads (inside main), menu and foot (inside page), the two buttons (inside body); not the part, its ancestors or its content
		expect(calls[0].sort()).toEqual(["ads", "all", "foot", "go", "menu", "title"].sort());
		const style = doc.head.querySelector('style[media="print"]');
		expect(style.textContent).toContain("[data-arcm-print-off]");
		expect(doc.getElementById("line").hasAttribute("data-arcm-print-off")).toBe(false);
		window.dispatchEvent(new window.Event("afterprint"));
		expect(doc.querySelector("[data-arcm-print-off]")).toBeNull();
		expect(doc.head.querySelector('style[media="print"]')).toBeNull();
	});
	it("print again, also before the first dialog closed: nothing is left behind", async () => {
		const calls = [];
		const { window, doc } = await run(PAGE, {}, printer(calls));
		click(window, doc.getElementById("go"));
		click(window, doc.getElementById("go"));
		expect(calls[1].sort()).toEqual(calls[0].sort());
		expect(doc.head.querySelectorAll('style[media="print"]')).toHaveLength(1);
		window.dispatchEvent(new window.Event("afterprint"));
		expect(doc.querySelector("[data-arcm-print-off]")).toBeNull();
		expect(doc.head.querySelector('style[media="print"]')).toBeNull();
	});
	it("form values and the part's own content are not touched", async () => {
		const calls = [];
		const { window, doc } = await run(`[section = id: "invoice"][input = id: "name" !][end]\n[button = @print: "#invoice"]P[end]`, {}, printer(calls));
		doc.getElementById("name").value = "Amal";
		click(window, doc.querySelector("button"));
		expect(doc.getElementById("name").value).toBe("Amal");
		expect(doc.getElementById("invoice").hasAttribute("data-arcm-print-off")).toBe(false);
	});
	it("nothing matches, or a bad selector: an error that names it, and nothing is hidden", async () => {
		const calls = [];
		const errors = [];
		const { window, doc } = await run(`[button = @print: "#nope"]A[end][button = @print: "##"]B[end]`, {}, (w) => {
			printer(calls)(w);
			w.addEventListener("error", (e) => errors.push(e.error?.message ?? e.message));
		});
		const [none, bad] = doc.querySelectorAll("button");
		click(window, none);
		click(window, bad);
		expect(errors.join("|")).toMatch(/@print: nothing matches "#nope"/);
		expect(errors.join("|")).toMatch(/@print: "##" is not a valid selector/);
		expect(calls).toEqual([]);
	});
	it("on a link the click does not follow the href", async () => {
		const calls = [];
		const { window, doc } = await run(`[a = href: "/x", @print]Print[end]\n[button = @print]P[end]`, {}, printer(calls));
		expect(click(window, doc.querySelector("a")).defaultPrevented).toBe(true);
		expect(click(window, doc.querySelector("button")).defaultPrevented).toBe(false);
	});
	it("works in a live for-each row, on any element, with the long name and @print: true", async () => {
		const calls = [];
		const { window, doc } = await run(`${HEAD}\tconst rows = signal([1, 2]);\n}$\n[for-each = runtime \${ rows() }$, as: "r"][div = class: "row", @print][end][end:for-each]\n[span = arcm-print]a[end]\n[b = @print: true]b[end]`, {}, printer(calls));
		for (const el of doc.querySelectorAll(".row, span, b")) click(window, el);
		expect(calls).toHaveLength(4);
	});
	it("@print: false is no @print, and a page without it ships none of the code", async () => {
		expect(await build(`[button = @print: false]x[end]`)).not.toContain("afterprint");
		expect(await build(`[button]x[end]`)).not.toContain("afterprint");
		expect(await build(`[button = @print]x[end]`)).toContain("afterprint");
	});
	it("errors: runtime code as the value, an empty selector, written twice", async () => {
		await expect(build(`${HEAD}\tconst s = signal("#a");\n}$\n[button = @print: runtime \${ s() }$]x[end]`)).rejects.toThrow(/@print takes a selector as text/);
		await expect(build(`[button = @print: ""]x[end]`)).rejects.toThrow(/@print needs a selector/);
		await expect(build(`[button = @print, @print]x[end]`)).rejects.toThrow(/written twice/);
		await expect(build(`[button = @print: 5]x[end]`)).rejects.toThrow(/@print takes a selector as text/);
	});
});

// ###################
// Batch 6: files
// ###################
describe("@bind on a file field and @drop", () => {
	// jsdom can't choose files, so the field gets a files property we control, and a DataTransfer
	const stub = (w) => {
		w.DataTransfer = class {
			constructor() {
				this.list = [];
				this.items = { add: (f) => this.list.push(f) };
			}
			get files() {
				return this.list;
			}
		};
	};
	const fileField = (input) => {
		const state = { files: [], cleared: 0, set: 0 };
		Object.defineProperty(input, "files", { configurable: true, get: () => state.files, set: (v) => { state.set++; state.files = Array.from(v); } });
		Object.defineProperty(input, "value", { configurable: true, get: () => (state.files.length ? "C:\\fakepath\\" + state.files[0].name : ""), set: (v) => { if (v === "") { state.cleared++; state.files = []; } } });
		return state;
	};
	const file = (window, name) => new window.File(["x"], name);
	const choose = (window, input, state, ...files) => {
		state.files = files;
		input.dispatchEvent(new window.Event("change", { bubbles: true }));
	};
	const FIELD = `${HEAD}\tconst files = signal([]);\n\tconst clear = () => files([]);\n\tconst names = () => files().map((f) => f.name).join(",");\n}$\n[input = type: "file", multiple: true, @bind: runtime \${ files }$ !]\n[button = onclick: runtime \${ clear }$]clear[end]\n[p]runtime \${ names() }$[end]`;

	it("the signal gets the chosen files as a list; the field is not rewritten", async () => {
		const { window, doc } = await run(FIELD, {}, stub);
		const input = doc.querySelector("input");
		const state = fileField(input);
		choose(window, input, state, file(window, "a.png"), file(window, "b.png"));
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("a.png,b.png");
		expect(state.set).toBe(0);
		expect(state.cleared).toBe(0);
	});
	it("[] from code clears the field", async () => {
		const { window, doc } = await run(FIELD, {}, stub);
		const input = doc.querySelector("input");
		const state = fileField(input);
		choose(window, input, state, file(window, "a.png"));
		await wait(5);
		doc.querySelector("button").dispatchEvent(new window.Event("click", { bubbles: true }));
		await wait(5);
		expect(state.cleared).toBe(1);
		expect(input.files).toEqual([]);
		expect(doc.querySelector("p").textContent).toBe("");
	});
	it("a list with files set from code goes into the field", async () => {
		const { window, doc } = await run(`${HEAD}\tconst files = signal([]);\n\tconst put = (f) => files([f]);\n\twindow.put = put;\n}$\n[input = type: "file", @bind: runtime \${ files }$ !]`, {}, stub);
		const input = doc.querySelector("input");
		const state = fileField(input);
		const f = file(window, "set.png");
		window.put(f);
		await wait(5);
		expect(state.files).toEqual([f]);
	});
	it("a signal that does not hold a list is an error that says so", async () => {
		const shown = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			await run(`${HEAD}\tconst one = signal(null);\n}$\n[input = type: "file", @bind: runtime \${ one }$ !]`);
			expect(shown.mock.calls.flat().join("|")).toMatch(/a file field needs a signal that holds a list, like signal\(\[\]\)/);
		} finally {
			shown.mockRestore();
		}
	});
	it("@bind.trim and @bind.lazy on a file field are errors", async () => {
		await expect(build(`${HEAD}\tconst f = signal([]);\n}$\n[input = type: "file", @bind.trim: runtime \${ f }$ !]`)).rejects.toThrow(/\.trim works on text fields.*type="file"/);
		await expect(build(`${HEAD}\tconst f = signal([]);\n}$\n[input = type: "file", @bind.lazy: runtime \${ f }$ !]`)).rejects.toThrow(/\.lazy works on text fields/);
	});

	const drag = (window, el, type, data) => {
		const e = new window.Event(type, { bubbles: true, cancelable: true });
		Object.defineProperty(e, "dataTransfer", { value: data });
		el.dispatchEvent(e);
		return e;
	};
	const ZONE = `${HEAD}\tconst files = signal([]);\n\tconst names = () => files().map((f) => f.name).join(",");\n}$\n[div = id: "zone", @drop: runtime \${ files }$][span = id: "child"]x[end][end]\n[input = type: "file", id: "field", @bind: runtime \${ files }$ !]\n[p]runtime \${ names() }$[end]`;

	it("dropped files replace the list; the browser does not open them", async () => {
		const { window, doc } = await run(ZONE, {}, stub);
		const zone = doc.getElementById("zone");
		const a = file(window, "a.txt");
		const b = file(window, "b.txt");
		const types = ["Files"];
		expect(drag(window, zone, "dragover", { types }).defaultPrevented).toBe(true);
		expect(drag(window, zone, "drop", { types, files: [a, b] }).defaultPrevented).toBe(true);
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("a.txt,b.txt");
		drag(window, zone, "drop", { types, files: [file(window, "c.txt")] });
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("c.txt");
	});
	it("data-over comes with the drag and goes with it, and does not flicker over a child", async () => {
		const { window, doc } = await run(ZONE, {}, stub);
		const zone = doc.getElementById("zone");
		const child = doc.getElementById("child");
		const types = ["Files"];
		const over = () => zone.hasAttribute("data-over");
		drag(window, zone, "dragenter", { types });
		expect(over()).toBe(true);
		drag(window, child, "dragenter", { types });
		drag(window, zone, "dragleave", { types });
		expect(over()).toBe(true);
		drag(window, child, "dragleave", { types });
		expect(over()).toBe(false);
		drag(window, zone, "dragenter", { types });
		drag(window, zone, "drop", { types, files: [] });
		expect(over()).toBe(false);
	});
	it("text and links are left to the browser", async () => {
		const { window, doc } = await run(ZONE, {}, stub);
		const zone = doc.getElementById("zone");
		const types = ["text/plain"];
		expect(drag(window, zone, "dragenter", { types }).defaultPrevented).toBe(false);
		expect(drag(window, zone, "dragover", { types }).defaultPrevented).toBe(false);
		expect(drag(window, zone, "drop", { types, files: [] }).defaultPrevented).toBe(false);
		expect(zone.hasAttribute("data-over")).toBe(false);
	});
	it("a signal shared with a file field fills the field too", async () => {
		const { window, doc } = await run(ZONE, {}, stub);
		const state = fileField(doc.getElementById("field"));
		const a = file(window, "a.txt");
		drag(window, doc.getElementById("zone"), "drop", { types: ["Files"], files: [a] });
		await wait(5);
		expect(state.files).toEqual([a]);
	});
	it("works in a live for-each row, with the long name", async () => {
		const { window, doc } = await run(`${HEAD}\tconst files = signal([]);\n\tconst rows = signal([1, 2]);\n\tconst n = () => files().length;\n}$\n[for-each = runtime \${ rows() }$, as: "r"][div = class: "row", @drop: runtime \${ files }$]x[end][end:for-each]\n[div = id: "long", arcm-drop: runtime \${ files }$]y[end]\n[p]runtime \${ n() }$[end]`, {}, stub);
		drag(window, doc.querySelectorAll(".row")[1], "drop", { types: ["Files"], files: [file(window, "a")] });
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("1");
		drag(window, doc.getElementById("long"), "drop", { types: ["Files"], files: [file(window, "a"), file(window, "b")] });
		await wait(5);
		expect(doc.querySelector("p").textContent).toBe("2");
	});
	it("errors: no signal, runtime code that is not a signal, no value; a page without it has none of the code", async () => {
		await expect(build(`[div = @drop: "files"]x[end]`)).rejects.toThrow(/@drop needs the signal as runtime code/);
		await expect(build(`[div = @drop]x[end]`)).rejects.toThrow(/@drop needs a value: @drop: runtime/);
		expect(await build(`[div]x[end]`)).not.toContain("data-over");
		const shown = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			await run(`${HEAD}\tconst one = signal(null);\n}$\n[div = @drop: runtime \${ one }$]x[end]`);
			expect(shown.mock.calls.flat().join("|")).toMatch(/@drop needs a signal that holds a list/);
		} finally {
			shown.mockRestore();
		}
	});
});
