// ###################
// publicDir: plain files copied by build as they are, and served by dev
// ###################

import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { publicEntries, publicFiles, publicClashes } from "../cli/helpers/publicdir.js";
import { createDevServer } from "../cli/helpers/devserver.js";

const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const run = (cwd, args) => new Promise((resolve) => {
	const child = spawn(process.execPath, [CLI, ...args], { cwd });
	let out = "";
	child.stdout.on("data", (c) => out += c);
	child.stderr.on("data", (c) => out += c);
	child.on("close", (code) => resolve({ code, out: out.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "") }));
});

let dir, dev;
afterEach(async () => { await dev?.close(); dev = null; if (dir) await rm(dir, { recursive: true, force: true }); dir = null; });
const project = async (config = "export default { publicDir: './public' };\n", extra = {}) => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-public-"));
	await mkdir(join(dir, "pages"));
	await mkdir(join(dir, "public/assets/viewer"), { recursive: true });
	const files = { "pages/index.arcm": "[h1]Hi[end]\n", "public/favicon.svg": "<svg/>", "public/assets/viewer/x.wasm": "W", "public/.DS_Store": "junk", "arcmoon.config.js": config, ...extra };
	for (const [name, text] of Object.entries(files)) { await mkdir(join(dir, name, ".."), { recursive: true }); await writeFile(join(dir, name), text); }
};
const exists = (p) => stat(join(dir, p)).then(() => true, () => false);

