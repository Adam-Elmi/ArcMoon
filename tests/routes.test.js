// ###################
// rewrites, notFound and arcmoon.json: the rules, the file, the build and the dev server
// ###################

import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizeRoutes, matchRewrite, manifestFile } from "../node/routes.js";
import { isNoindex } from "../node/site.js";
import { createDevServer } from "../cli/helpers/devserver.js";

describe("normalizeRoutes", () => {
	it("nothing set is empty", () => {
		expect(normalizeRoutes({})).toEqual({ rewrites: [], notFound: null });
		expect(normalizeRoutes(undefined)).toEqual({ rewrites: [], notFound: null });
	});
	it("keeps good entries", () => {
		const r = normalizeRoutes({ rewrites: [{ from: "/u/:handle", to: "/profile.html" }, { from: "/docs/*", to: "/docs.html" }], notFound: "404.html" });
		expect(r.rewrites).toHaveLength(2);
		expect(r.notFound).toBe("404.html");
	});
	it("names the entry that is wrong", () => {
		const bad = (rewrites, re) => expect(() => normalizeRoutes({ rewrites })).toThrow(re);
		bad("x", /rewrites must be a list/);
		bad(["x"], /rewrites\[0\] must be like/);
		bad([{ from: "u/:h", to: "/u.html" }], /rewrites\[0\]\.from must start with "\/"/);
		bad([{ from: "/", to: "/u.html" }], /rewrites\[0\]\.from must start with "\/"/);
		bad([{ from: "/u?x=1", to: "/u.html" }], /can't have a \?query/);
		bad([{ from: "/*/x", to: "/u.html" }], /"\*" can only be the last part/);
		bad([{ from: "/u/:", to: "/u.html" }], /is not a name/);
		bad([{ from: "/a", to: "/ok.html" }, { from: "/u/:h", to: "u.html" }], /rewrites\[1\]\.to must be a built page/);
		bad([{ from: "/u/:h", to: "/u" }], /\.to must be a built page/);
	});
	it("with the built pages, `to` and notFound must be one of them", () => {
		const pages = ["index.html", "profile.html", "404.html"];
		expect(() => normalizeRoutes({ rewrites: [{ from: "/u/:h", to: "/profile.html" }], notFound: "404.html" }, pages)).not.toThrow();
		expect(() => normalizeRoutes({ rewrites: [{ from: "/u/:h", to: "/people.html" }] }, pages)).toThrow(/rewrites\[0\]\.to: "\/people\.html" is not a page of this build/);
		expect(() => normalizeRoutes({ notFound: "missing.html" }, pages)).toThrow(/notFound: "missing\.html" is not a page of this build/);
		expect(() => normalizeRoutes({ notFound: "/404.html" }, pages)).toThrow(/notFound must be a built page file/);
	});
});

describe("matchRewrite", () => {
	const rules = [{ from: "/u/:handle", to: "/profile.html" }, { from: "/files/*", to: "/files.html" }, { from: "/b/:a/c/:d", to: "/bc.html" }];
	it("catches the :names", () => {
		expect(matchRewrite(rules, "/u/sahra")).toEqual({ to: "/profile.html", params: { handle: "sahra" } });
		expect(matchRewrite(rules, "/b/1/c/2")).toEqual({ to: "/bc.html", params: { a: "1", d: "2" } });
	});
	it("decodes a name and ignores a trailing slash", () => {
		expect(matchRewrite(rules, "/u/a%20b/").params.handle).toBe("a b");
	});
	it("a :name is one part, never empty", () => {
		expect(matchRewrite(rules, "/u")).toBeNull();
		expect(matchRewrite(rules, "/u/")).toBeNull();
		expect(matchRewrite(rules, "/u/a/b")).toBeNull();
		expect(matchRewrite(rules, "//")).toBeNull();
	});
	it("a last * takes the rest, including nothing", () => {
		expect(matchRewrite(rules, "/files/a/b/c").params["*"]).toBe("a/b/c");
		expect(matchRewrite(rules, "/files").params["*"]).toBe("");
		expect(matchRewrite(rules, "/filesx")).toBeNull();
	});
	it("a broken escape does not match, and the first rule that fits wins", () => {
		expect(matchRewrite(rules, "/u/%E0%A4%A")).toBeNull();
		expect(matchRewrite([{ from: "/a/:x", to: "/1.html" }, { from: "/a/b", to: "/2.html" }], "/a/b").to).toBe("/1.html");
	});
});

describe("manifestFile", () => {
	it("lists pages, the 404 page, noindex pages and rewrites, sorted", () => {
		const pages = [{ name: "profile", html: "<p>shell</p>" }, { name: "login", html: '<meta name="robots" content="noindex">' }, { name: "index", html: "<p>hi</p>" }];
		const text = manifestFile({ pages, rewrites: [{ from: "/u/:handle", to: "/profile.html" }], notFound: "404.html", isNoindex });
		expect(JSON.parse(text)).toEqual({ pages: ["index.html", "login.html", "profile.html"], notFound: "404.html", noindex: ["login.html"], rewrites: [{ from: "/u/:handle", to: "/profile.html" }] });
		expect(text.endsWith("}\n")).toBe(true);
	});
	it("with nothing set: no 404 page and no rewrites", () => {
		expect(JSON.parse(manifestFile({ pages: [{ name: "index", html: "" }], isNoindex }))).toEqual({ pages: ["index.html"], notFound: null, noindex: [], rewrites: [] });
	});
});

const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const run = (cwd, args) => new Promise((resolve) => {
	const child = spawn(process.execPath, [CLI, ...args], { cwd });
	let out = "";
	child.stdout.on("data", (c) => out += c);
	child.stderr.on("data", (c) => out += c);
	child.on("close", (code) => resolve({ code, out: out.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "") }));
});

