// ###################
// Pages made from data: the `pages` setting, in the build and in the dev server
// ###################

import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizePagesSetting, expandPages } from "../node/datapages.js";
import { createDevServer } from "../cli/helpers/devserver.js";

const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const strip = (text) => text.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");

describe("normalizePagesSetting", () => {
	const ok = { template: "t/Book.arcm", name: "book/:id", paths: () => [] };
	it("nothing set is empty, and good entries pass", () => {
		expect(normalizePagesSetting(undefined)).toEqual([]);
		expect(normalizePagesSetting([ok])).toHaveLength(1);
	});
	it("names the wrong entry", () => {
		const bad = (pages, re) => expect(() => normalizePagesSetting(pages)).toThrow(re);
		bad("x", /pages must be a list/);
		bad(["x"], /pages\[0\] must be like/);
		bad([{ ...ok, template: "Book.html" }], /pages\[0\]\.template must be the path of an \.arcm file/);
		bad([ok, { ...ok, name: "/book/:id" }], /pages\[1\]\.name must be a page name/);
		bad([{ ...ok, name: "book/:id.html" }], /pages\[0\]\.name must be a page name/);
		bad([{ ...ok, name: "../x" }], /pages\[0\]\.name must be a page name/);
		bad([{ ...ok, name: "book/:" }], /"\:" is not a name/);
		bad([{ ...ok, paths: [1] }], /pages\[0\]\.paths must be a function/);
	});
});

