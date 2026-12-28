// ###################
// afterBuild: a function in the config that runs once after a folder is built
// ###################

import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizeAfterBuild, runAfterBuild } from "../cli/helpers/afterbuild.js";
import { createDevServer } from "../cli/helpers/devserver.js";

const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const run = (cwd, args) => new Promise((resolve) => {
	const child = spawn(process.execPath, [CLI, ...args], { cwd });
	let out = "";
	child.stdout.on("data", (c) => out += c);
	child.stderr.on("data", (c) => out += c);
	child.on("close", (code) => resolve({ code, out: out.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "") }));
});

let dir;
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); dir = null; });
const project = async (config, name = "arcmoon.config.js") => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-after-"));
	await mkdir(join(dir, "pages"));
	await writeFile(join(dir, "pages/index.arcm"), "[h1]Hi[end]\n");
	await writeFile(join(dir, "pages/two.arcm"), "[h1]Two[end]\n");
	await writeFile(join(dir, name), config);
};
const exists = (p) => stat(join(dir, p)).then(() => true, () => false);

describe("normalizeAfterBuild", () => {
	it("nothing set is nothing", () => {
		expect(normalizeAfterBuild(undefined)).toBeNull();
		expect(normalizeAfterBuild(null)).toBeNull();
	});
	it("must be a function", () => {
		expect(() => normalizeAfterBuild("x")).toThrow(/afterBuild must be a function/);
		expect(() => normalizeAfterBuild({})).toThrow(/afterBuild must be a function/);
	});
});

describe("runAfterBuild", () => {
	it("write refuses a path outside outDir, a missing path and wrong contents", async () => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-after-"));
		const out = join(dir, "dist");
		await mkdir(out);
		await expect(runAfterBuild(async ({ write }) => write("../x.txt", "x"), { outDir: out, pages: [] })).rejects.toThrow(/afterBuild: write\("\.\.\/x\.txt"\): the path is outside/);
		await expect(runAfterBuild(async ({ write }) => write("/etc/x", "x"), { outDir: out, pages: [] })).rejects.toThrow(/outside/);
		await expect(runAfterBuild(async ({ write }) => write("", "x"), { outDir: out, pages: [] })).rejects.toThrow(/write needs a path/);
		await expect(runAfterBuild(async ({ write }) => write("a.txt", 5), { outDir: out, pages: [] })).rejects.toThrow(/contents must be text or bytes/);
	});
	it("keeps the error from the function, with the name afterBuild", async () => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-after-"));
		await expect(runAfterBuild(() => { throw new Error("no data"); }, { outDir: dir, pages: [] })).rejects.toThrow("afterBuild: no data");
	});
});

describe("arcmoon build with afterBuild", () => {
	it("runs once after the pages, gets the page names, and writes files in folders", async () => {
		await project('export default { afterBuild: async ({ pages, write, outDir }) => { await write("data/index.json", JSON.stringify({ pages, outDir: typeof outDir })); await write("a.txt", "A"); } };\n');
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		expect(JSON.parse(await readFile(join(dir, "dist/data/index.json"), "utf8"))).toEqual({ pages: ["index", "two"], outDir: "string" });
		expect(await readFile(join(dir, "dist/a.txt"), "utf8")).toBe("A");
		expect(r.out).toMatch(/afterBuild\s+2 files written: data\/index\.json, a\.txt/);
	});
	it("a function that throws stops the build with its message", async () => {
		await project('export default { afterBuild: () => { throw new Error("catalog is missing"); } };\n');
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("afterBuild: catalog is missing");
	});
	it("a setting that is not a function stops before anything is built", async () => {
		await project("export default { afterBuild: 'x' };\n");
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("afterBuild must be a function");
		expect(await exists("dist")).toBe(false);
	});
	it("one file built alone says it did not run", async () => {
		await project('export default { afterBuild: () => { throw new Error("must not run"); } };\n');
		const r = await run(dir, ["build", "pages/index.arcm", "-o", "out"]);
		expect(r.code).toBe(0);
		expect(r.out).toContain("afterBuild is set, but one file was built");
	});
	it("the JSON config can't hold it", async () => {
		await project('{ "afterBuild": "x" }', "arcmoon.config.json");
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain('"afterBuild" can\'t be used here');
	});
});

describe("arcmoon dev with afterBuild", () => {
	let dev;
	afterEach(async () => { await dev?.close(); dev = null; });
	const start = async (afterBuild, config = {}) => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-after-dev-"));
		await writeFile(join(dir, "index.arcm"), "[h1]Hi[end]\n");
		dev = createDevServer({ root: dir, port: 0, host: "127.0.0.1", config: { afterBuild, ...config } });
		return `http://127.0.0.1:${(await dev.listen()).port}`;
	};

	it("serves the files the function writes, from memory, with the right type, and writes nothing to dist", async () => {
		const base = await start(async ({ write, dev, pages }) => { await write("favicon.svg", "<svg/>"); await write("data/index.json", JSON.stringify({ dev, pages })); });
		const svg = await fetch(`${base}/favicon.svg`);
		expect(svg.status).toBe(200);
		expect(svg.headers.get("content-type")).toContain("image/svg+xml");
		expect(await svg.text()).toBe("<svg/>");
		expect(await (await fetch(`${base}/data/index.json`)).json()).toEqual({ dev: true, pages: ["index"] });
		expect((await fetch(`${base}/nope.txt`)).status).toBe(404);
		expect(await exists("dist")).toBe(false);
	});
	it("runs once, not for every request, and again after a change", async () => {
		globalThis.__afterRuns = 0;
		const base = await start(async ({ write }) => { globalThis.__afterRuns++; await write("a.txt", "A"); });
		for (let i = 0; i < 3; i++) await fetch(`${base}/a.txt`);
		await fetch(`${base}/`);
		await fetch(`${base}/index.html`);
		expect(globalThis.__afterRuns).toBe(1);
		await writeFile(join(dir, "index.arcm"), "[h1]Hi 2[end]\n");
		for (let i = 0; i < 80 && (await (await fetch(`${base}/a.txt`)).status) === 200 && globalThis.__afterRuns < 2; i++) await new Promise((r) => setTimeout(r, 50));
		expect(globalThis.__afterRuns).toBeGreaterThanOrEqual(2);
		delete globalThis.__afterRuns;
	});
	it("a function that throws shows its message with a 500 and the page still works", async () => {
		const base = await start(() => { throw new Error("catalog is missing"); });
		const r = await fetch(`${base}/a.txt`);
		expect(r.status).toBe(500);
		expect(await r.text()).toContain("afterBuild: catalog is missing");
		expect(await (await fetch(`${base}/`)).text()).toContain("<h1>Hi</h1>");
	});
	it("a setting that is not a function stops the server from starting", async () => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-after-dev-"));
		expect(() => createDevServer({ root: dir, port: 0, config: { afterBuild: "x" } })).toThrow(/afterBuild must be a function/);
	});
});