describe("arcmoon build writes arcmoon.json", () => {
	let dir;
	afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
	const project = async (config, files = {}) => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-routes-"));
		await mkdir(join(dir, "pages"), { recursive: true });
		const all = { "index.arcm": "[h1]Home[end]\n", "404.arcm": "[h1]Lost[end]\n", "profile.arcm": "[h1]Profile[end]\n", ...files };
		for (const [name, text] of Object.entries(all)) await writeFile(join(dir, "pages", name), text);
		if (config) await writeFile(join(dir, "arcmoon.config.js"), `export default ${config};\n`);
	};

	it("for a folder: pages, 404 page, noindex and rewrites", async () => {
		await project('{ rewrites: [{ from: "/u/:handle", to: "/profile.html" }], notFound: "404.html" }', { "login.arcm": '[head][meta = name: "robots", content: "noindex" !][end]\n[p]in[end]\n' });
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		expect(r.out).toContain("manifest");
		expect(r.out).toContain("1 rewrite, 404 page 404.html");
		const m = JSON.parse(await readFile(join(dir, "dist", "arcmoon.json"), "utf8"));
		expect(m.pages).toEqual(["404.html", "index.html", "login.html", "profile.html"]);
		expect(m.notFound).toBe("404.html");
		expect(m.rewrites).toEqual([{ from: "/u/:handle", to: "/profile.html" }]);
		expect(m.noindex).toEqual(["login.html"]);
	});
	it("with no rewrites, no notFound and no pages from data it writes no file", async () => {
		await project(null);
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		expect(r.out).not.toContain("manifest");
		await expect(readFile(join(dir, "dist", "arcmoon.json"), "utf8")).rejects.toThrow();
	});
	it("an old arcmoon.json goes when the settings are removed, so it can't keep old rewrites", async () => {
		await project('{ rewrites: [{ from: "/u/:handle", to: "/profile.html" }] }');
		await run(dir, ["build", "pages"]);
		expect(JSON.parse(await readFile(join(dir, "dist", "arcmoon.json"), "utf8")).rewrites).toHaveLength(1);
		await writeFile(join(dir, "arcmoon.config.js"), "export default {};\n");
		await run(dir, ["build", "pages"]);
		await expect(readFile(join(dir, "dist", "arcmoon.json"), "utf8")).rejects.toThrow();
	});
	it("a rewrite to a page that isn't built stops the build before anything is written", async () => {
		await project('{ rewrites: [{ from: "/u/:handle", to: "/people.html" }] }');
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain('rewrites[0].to: "/people.html" is not a page of this build');
		await expect(readFile(join(dir, "dist", "index.html"), "utf8")).rejects.toThrow();
	});
	it("a wrong shape stops before the build", async () => {
		await project('{ notFound: 404 }');
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("notFound must be a built page file");
	});
	it("one file builds no manifest, and says why when it is set", async () => {
		await project('{ notFound: "404.html" }');
		const r = await run(dir, ["build", "pages/index.arcm"]);
		expect(r.code).toBe(0);
		expect(r.out).toContain("arcmoon.json is written when you build a folder");
		await expect(readFile(join(dir, "dist", "arcmoon.json"), "utf8")).rejects.toThrow();
	});
});