describe("publicEntries and publicFiles", () => {
	it("no setting means no folder", async () => {
		expect(await publicEntries({})).toEqual([]);
		expect(await publicEntries({ publicDir: false })).toEqual([]);
	});
	it("names what is wrong", async () => {
		await project();
		const bad = (publicDir, re, options = {}) => expect(publicEntries({ publicDir }, { root: dir, ...options })).rejects.toThrow(re);
		await bad(5, /publicDir must be a folder, or \{ from, to, only, skip \}/);
		await bad([], /empty list/);
		await bad("./nope", /publicDir: can't find the folder "\.\/nope"/);
		await bad(["./public", "./nope"], /publicDir\[1\]: can't find the folder/);
		await bad([{ to: "x" }], /publicDir\[0\]\.from must be the path of a folder/);
		await bad([{ from: "./public", too: "x" }], /"too" is not a setting/);
		await bad([{ from: "./public", to: "/abs" }], /\.to must be a folder inside the site/);
		await bad([{ from: "./public", to: "../up" }], /\.to must be a folder inside the site/);
		await bad([{ from: "./public", only: 5 }], /\.only must be a RegExp/);
		await bad([{ from: "./public", only: "(" }], /\.only is not a good pattern/);
		await bad(".", /can't hold each other/, { outDir: "./dist" });
		await bad("./public", /can't hold each other/, { outDir: "./public/out" });
		await bad("./public", /pages folder/, { pagesDir: join(dir, "public") });
	});
	it("lists files with / paths and leaves out dotfiles", async () => {
		await project();
		const files = await publicFiles(await publicEntries({ publicDir: "./public" }, { root: dir }));
		expect(files.map((f) => f.to)).toEqual(["assets/viewer/x.wasm", "favicon.svg"]);
	});
	it("to puts a folder somewhere in the site, only and skip choose files by the path inside the folder", async () => {
		await project(undefined, { "extra/a.js": "a", "extra/b.map": "b", "extra/sub/c.js": "c", "extra/sub/c.json": "{}" });
		const files = await publicFiles(await publicEntries({ publicDir: [{ from: "./extra", to: "assets/lib/", only: /\.(js|json)$/, skip: /\.json$/ }] }, { root: dir }));
		expect(files.map((f) => f.to)).toEqual(["assets/lib/a.js", "assets/lib/sub/c.js"]);
		const text = await publicFiles(await publicEntries({ publicDir: [{ from: "./extra", only: "\\.map$" }] }, { root: dir }));
		expect(text.map((f) => f.to)).toEqual(["b.map"]);
	});
	it("finds names that two files, or a file and the build, both want", () => {
		expect(publicClashes([{ to: "index.html" }, { to: "a.svg" }], ["index.html", "assets/a.css"])).toEqual(["index.html"]);
		expect(publicClashes([{ to: "a.svg" }, { to: "a.svg" }], [])).toEqual(["a.svg"]);
	});
});

describe("arcmoon build with publicDir", () => {
	it("copies the files as they are, with the same paths", async () => {
		await project();
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		expect(await readFile(join(dir, "dist/favicon.svg"), "utf8")).toBe("<svg/>");
		expect(await readFile(join(dir, "dist/assets/viewer/x.wasm"), "utf8")).toBe("W");
		expect(await exists("dist/.DS_Store")).toBe(false);
		expect(r.out).toMatch(/public\s+2 files from public copied/);
	});
	it("stops when a public file has the name of a page the build writes", async () => {
		await project(undefined, { "public/index.html": "mine" });
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain('publicDir has "index.html" twice, or the build also writes it');
	});
	it("takes a list: other folders go to a path in the site, with a filter", async () => {
		await project("export default { publicDir: ['./public', { from: './libs', to: 'assets/lib', skip: /\\.md$/ }] };\n", { "libs/a.js": "A", "libs/readme.md": "doc", "libs/deep/b.wasm": "B" });
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		expect(await readFile(join(dir, "dist/assets/lib/a.js"), "utf8")).toBe("A");
		expect(await readFile(join(dir, "dist/assets/lib/deep/b.wasm"), "utf8")).toBe("B");
		expect(await exists("dist/assets/lib/readme.md")).toBe(false);
		expect(await exists("dist/favicon.svg")).toBe(true);
		expect(r.out).toMatch(/public\s+2 files from libs to assets\/lib\/ copied/);
	});
	it("stops when two folders write the same path", async () => {
		await project("export default { publicDir: ['./public', './more'] };\n", { "more/favicon.svg": "other" });
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain('publicDir has "favicon.svg" twice');
	});
	it("a file that old builds wrote in assets stays after a later build (only ArcMoon's own files are removed)", async () => {
		await project();
		await run(dir, ["build", "pages"]);
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		expect(await exists("dist/assets/viewer/x.wasm")).toBe(true);
	});
	it("a bad setting stops before anything is built", async () => {
		await project("export default { publicDir: './nope' };\n");
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain('publicDir: can\'t find the folder "./nope"');
		expect(await exists("dist")).toBe(false);
	});
	it("one file built alone says the files are not copied", async () => {
		await project();
		const r = await run(dir, ["build", "pages/index.arcm", "-o", "out"]);
		expect(r.out).toContain("publicDir is set, but one file was built");
		expect(await exists("out/favicon.svg")).toBe(false);
	});
});

describe("dev server with publicDir", () => {
	it("serves the files, with a type and ranges, and keeps dotfiles out", async () => {
		await project();
		dev = createDevServer({ root: dir, pagesDir: join(dir, "pages"), port: 0, host: "127.0.0.1", config: { publicDir: "./public" } });
		const base = `http://127.0.0.1:${(await dev.listen()).port}`;
		const svg = await fetch(`${base}/favicon.svg`);
		expect(svg.status).toBe(200);
		expect(svg.headers.get("content-type")).toContain("image/svg+xml");
		const wasm = await fetch(`${base}/assets/viewer/x.wasm`, { headers: { Range: "bytes=0-0" } });
		expect(wasm.status).toBe(206);
		expect((await fetch(`${base}/.DS_Store`)).status).toBe(403);
		expect((await fetch(`${base}/nope.svg`)).status).toBe(404);
		expect(await (await fetch(`${base}/`)).text()).toContain("<h1>Hi</h1>");
	});
	it("serves a list: a folder at its path, with the filter (also a folder inside node_modules)", async () => {
		await project(undefined, { "node_modules/lib/a.js": "A", "node_modules/lib/readme.md": "doc" });
		const publicDir = ["./public", { from: "./node_modules/lib", to: "assets/lib", skip: /\.md$/ }];
		dev = createDevServer({ root: dir, pagesDir: join(dir, "pages"), port: 0, host: "127.0.0.1", config: { publicDir } });
		const base = `http://127.0.0.1:${(await dev.listen()).port}`;
		expect(await (await fetch(`${base}/assets/lib/a.js`)).text()).toBe("A");
		expect((await fetch(`${base}/assets/lib/readme.md`)).status).toBe(404);
		expect((await fetch(`${base}/a.js`)).status).toBe(404);
		expect((await fetch(`${base}/assets/lib/..%2Fpublic%2Ffavicon.svg`)).status).toBe(403);
		expect((await fetch(`${base}/favicon.svg`)).status).toBe(200);
	});
});
