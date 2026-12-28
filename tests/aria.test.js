// ###################
// aria-*: true and false are the texts "true" and "false", on the page and live
// ###################

import { describe, it, expect } from "vitest";
import { JSDOM } from "jsdom";
import ArcMoon from "../node/compiler.js";

const build = (src) => new ArcMoon({ src, cwd: process.cwd() }).compile();
const run = async (src) => {
	const html = await build(src);
	const dom = new JSDOM(html.replace(`<script type="module">`, "<script>"), { runScripts: "dangerously", pretendToBeVisual: true });
	await new Promise((r) => setTimeout(r, 10));
	return { html, window: dom.window, doc: dom.window.document };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HEAD = `runtime \${\n\timport { signal } from "arcmoon/reactive";\n`;

describe("aria-* on the page", () => {
	it("true and false are written as text", async () => {
		const html = await build(`[div = aria-expanded: false, aria-hidden: true, aria-label: "Menu"]x[end]`);
		expect(html).toContain('aria-expanded="false"');
		expect(html).toContain('aria-hidden="true"');
		expect(html).toContain('aria-label="Menu"');
	});
	it("text values stay as they are, and other attributes are not changed", async () => {
		const html = await build(`[button = aria-pressed: "mixed", disabled: true, hidden: false]x[end]`);
		expect(html).toContain('aria-pressed="mixed"');
		expect(html).toContain("disabled");
		expect(html).not.toContain("hidden");
	});
});

describe("aria-* live", () => {
	const SRC = `${HEAD}\tconst open = signal(false);\n\tconst toggle = () => open(!open());\n\tconst clear = () => open(null);\n}$\n[button = aria-expanded: runtime \${ open() }$, onclick: runtime \${ toggle }$]Menu[end]\n[button = onclick: runtime \${ clear }$]clear[end]`;
	const click = (window, el) => el.dispatchEvent(new window.Event("click", { bubbles: true }));

	it("false and true are the texts, every time", async () => {
		const { window, doc } = await run(SRC);
		const button = doc.querySelector("button");
		expect(button.getAttribute("aria-expanded")).toBe("false");
		click(window, button);
		await wait(5);
		expect(button.getAttribute("aria-expanded")).toBe("true");
		click(window, button);
		await wait(5);
		expect(button.getAttribute("aria-expanded")).toBe("false");
	});
	it("null removes it (the state is not known)", async () => {
		const { window, doc } = await run(SRC);
		click(window, doc.querySelectorAll("button")[1]);
		await wait(5);
		expect(doc.querySelector("button").hasAttribute("aria-expanded")).toBe(false);
	});
	it("other live attributes work as before: false removes, true is empty", async () => {
		const { window, doc } = await run(`${HEAD}\tconst on = signal(true);\n\tconst flip = () => on(!on());\n}$\n[button = disabled: runtime \${ on() }$, onclick: runtime \${ flip }$]x[end]`);
		const button = doc.querySelector("button");
		expect(button.getAttribute("disabled")).toBe("");
		button.disabled = false;
		click(window, button);
		await wait(5);
		expect(button.hasAttribute("disabled")).toBe(false);
	});
	it("in a live for-each row", async () => {
		const { window, doc } = await run(`${HEAD}\tconst items = signal([1, 2]);\n\tconst picked = signal(1);\n\tconst pick = (n) => picked(n);\n}$\n[for-each = runtime \${ items() }$, as: "n"][button = aria-selected: runtime \${ picked() === n }$, onclick: runtime \${ () => pick(n) }$]x[end][end:for-each]`);
		const buttons = () => [...doc.querySelectorAll("button")].map((b) => b.getAttribute("aria-selected"));
		expect(buttons()).toEqual(["true", "false"]);
		click(window, doc.querySelectorAll("button")[1]);
		await wait(5);
		expect(buttons()).toEqual(["false", "true"]);
	});
});