describe("dev server: rewrites and notFound", () => {
	let root, dev, base;
	afterEach(async () => { await dev?.close(); await rm(root, { recursive: true, force: true }); });
	const start = async (config, files = {}) => {
		root = await mkdtemp(join(tmpdir(), "arcmoon-routes-dev-"));
		await mkdir(root, { recursive: true });
		const all = { "index.arcm": "[h1]Home[end]\n", "404.arcm": "[h1]Lost[end]\n", "profile.arcm": "[h1]Profile[end]\n", ...files };
		for (const [name, text] of Object.entries(all)) await writeFile(join(root, name), text);
		dev = createDevServer({ root, port: 0, host: "127.0.0.1", config });
		base = `http://127.0.0.1:${(await dev.listen()).port}`;
	};

	it("a path a rewrite names shows that page, with 200", async () => {
		await start({ rewrites: [{ from: "/u/:handle", to: "/profile.html" }] });
		const r = await fetch(`${base}/u/sahra`);
		expect(r.status).toBe(200);
		expect(await r.text()).toContain("<h1>Profile</h1>");
	});
	it("a real page wins over a rewrite", async () => {
		await start({ rewrites: [{ from: "/:any", to: "/profile.html" }] });
		expect(await (await fetch(`${base}/404`)).text()).toContain("<h1>Lost</h1>");
	});
	it("an unknown path shows the notFound page with 404, and the page is live", async () => {
		await start({ notFound: "404.html" });
		const r = await fetch(`${base}/nothing/here`);
		expect(r.status).toBe(404);
		const text = await r.text();
		expect(text).toContain("<h1>Lost</h1>");
		expect(text).toContain("/__arcmoon/reload");
	});
	it("a missing file with an extension is still a plain 404", async () => {
		await start({ notFound: "404.html" });
		const r = await fetch(`${base}/missing.png`);
		expect(r.status).toBe(404);
		expect(await r.text()).toBe("Not found");
	});
	it("without settings: the same helpful 404 as before", async () => {
		await start({});
		const r = await fetch(`${base}/nothing`);
		expect(r.status).toBe(404);
		expect(await r.text()).toContain("Create it and this page reloads");
	});
	it("a rewrite to a page that doesn't exist falls back, not crashes", async () => {
		await start({ rewrites: [{ from: "/u/:handle", to: "/gone.html" }] });
		expect((await fetch(`${base}/u/sahra`)).status).toBe(404);
	});
	it("wrong settings stop the start", () => {
		expect(() => createDevServer({ root: tmpdir(), port: 0, config: { notFound: 4 } })).toThrow(/notFound must be/);
	});
});

describe("dev server: data that the config imports", () => {
	let root, dev;
	afterEach(async () => { await dev?.close(); vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
	it("a changed .json file gets a hint when pages are made from data, a changed .arcm file does not", async () => {
		root = await mkdtemp(join(tmpdir(), "arcmoon-datahint-"));
		await writeFile(join(root, "index.arcm"), "[h1]Home[end]\n");
		await writeFile(join(root, "t.arcm"), "[h1]T[end]\n");
		await writeFile(join(root, "books.json"), "[]");
		// macOS (FSEvents) can still report files made just before the watch starts: the .json above would look like a change
		await new Promise((r) => setTimeout(r, 1500));
		const logs = [];
		vi.spyOn(console, "log").mockImplementation((...a) => { logs.push(a.join(" ")); });
		dev = createDevServer({ root, port: 0, host: "127.0.0.1", config: { pages: [{ template: "t.arcm", name: "t/:id", paths: () => [{ id: "a", props: {} }] }] } });
		await dev.listen();
		await new Promise((r) => setTimeout(r, 1000));
		const seen = (re) => logs.some((l) => re.test(l));
		await writeFile(join(root, "index.arcm"), "[h1]Home 2[end]\n");
		for (let i = 0; i < 60 && !seen(/changed:/); i++) await new Promise((r) => setTimeout(r, 50));
		expect(seen(/changed:/)).toBe(true);
		expect(seen(/restart dev/)).toBe(false);
		await writeFile(join(root, "books.json"), '[{"id":1}]');
		for (let i = 0; i < 60 && !seen(/restart dev to read it again/); i++) await new Promise((r) => setTimeout(r, 50));
		expect(seen(/restart dev to read it again/)).toBe(true);
	}, 20000);
});
