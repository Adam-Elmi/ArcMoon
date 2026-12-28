// ###################
// Pages from one template write their CSS and JS once
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { buildPages } from "../node/compiler.js";
import { mergeIdentical } from "../node/dedupe.js";

const slashed = (p) => p.split(sep).join("/");

describe("mergeIdentical", () => {
	const file = (path, contents) => ({ path, contents });
	it("keeps one of the same content, for the page that sorts first, and points the others at it", () => {
		const entries = new Map([["book/c", "/o/c.css"], ["book/a", "/o/a.css"], ["book/b", "/o/b.css"]]);
		const files = [file("/o/c.css", "x{}"), file("/o/a.css", "x{}"), file("/o/b.css", "y{}"), file("/o/pic.png", "PNG")];
		const r = mergeIdentical(entries, files);
		expect(r.merged).toBe(1);
		expect([...r.entries]).toEqual([["book/c", "/o/a.css"], ["book/a", "/o/a.css"], ["book/b", "/o/b.css"]]); // the order of pages stays
		expect(r.files.map((f) => f.path)).toEqual(["/o/a.css", "/o/b.css", "/o/pic.png"]);
	});
	it("the same files in any order give the same result", () => {
		const names = ["p3", "p1", "p2"];
		const run = (order) => mergeIdentical(new Map(order.map((n) => [n, `/o/${n}.js`])), order.map((n) => file(`/o/${n}.js`, "same")));
		const a = run(names);
		const b = run([...names].reverse());
		expect(new Set(a.entries.values())).toEqual(new Set(["/o/p1.js"]));
		expect(new Set(b.entries.values())).toEqual(new Set(["/o/p1.js"]));
	});
	it("different content is never merged, and neither is the same content with another extension", () => {
		const r = mergeIdentical(new Map([["a", "/o/a.css"], ["b", "/o/b.js"]]), [file("/o/a.css", "same"), file("/o/b.js", "same")]);
		expect(r.merged).toBe(0);
		expect(r.files).toHaveLength(2);
	});
	it("works with binary contents, with no entries, and with an entry that has no file", () => {
		expect(mergeIdentical(new Map([["a", "/o/a.js"], ["b", "/o/b.js"]]), [file("/o/a.js", new Uint8Array([1, 2])), file("/o/b.js", new Uint8Array([1, 2]))]).merged).toBe(1);
		expect(mergeIdentical(new Map(), []).merged).toBe(0);
		expect(mergeIdentical(new Map([["a", "/o/a.js"]]), []).entries.get("a")).toBe("/o/a.js");
	});
});

describe("buildPages writes identical CSS and JS once", () => {
	let dir;
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-dedupe-"));
		await mkdir(join(dir, "t"));
		await writeFile(join(dir, "t", "Book.arcm"), [
			'runtime ${',
			'  import { signal } from "arcmoon/reactive";',
			'  const likes = signal(0);',
			'}$',
			'${ const { title } = ArcMoon.props(); }$',
			'[article][h1]${ title }$[end][button = onclick: runtime ${ () => likes(likes() + 1) }$]Like[end] [span]runtime ${ likes() }$[end][end]',
			'[style]article { padding: 8px; } h1 { color: #333; }[end]',
			""
		].join("\n"));
		await writeFile(join(dir, "t", "Other.arcm"), '[p]other[end]\n[style]p { color: red; }[end]\n');
	});
	afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

	const list = (count, name = (i) => `book/b${i}`) => Array.from({ length: count }, (_, i) => ({ filename: join(dir, "t", "Book.arcm"), name: name(i), props: { title: `Book ${i}` }, cwd: dir }));
	const build = (pages, extra = {}) => buildPages(pages, { cwd: dir, outDir: join(dir, "dist"), base: "/", externalStyles: true, onWarning() {}, ...extra });
	const rel = (f) => slashed(relative(join(dir, "dist"), f.path));

	it("40 pages from one template: one CSS file and one JS file for all of them", async () => {
		const out = await build(list(40));
		const css = out.files.filter((f) => f.path.endsWith(".css"));
		const js = out.files.filter((f) => f.path.endsWith(".js") && !f.path.includes(`${sep}chunks${sep}`));
		expect(css).toHaveLength(1);
		expect(js).toHaveLength(1);
		expect(out.merged).toBe(78);
		const href = (html) => /<link[^>]*href="([^"]+\.css)"/.exec(html)[1];
		const src = (html) => /<script[^>]*src="([^"]+\.js)"/.exec(html)[1];
		expect(new Set(out.pages.map((p) => href(p.html))).size).toBe(1);
		expect(new Set(out.pages.map((p) => src(p.html))).size).toBe(1);
		// what the pages link to is a file that is written
		expect(rel(css[0])).toBe(href(out.pages[0].html).replace(/^\//, ""));
		expect(rel(js[0])).toBe(src(out.pages[0].html).replace(/^\//, ""));
		// and the pages still differ where they should
		expect(out.pages[7].html).toContain("Book 7");
	});

	it("the number of asset files stays the same when pages are added", async () => {
		const few = await build(list(3));
		const many = await build(list(60));
		expect(many.files.length).toBe(few.files.length);
	});

	it("pages with different CSS keep their own file, and the repeats of each are merged", async () => {
		const pages = [...list(5), { filename: join(dir, "t", "Other.arcm"), name: "book/other", cwd: dir }, { filename: join(dir, "t", "Other.arcm"), name: "book/other2", cwd: dir }];
		const out = await build(pages);
		expect(out.files.filter((f) => f.path.endsWith(".css"))).toHaveLength(2);
	});

	it("the folder in a page's name does not matter: pages from one template share the file wherever they are", async () => {
		const pages = [...list(3), { filename: join(dir, "t", "Book.arcm"), name: "top", props: { title: "Top" }, cwd: dir }, { filename: join(dir, "t", "Book.arcm"), name: "a/b/deep", props: { title: "Deep" }, cwd: dir }];
		const out = await build(pages);
		expect(out.files.filter((f) => f.path.endsWith(".js") && !f.path.includes(`${sep}chunks${sep}`))).toHaveLength(1);
		expect(out.files.filter((f) => f.path.endsWith(".css"))).toHaveLength(1);
	});

	it("nothing is merged when every page is different", async () => {
		const out = await build([{ filename: join(dir, "t", "Other.arcm"), name: "a", cwd: dir }, { src: "[p]x[end]\n[style]p{color:blue}[end]", name: "b", cwd: dir }]);
		expect(out.merged).toBe(0);
	});

	it("pages listed in another order get the same files", async () => {
		const a = await build(list(6));
		const b = await build(list(6).reverse());
		// the hash in a name depends on where esbuild saw the page, so compare the names without it
		const names = (o) => o.files.map((f) => rel(f).replace(/-[A-Z0-9]{8}\./, ".")).sort();
		expect(names(a)).toEqual(names(b));
		expect(a.merged).toBe(b.merged);
	});

	it("with CSS inside the pages (the default) only the JS is merged", async () => {
		const out = await build(list(10), { externalStyles: false });
		expect(out.files.filter((f) => f.path.endsWith(".css"))).toHaveLength(0);
		expect(out.merged).toBe(9);
	});
});
