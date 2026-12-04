// ###################
// compile() and the fetch cache: off unless asked, and runs can't affect each other
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import http from "node:http";
import { mkdtemp, writeFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ArcMoon from "../node/compiler.js";

let dir;
let api;
let origin;
let hits;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-fcapi-"));
	hits = 0;
	api = http.createServer((_req, res) => {
		hits++;
		res.writeHead(200, { "content-type": "text/plain" });
		res.end(`hit ${hits}`);
	});
	await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
	origin = `http://127.0.0.1:${api.address().port}`;
	await writeFile(join(dir, "page.arcm"), `\${ const text = await (await fetch("${origin}/x")).text(); }$[p]\${ text }$[end]`);
});
afterEach(async () => {
	await new Promise((resolve) => api.close(resolve));
	await rm(dir, { recursive: true, force: true });
});

const compile = (fetchCache) => new ArcMoon({ filename: join(dir, "page.arcm"), cwd: dir, fetchCache }).compile();
const saved = () => readdir(join(dir, "cache/fetch")).catch(() => []);

describe("compile() and fetchCache", () => {
	it("without fetchCache nothing is cached: every compile reaches the network", async () => {
		expect(await compile()).toContain("hit 1");
		expect(await compile()).toContain("hit 2");
		expect(hits).toBe(2);
		expect(await saved()).toEqual([]);
	});

	it("with fetchCache the second compile can run offline", async () => {
		const cache = { mode: "default", dir: join(dir, "cache"), headers: [], stats: { network: 0, cache: 0 } };
		expect(await compile(cache)).toContain("hit 1");
		expect(await compile({ ...cache, mode: "offline", stats: cache.stats })).toContain("hit 1");
		expect(hits).toBe(1);
		expect(cache.stats).toEqual({ network: 1, cache: 1 });
	});

	it("an offline run and a plain run at the same time don't affect each other", async () => {
		const offline = { mode: "offline", dir: join(dir, "cache"), headers: [] };
		const [a, b] = await Promise.allSettled([compile(offline), compile()]);
		expect(a.status).toBe("rejected");
		expect(String(a.reason.message)).toContain("is not in the cache (--offline)");
		expect(b.status).toBe("fulfilled"); // the plain run still reached the network
		expect(b.value).toContain("hit 1");
	});

	it("fetch warnings reach onWarning with the file", async () => {
		const cache = { mode: "default", dir: join(dir, "cache"), headers: [] };
		await compile(cache);
		await new Promise((resolve) => api.close(resolve));
		const warnings = [];
		const html = await new ArcMoon({ filename: join(dir, "page.arcm"), cwd: dir, fetchCache: cache, onWarning: (w) => warnings.push(w) }).compile();
		api = http.createServer(); // so afterEach has something to close
		await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
		expect(html).toContain("hit 1");
		expect(warnings).toHaveLength(1);
		expect(warnings[0].source).toBe(join(dir, "page.arcm"));
		expect(warnings[0].message).toMatch(/failed \(.+\); using the copy from/);
	});
});
