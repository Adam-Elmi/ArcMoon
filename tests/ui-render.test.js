// @vitest-environment jsdom
// ###################
// The UI props in the browser compiler: render() runs them in the visitor's window
// ###################

import { describe, it, expect, afterEach } from "vitest";
import { compileInWorker } from "../browser/compile.js";
import ArcMoon from "../browser/index.js";

const toModuleURL = (code) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const fakeWorker = () => {
	const listeners = new Set();
	return {
		addEventListener: (_, f) => listeners.add(f),
		removeEventListener: (_, f) => listeners.delete(f),
		postMessage: async ({ id, request }) => {
			let data;
			try {
				data = structuredClone({ id, ok: true, result: await compileInWorker(request, { toModuleURL }) });
			} catch (err) {
				data = { id, ok: false, error: { name: err.name, message: err.message } };
			}
			listeners.forEach((f) => f({ data }));
		}
	};
};
const mount = async (src) => {
	const host = document.createElement("div");
	host.append(await new ArcMoon({ worker: fakeWorker(), toModuleURL, src }).render());
	document.body.append(host);
	await new Promise((r) => setTimeout(r, 50));
	return host;
};

afterEach(() => {
	document.body.innerHTML = "";
});

describe("UI props in render()", () => {
	it("class.name, an event modifier, @bind and @hide work", async () => {
		const host = await mount(`runtime \${
	import { signal } from "arcmoon/reactive";
	const name = signal("Adam");
	const hits = signal(0);
	const on = signal(true);
	const hit = () => hits(hits() + 1);
}$
[input = @bind: runtime \${ name }$, onkeydown.enter: runtime \${ hit }$ !]
[li = class.active: runtime \${ on() }$]x[end]
[p = @hide: runtime \${ !on() }$]runtime \${ name() + hits() }$[end]`);
		const input = host.querySelector("input");
		expect(input.value).toBe("Adam");
		expect(host.querySelector("li").classList.contains("active")).toBe(true);
		input.value = "Omar";
		input.dispatchEvent(new window.Event("input", { bubbles: true }));
		input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "a", bubbles: true }));
		await new Promise((r) => setTimeout(r, 10));
		expect(host.querySelector("p").textContent).toBe("Omar1");
	});

	it("mediaQuery, .window and @modal work too", async () => {
		const listeners = [];
		window.matchMedia = (query) => ({ matches: true, media: query, addEventListener: (_, f) => listeners.push(f) });
		window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
		window.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); this.dispatchEvent(new window.Event("close")); };
		const host = await mount(`runtime \${
	import { signal, mediaQuery } from "arcmoon/reactive";
	const narrow = mediaQuery("(max-width: 400px)");
	const open = signal(true);
	const close = () => open(false);
}$
[nav = @hide: runtime \${ narrow() }$]menu[end]
[dialog = @modal: runtime \${ open }$, onkeydown.window.escape: runtime \${ close }$]x[end]`);
		expect(host.querySelector("nav").hidden).toBe(true);
		expect(host.querySelector("dialog").open).toBe(true);
		window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
		await new Promise((r) => setTimeout(r, 10));
		expect(host.querySelector("dialog").open).toBe(false);
	});

	it("resource works too", async () => {
		window.fetch = async () => ({ ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify({ title: "Git tips" }) });
		const host = await mount(`runtime \${
	import { resource } from "arcmoon/reactive";
	const book = resource("/api/book");
}$
[h1]runtime \${ book.data()?.title ?? "" }$[end]`);
		await new Promise((r) => setTimeout(r, 20));
		expect(host.querySelector("h1").textContent).toBe("Git tips");
	});

	it("@bind lists, @bind.trim and @autosize work too", async () => {
		const host = await mount(`runtime \${
	import { signal } from "arcmoon/reactive";
	const tags = signal(["css"]);
	const name = signal("");
}$
[input = type: "checkbox", value: "css", @bind: runtime \${ tags }$ !]
[input = type: "checkbox", value: "js", @bind: runtime \${ tags }$ !]
[input = @bind.trim: runtime \${ name }$ !]
[textarea = @autosize][end]
[p]runtime \${ tags().join(",") + "|" + name() }$[end]`);
		const [css, js, text] = host.querySelectorAll("input");
		expect(css.checked).toBe(true);
		js.checked = true;
		js.dispatchEvent(new window.Event("change", { bubbles: true }));
		text.value = " Amal ";
		text.dispatchEvent(new window.Event("input", { bubbles: true }));
		await new Promise((r) => setTimeout(r, 10));
		expect(host.querySelector("p").textContent).toBe("css,js|Amal");
		expect(host.querySelector("textarea").style.resize).toBe("none");
	});

	it("@print works too", async () => {
		const printed = [];
		window.print = () => printed.push(true);
		const host = await mount(`[div = id: "a"]a[end][div = id: "b"]b[end][button = @print: "#a"]P[end]`);
		host.querySelector("button").click();
		expect(printed).toHaveLength(1);
		expect(host.querySelector("#b").hasAttribute("data-arcm-print-off")).toBe(true);
		window.dispatchEvent(new window.Event("afterprint"));
		expect(host.querySelector("#b").hasAttribute("data-arcm-print-off")).toBe(false);
	});

	it("@drop and @bind on a file field work too", async () => {
		const host = await mount(`runtime \${
	import { signal } from "arcmoon/reactive";
	const files = signal([]);
}$
[div = id: "zone", @drop: runtime \${ files }$]x[end]
[input = type: "file", @bind: runtime \${ files }$ !]
[p]runtime \${ files().length }$[end]`);
		const zone = host.querySelector("#zone");
		const e = new window.Event("drop", { bubbles: true, cancelable: true });
		Object.defineProperty(e, "dataTransfer", { value: { types: ["Files"], files: [new window.File(["x"], "a.txt")] } });
		zone.dispatchEvent(e);
		await new Promise((r) => setTimeout(r, 10));
		expect(host.querySelector("p").textContent).toBe("1");
	});
});
