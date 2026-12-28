// ###################
// arcmoon.config.json: settings that are only data
// ###################

import { describe, it, expect, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig, getResolvedConfigPath } from "../cli/helpers/config.js";
import { createDevServer } from "../cli/helpers/devserver.js";

const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const strip = (text) => text.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");
const run = (cwd, args) => new Promise((resolve) => {
	const c = spawn(process.execPath, [CLI, ...args], { cwd });
	let out = ""; c.stdout.on("data", (d) => out += d); c.stderr.on("data", (d) => out += d);
	c.on("close", (code) => resolve({ code, out: strip(out) }));
});

let dir;
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const project = async (files = {}) => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-cfgjson-"));
	await mkdir(join(dir, "pages"));
	await writeFile(join(dir, "pages", "index.arcm"), "[h1]Home[end]\n");
	await writeFile(join(dir, "pages", "404.arcm"), "[h1]Lost[end]\n");
	for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
};

describe("loadConfig with arcmoon.config.json", () => {
	it("reads the settings, and show --path-config names the file", async () => {
		await project({ "arcmoon.config.json": '{ "site": "https://example.com", "timeout": 9000, "bundle": ["x"] }' });
		expect(await loadConfig(dir)).toEqual({ site: "https://example.com", timeout: 9000, bundle: ["x"] });
		expect(getResolvedConfigPath()).toBe(join(dir, "arcmoon.config.json"));
	});
	it("a BOM at the start is fine, and an editor's $schema line is harmless", async () => {
		await project({ "arcmoon.config.json": '\uFEFF{ "$schema": "https://example.com/schema.json", "site": "https://example.com" }' });
		expect((await loadConfig(dir)).site).toBe("https://example.com");
	});
	it("no config file at all is still the default settings", async () => {
		await project();
		expect(await loadConfig(dir)).toEqual({});
		expect(getResolvedConfigPath()).toBeNull();
	});
	it("arcmoon.config.js works as before", async () => {
		await project({ "arcmoon.config.js": 'export default { site: "https://js.example.com" };\n' });
		expect((await loadConfig(dir)).site).toBe("https://js.example.com");
		expect(getResolvedConfigPath()).toBe(join(dir, "arcmoon.config.js"));
	});
	it("both files: it stops and says why", async () => {
		await project({ "arcmoon.config.js": "export default {};\n", "arcmoon.config.json": "{}" });
		await expect(loadConfig(dir)).rejects.toThrow(/both arcmoon\.config\.js and arcmoon\.config\.json are in .*Keep one of them/);
	});
	it("a mistake in the JSON says where", async () => {
		await project({ "arcmoon.config.json": '{\n  "site": "x",\n}\n' });
		await expect(loadConfig(dir)).rejects.toThrow(/arcmoon\.config\.json is not valid JSON: .*\(line 3 column 1\)/);
	});
	it("an empty file, and something that is not an object", async () => {
		await project({ "arcmoon.config.json": "  \n" });
		await expect(loadConfig(dir)).rejects.toThrow(/is empty\. Write \{\} for the default settings/);
		for (const text of ["[]", "null", "42", '"x"']) {
			await writeFile(join(dir, "arcmoon.config.json"), text);
			await expect(loadConfig(dir)).rejects.toThrow(/must be an object/);
		}
	});
	it("pages made from data need a function, so JSON says to use the .js file", async () => {
		await project({ "arcmoon.config.json": '{ "pages": [] }' });
		await expect(loadConfig(dir)).rejects.toThrow(/"pages" can't be used here\. It needs a function \(paths\), which JSON can't hold\. Use arcmoon\.config\.js/);
	});
});

describe("the CLI with arcmoon.config.json", () => {
	it("build uses it: sitemap, rewrites and the 404 page in arcmoon.json", async () => {
		await project({ "arcmoon.config.json": '{ "site": "https://example.com", "rewrites": [{ "from": "/u/:h", "to": "/index.html" }], "notFound": "404.html" }' });
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		expect(await readFile(join(dir, "dist", "sitemap.xml"), "utf8")).toContain("https://example.com/");
		const m = JSON.parse(await readFile(join(dir, "dist", "arcmoon.json"), "utf8"));
		expect(m.notFound).toBe("404.html");
		expect(m.rewrites).toEqual([{ from: "/u/:h", to: "/index.html" }]);
	});
	it("a config written in the Playground works as it is", async () => {
		await project({ "arcmoon.config.json": JSON.stringify({ importAliases: { "@": "./" }, removeComments: true, timeout: 5000, outDir: "dist", bundle: [], packages: {}, props: {}, env: {}, baseUrl: null, externalScripts: false, externalStyles: false }, null, 2) });
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		expect(await readFile(join(dir, "dist", "index.html"), "utf8")).toContain("<h1>Home</h1>");
	});
	it("outDir from the JSON is used", async () => {
		await project({ "arcmoon.config.json": '{ "outDir": "out" }' });
		expect((await run(dir, ["build", "pages"])).code).toBe(0);
		expect(await readFile(join(dir, "out", "index.html"), "utf8")).toContain("Home");
	});
	it("both files stop the command with the message", async () => {
		await project({ "arcmoon.config.js": "export default {};\n", "arcmoon.config.json": "{}" });
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("Keep one of them");
	});
});

describe("dev server with arcmoon.config.json", () => {
	let dev, base;
	afterEach(async () => { await dev?.close(); });
	const start = async () => {
		dev = createDevServer({ root: dir, pagesDir: join(dir, "pages"), port: 0, host: "127.0.0.1", config: await loadConfig(dir) });
		base = `http://127.0.0.1:${(await dev.listen()).port}`;
	};
	it("the file itself is never served", async () => {
		await project({ "arcmoon.config.json": '{ "site": "https://example.com" }' });
		await start();
		expect((await fetch(`${base}/arcmoon.config.json`)).status).toBe(404);
	});
	it("a change to the file is read again: the 404 page appears without a restart", async () => {
		await project({ "arcmoon.config.json": "{}" });
		await start();
		expect(await (await fetch(`${base}/nothing`)).text()).toContain("Create it and this page reloads");
		await writeFile(join(dir, "arcmoon.config.json"), '{ "notFound": "404.html" }');
		await vi.waitFor(async () => {
			const r = await fetch(`${base}/nothing`);
			expect(r.status).toBe(404);
			expect(await r.text()).toContain("<h1>Lost</h1>");
		}, { timeout: 8000, interval: 200 });
	});
});
