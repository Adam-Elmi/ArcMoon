// ###################
// check.ignoreLinks: links a server answers are not reported as broken
// ###################

import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkSite, normalizeCheckSetting } from "../node/check.js";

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
const site = async (config = "export default {};\n") => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-check-links-"));
	await mkdir(join(dir, "dist/book"), { recursive: true });
	const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body><main><h1>T</h1><a href="/data/books/a.pdf">pdf</a> <a href="/auth/google">in</a> <a href="/gone.html">gone</a></main></body></html>';
	await writeFile(join(dir, "dist/index.html"), page);
	await writeFile(join(dir, "dist/book/a.html"), page.replace('href="/data/books/a.pdf"', 'href="../data/books/a.pdf"'));
	await writeFile(join(dir, "arcmoon.config.js"), config);
};

describe("normalizeCheckSetting", () => {
	it("nothing set is an empty list", () => {
		expect(normalizeCheckSetting(undefined)).toEqual({ ignoreLinks: [] });
		expect(normalizeCheckSetting({})).toEqual({ ignoreLinks: [] });
	});
	it("names what is wrong", () => {
		expect(() => normalizeCheckSetting("x")).toThrow(/check must be like/);
		expect(() => normalizeCheckSetting({ ignoreLink: [] })).toThrow(/"ignoreLink" is not a setting/);
		expect(() => normalizeCheckSetting({ ignoreLinks: "/data/" })).toThrow(/must be a list/);
		expect(() => normalizeCheckSetting({ ignoreLinks: ["data/"] })).toThrow(/ignoreLinks\[0\] must be the start of a path/);
		expect(() => normalizeCheckSetting({ ignoreLinks: ["//cdn"] })).toThrow(/ignoreLinks\[0\]/);
	});
});

describe("checkSite with ignoreLinks", () => {
	it("skips links that start with a listed path, whatever the page's folder, and still reports the others", async () => {
		await site();
		const all = await checkSite(join(dir, "dist"));
		expect(all.findings.filter((f) => f.rule === "broken-link")).toHaveLength(6);
		const some = await checkSite(join(dir, "dist"), { ignoreLinks: ["/data/", "/auth/"] });
		expect(some.findings.map((f) => f.message)).toEqual([expect.stringContaining('"/gone.html"'), expect.stringContaining('"/gone.html"')]);
	});
});

describe("arcmoon check with the check setting", () => {
	it("leaves the listed links out and keeps the exit code for the rest", async () => {
		await site("export default { check: { ignoreLinks: ['/data/', '/auth/'] } };\n");
		const r = await run(dir, ["check"]);
		expect(r.out).not.toContain("/data/");
		expect(r.out).not.toContain("/auth/");
		expect(r.out).toContain("/gone.html");
		expect(r.code).not.toBe(0);
	});
	it("a bad setting stops with a message", async () => {
		await site("export default { check: { ignoreLinks: 'x' } };\n");
		const r = await run(dir, ["check"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("check.ignoreLinks must be a list");
	});
});

// ###################
// A link that a rewrite answers is not broken
// ###################
describe("rewrites", () => {
	const site = async (files) => {
		const dir = await mkdtemp(join(tmpdir(), "arcmoon-check-rw-"));
		for (const [name, text] of Object.entries(files)) {
			await mkdir(join(dir, name, ".."), { recursive: true });
			await writeFile(join(dir, name), text);
		}
		return dir;
	};
	const HEAD = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>';
	const rewrites = [{ from: "/read/:id", to: "/read.html" }];

	it("/read/<id>.html is fine when read.html is in the site", async () => {
		const dir = await site({ "index.html": `${HEAD}<a href="/read/x.html">Read</a><a href="/read/y">Read y</a></body></html>`, "read.html": `${HEAD}<p>r</p></body></html>` });
		const without = await checkSite(dir, {});
		expect(without.findings.filter((f) => f.rule === "broken-link")).toHaveLength(2);
		const withRewrites = await checkSite(dir, { rewrites });
		expect(withRewrites.findings.filter((f) => f.rule === "broken-link")).toHaveLength(0);
		await rm(dir, { recursive: true, force: true });
	});

	it("a link that no rewrite answers is still broken", async () => {
		const dir = await site({ "index.html": `${HEAD}<a href="/nope/x.html">x</a></body></html>`, "read.html": `${HEAD}<p>r</p></body></html>` });
		const result = await checkSite(dir, { rewrites });
		expect(result.findings.filter((f) => f.rule === "broken-link")).toHaveLength(1);
		await rm(dir, { recursive: true, force: true });
	});
});
