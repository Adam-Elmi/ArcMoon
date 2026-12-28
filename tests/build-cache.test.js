// ###################
// Pages of one template share work inside one build (files read and parsed once, the check once, the compiled modules, the graph sent to the worker once)
// Nothing is shared between builds, and every page still gets its own props
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPages } from "../node/compiler.js";
import loadModules from "../core/modules.js";

let dir;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "arcm-cache-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const write = (name, text) => writeFile(join(dir, name), text);
const build = (list) => buildPages(list.map((o) => ({ cwd: dir, ...o })), { cwd: dir, outDir: join(dir, "dist") });

describe("pages of one template in one build", () => {
	it("each page gets its own props, many pages, in any order", async () => {
		await write("Card.arcm", `\${ const { n } = ArcMoon.props(); }$\n[p]card \${ n }$[end]`);
		await write("T.arcm", `[import = Card: "./Card.arcm" !]\n\${ const { n } = ArcMoon.props(); }$\n[h1]page \${ n }$[end]\n[Card = n: \${ n }$ !]`);
		const list = [3, 1, 2, 5, 4, 1].map((n) => ({ filename: join(dir, "T.arcm"), name: `p${n}-${Math.random()}`, props: { n } }));
		const { pages } = await build(list);
		pages.forEach((page, i) => {
			const n = list[i].props.n;
			expect(page.html).toContain(`<h1>page ${n}</h1>`);
			expect(page.html).toContain(`<p>card ${n}</p>`);
		});
	});

	it("a file that changes between two builds is read again", async () => {
		await write("Card.arcm", `[p]old[end]`);
		await write("T.arcm", `[import = Card: "./Card.arcm" !]\n[Card !]`);
		const first = await build([{ filename: join(dir, "T.arcm"), name: "t" }, { filename: join(dir, "T.arcm"), name: "u" }]);
		expect(first.pages[0].html).toContain("<p>old</p>");
		await write("Card.arcm", `[p]new[end]`);
		const second = await build([{ filename: join(dir, "T.arcm"), name: "t" }]);
		expect(second.pages[0].html).toContain("<p>new</p>");
	});

	it("a page that changes the shared props object does not change the next page", async () => {
		await write("T.arcm", `\${ const { list } = ArcMoon.props(); void list.push("x"); }$\n[p]\${ list.length }$[end]`);
		const { pages } = await build([1, 2, 3].map((i) => ({ filename: join(dir, "T.arcm"), name: `p${i}`, props: { list: [] } })));
		expect(pages.map((p) => p.html.trim())).toEqual(["<p>1</p>", "<p>1</p>", "<p>1</p>"]);
	});

	it("a runtime error or a warning in one page is not lost for the others", async () => {
		await write("T.arcm", `\${ const { n } = ArcMoon.props(); if (n === 2) throw new Error("bad page 2"); }$\n[p]\${ n }$[end]`);
		await expect(build([1, 2, 3].map((n) => ({ filename: join(dir, "T.arcm"), name: `p${n}`, props: { n } })))).rejects.toThrow(/bad page 2/);
	});
});

describe("loadModules cache", () => {
	const host = (files, reads) => ({ resolve: (path) => path, readFile: async (id) => { reads.push(id); return files[id]; } });

	it("a file with the same text is not parsed again; a changed text is", async () => {
		const files = { "/a.arcm": `[import = B: "/b.arcm" !]\n[B !]`, "/b.arcm": "[p]b[end]" };
		const cache = new Map();
		const reads = [];
		const first = await loadModules({ id: "/a.arcm" }, host(files, reads), { cache });
		const second = await loadModules({ id: "/a.arcm" }, host(files, reads), { cache });
		expect(second.modules.get("/b.arcm")).toBe(first.modules.get("/b.arcm"));
		expect(second.modules.get("/a.arcm")).toBe(first.modules.get("/a.arcm"));
		files["/b.arcm"] = "[p]changed[end]";
		const third = await loadModules({ id: "/a.arcm" }, host(files, reads), { cache });
		expect(third.modules.get("/b.arcm")).not.toBe(first.modules.get("/b.arcm"));
		expect(third.modules.get("/b.arcm").src).toBe("[p]changed[end]");
	});

	it("without a cache nothing is shared", async () => {
		const files = { "/a.arcm": "[p]a[end]" };
		const first = await loadModules({ id: "/a.arcm" }, host(files, []));
		const second = await loadModules({ id: "/a.arcm" }, host(files, []));
		expect(second.modules.get("/a.arcm")).not.toBe(first.modules.get("/a.arcm"));
	});
});