describe("expandPages", () => {
	let dir;
	afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
	const setup = async () => { dir = await mkdtemp(join(tmpdir(), "arcmoon-data-")); await mkdir(join(dir, "t")); await writeFile(join(dir, "t", "Book.arcm"), "[p]x[end]\n"); };
	const entry = (paths, name = "book/:id") => [{ template: "t/Book.arcm", name, paths }];

	it("a page for each item: the :names are filled in, props travel with it", async () => {
		await setup();
		const list = await expandPages(entry(() => [{ id: "dune", props: { n: 1 } }, { id: 7, props: { n: 2 } }]), { cwd: dir });
		expect(list.map((p) => p.name)).toEqual(["book/dune", "book/7"]);
		expect(list[0]).toMatchObject({ template: join(dir, "t", "Book.arcm"), props: { n: 1 }, from: "pages[0]" });
	});
	it("paths can be async, and props are optional", async () => {
		await setup();
		const list = await expandPages(entry(async () => [{ id: "a" }]), { cwd: dir });
		expect(list[0].props).toEqual({});
	});
	it("an item's own name replaces the name (for \"books\" and \"books/2\")", async () => {
		await setup();
		const list = await expandPages(entry((() => [{ page: 1, name: "books" }, { page: 2, name: "books/2" }]), "books/:page"), { cwd: dir });
		expect(list.map((p) => p.name)).toEqual(["books", "books/2"]);
	});
	it("a name that has no :name needs no value", async () => {
		await setup();
		const list = await expandPages(entry(() => [{ props: {} }], "about/team"), { cwd: dir });
		expect(list[0].name).toBe("about/team");
	});
	it("says what is wrong, and where", async () => {
		await setup();
		const fail = (paths, re, name) => expect(expandPages(entry(paths, name), { cwd: dir })).rejects.toThrow(re);
		await fail(() => "x", /pages\[0\]\.paths\(\) must return a list \(got string\)/);
		await fail(() => [null], /pages\[0\]\.paths\(\)\[0\] must be an object/);
		await fail(() => [{ other: 1 }], /pages\[0\]\.paths\(\)\[0\] has no "id", which the name "book\/:id" needs/);
		await fail(() => [{ id: "a/b" }], /"id" is "a\/b", which can't be part of a page name/);
		await fail(() => [{ id: ".hidden" }], /can't be part of a page name/);
		await fail(() => [{ id: "" }], /"id" must be a text or a number/);
		await fail(() => [{ id: {} }], /"id" must be a text or a number/);
		await fail(() => [{ id: "a", name: "x.html" }], /\.name must be a page name like "books\/2"/);
		await fail(() => [{ id: "a", props: [1] }], /props must be an object/);
		await fail(() => [{ id: "a", props: { f() {} } }], /props can't be used for a page/);
		await fail(() => [{ id: "a" }, { id: "a" }], /the page name "book\/a" is made twice \(pages\[0\] and pages\[0\]\)/);
		await fail(() => { throw new Error("database is down"); }, /database is down/);
	});
	it("a template that is not there", async () => {
		await setup();
		await expect(expandPages([{ template: "t/Nope.arcm", name: "n/:id", paths: () => [] }], { cwd: dir })).rejects.toThrow(/pages\[0\]\.template: can't find "t\/Nope\.arcm"/);
	});
	it("two entries that make one name say which two", async () => {
		await setup();
		const two = [{ template: "t/Book.arcm", name: "x/:id", paths: () => [{ id: 1 }] }, { template: "t/Book.arcm", name: "x/:id", paths: () => [{ id: 1 }] }];
		await expect(expandPages(two, { cwd: dir })).rejects.toThrow(/"x\/1" is made twice \(pages\[0\] and pages\[1\]\)/);
	});
});

const run = (cwd, args) => new Promise((resolve) => {
	const child = spawn(process.execPath, [CLI, ...args], { cwd });
	let out = "";
	child.stdout.on("data", (c) => out += c);
	child.stderr.on("data", (c) => out += c);
	child.on("close", (code) => resolve({ code, out: strip(out) }));
});

describe("arcmoon build with pages made from data", () => {
	let dir;
	afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
	const project = async (config, extra = {}) => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-data-cli-"));
		await mkdir(join(dir, "pages"));
		await mkdir(join(dir, "templates"));
		await writeFile(join(dir, "pages", "index.arcm"), "[h1]Home[end]\n");
		await writeFile(join(dir, "templates", "Book.arcm"), '${ const { book } = ArcMoon.props(); }$\n[h1]${ book.title }$[end]\n[style]h1 { color: red; }[end]\n');
		for (const [name, text] of Object.entries(extra)) await writeFile(join(dir, name), text);
		await writeFile(join(dir, "arcmoon.config.js"), config);
	};
	const books = (n) => `const books = Array.from({ length: ${n} }, (_, i) => ({ id: "b" + i, title: "Book " + i }));`;
	const standard = (n = 3) => `${books(n)}\nexport default { site: "https://example.com", pages: [{ template: "templates/Book.arcm", name: "book/:id", paths: () => books.map((b) => ({ id: b.id, props: { book: b } })) }] };\n`;

	it("writes a page in a folder for each item, with its props", async () => {
		await project(standard(3));
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		expect((await readdir(join(dir, "dist", "book"))).sort()).toEqual(["b0.html", "b1.html", "b2.html"]);
		expect(await readFile(join(dir, "dist", "book", "b2.html"), "utf8")).toContain("<h1>Book 2</h1>");
		expect(await readFile(join(dir, "dist", "index.html"), "utf8")).toContain("<h1>Home</h1>");
	});
	it("says it once for each template, not for each page", async () => {
		await project(standard(40));
		const r = await run(dir, ["build", "pages"]);
		// Windows prints the template path with a backslash
		const out = r.out.replaceAll("\\", "/");
		expect(out).toContain("templates/Book.arcm → 40 pages in ./dist  (pages[0])");
		expect(out.match(/book\/b\d+/g)).toBeNull();
	});
	it("the pages are in arcmoon.json and in the sitemap", async () => {
		await project(standard(3));
		await run(dir, ["build", "pages"]);
		const manifest = JSON.parse(await readFile(join(dir, "dist", "arcmoon.json"), "utf8"));
		expect(manifest.pages).toEqual(["book/b0.html", "book/b1.html", "book/b2.html", "index.html"]);
		const map = await readFile(join(dir, "dist", "sitemap.xml"), "utf8");
		expect(map).toContain("https://example.com/book/b1.html");
	});
	it("one CSS file for all the pages made from one template", async () => {
		await project(standard(25).replace("site:", "externalStyles: true, site:"));
		expect((await run(dir, ["build", "pages"])).code).toBe(0);
		const css = (await readdir(join(dir, "dist", "assets"))).filter((f) => f.endsWith(".css"));
		expect(css).toHaveLength(1);
	});
	it("a name that a page file also has stops the build", async () => {
		await project(`export default { pages: [{ template: "templates/Book.arcm", name: "index", paths: () => [{ props: { book: { title: "x" } } }] }] };\n`);
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain('the page name "index" is made by pages[0] and also by a file in pages');
	});
	it("a mistake stops the build before anything is written, and says where", async () => {
		await project(`export default { pages: [{ template: "templates/Book.arcm", name: "book/:id", paths: () => [{ title: "no id" }] }] };\n`);
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain('pages[0].paths()[0] has no "id"');
		await expect(readFile(join(dir, "dist", "index.html"), "utf8")).rejects.toThrow();
	});
	it("a wrong setting is told before the build", async () => {
		await project(`export default { pages: [{ template: "templates/Book.arcm", name: "book/:id" }] };\n`);
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("pages[0].paths must be a function");
	});
	it("one file builds no data pages, and says why", async () => {
		await project(standard(2));
		const r = await run(dir, ["build", "pages/index.arcm"]);
		expect(r.code).toBe(0);
		expect(r.out).toContain("pages made from data are built when you build a folder");
		await expect(readdir(join(dir, "dist", "book"))).rejects.toThrow();
	});
	it("the paged list from the note: \"books\", \"books/2\"", async () => {
		await project(`${books(5)}\nconst chunks = [books.slice(0, 3), books.slice(3)];\nexport default { pages: [{ template: "templates/List.arcm", name: "books/:page", paths: () => chunks.map((slice, i) => ({ page: i + 1, name: i === 0 ? "books" : "books/" + (i + 1), props: { slice } })) }] };\n`,
			{ "templates/List.arcm": '${ const { slice } = ArcMoon.props(); }$\n[ul][for-each = ${ slice }$, as: "b"][li]${ b.title }$[end][end][end]\n' });
		expect((await run(dir, ["build", "pages"])).code).toBe(0);
		expect(await readFile(join(dir, "dist", "books.html"), "utf8")).toContain("<li>Book 2</li>");
		expect(await readFile(join(dir, "dist", "books", "2.html"), "utf8")).toContain("<li>Book 4</li>");
	});
});

describe("dev server with pages made from data", () => {
	let root, dev, base;
	afterEach(async () => { await dev?.close(); await rm(root, { recursive: true, force: true }); });
	const start = async (config) => {
		root = await mkdtemp(join(tmpdir(), "arcmoon-data-dev-"));
		await mkdir(join(root, "templates"));
		await writeFile(join(root, "index.arcm"), "[h1]Home[end]\n");
		await writeFile(join(root, "templates", "Book.arcm"), '${ const { book } = ArcMoon.props(); }$\n[h1]${ book.title }$[end]\n');
		dev = createDevServer({ root, port: 0, host: "127.0.0.1", config });
		base = `http://127.0.0.1:${(await dev.listen()).port}`;
	};
	const config = (paths) => ({ pages: [{ template: "templates/Book.arcm", name: "book/:id", paths }] });

	it("a page made from data is served on request, with or without .html", async () => {
		await start(config(() => [{ id: "dune", props: { book: { title: "Dune" } } }, { id: "git", props: { book: { title: "Git" } } }]));
		expect(await (await fetch(`${base}/book/dune`)).text()).toContain("<h1>Dune</h1>");
		const second = await fetch(`${base}/book/git.html`);
		expect(second.status).toBe(200);
		expect(await second.text()).toContain("<h1>Git</h1>");
	});
	it("pages and unknown paths are as before", async () => {
		await start(config(() => [{ id: "dune", props: { book: { title: "Dune" } } }]));
		expect(await (await fetch(`${base}/`)).text()).toContain("<h1>Home</h1>");
		expect((await fetch(`${base}/book/nope`)).status).toBe(404);
		expect((await fetch(`${base}/book`)).status).toBe(404);
	});
	it("paths() runs once, and again after a change", async () => {
		let runs = 0;
		await start(config(() => { runs++; return [{ id: "a", props: { book: { title: "A" } } }]; }));
		// macOS (FSEvents) can report the files made just before the watch started as changes, and that runs paths() again:
		// wait for those, then count from here
		await new Promise((r) => setTimeout(r, 1500));
		await fetch(`${base}/book/a`);
		const first = runs;
		await fetch(`${base}/book/a`); await fetch(`${base}/book/x`);
		expect(runs).toBe(first);
		await dev.invalidate();
		await fetch(`${base}/book/a`);
		expect(runs).toBe(first + 1);
	}, 20000);
	it("an error in paths() is shown in the page", async () => {
		await start(config(() => { throw new Error("database is down"); }));
		const r = await fetch(`${base}/book/a`);
		expect(r.status).toBe(500);
		expect(await r.text()).toContain("database is down");
	});
	it("a wrong setting stops the start", () => {
		expect(() => createDevServer({ root: tmpdir(), port: 0, config: { pages: [{ template: "x.arcm" }] } })).toThrow(/pages\[0\]\.name must be a page name/);
	});
});
