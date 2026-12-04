// ###################
// B45: a page with runtime code is bundled once; the data of each compile() is filled in
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import ArcMoon from "../node/compiler.js";
import { bundleStats, clearBundleCache } from "../node/runtime.js";

let dir;
beforeEach(async () => {
	clearBundleCache();
	dir = await mkdtemp(join(tmpdir(), "arcmoon-reuse-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const compile = (src, props = {}) => new ArcMoon({ src, cwd: dir, props }).compile();
// jsdom doesn't run module scripts; the bundle has no import/export left
const run = (html) => new JSDOM(html.replace(`<script type="module">`, "<script>"), { runScripts: "dangerously" }).window;

const PAGE = `\${ const { who } = ArcMoon.props(); export const name = who; }$
[h1]\${ who }$[end]
runtime \${ import { signal } from "arcmoon/reactive"; const n = signal(1); window.seen = name; }$
[p]runtime \${ n() }$[end]`;

const counts = async (fn) => {
	const before = { ...bundleStats };
	const result = await fn();
	return { builds: bundleStats.builds - before.builds, reused: bundleStats.reused - before.reused, result };
};

describe("bundle reuse", () => {
	it("the same page with other props is bundled once, and each result has its own data", async () => {
		const first = await counts(() => compile(PAGE, { who: "Ada" }));
		const second = await counts(() => compile(PAGE, { who: "Bo" }));
		expect([first.builds, first.reused]).toEqual([1, 0]);
		expect([second.builds, second.reused]).toEqual([0, 1]);
		expect(run(first.result).seen).toBe("Ada");
		expect(run(second.result).seen).toBe("Bo");
		expect(second.result).toContain("<h1>Bo</h1>");
	});

	it("a reused result is the same as a fresh one", async () => {
		await compile(PAGE, { who: "Ada" });
		const reused = await compile(PAGE, { who: "Bo" });
		clearBundleCache();
		const fresh = await compile(PAGE, { who: "Bo" });
		expect(reused).toBe(fresh);
	});

	it("other runtime code is bundled again", async () => {
		await compile(PAGE, { who: "Ada" });
		const changed = await counts(() => compile(PAGE.replace("signal(1)", "signal(2)"), { who: "Ada" }));
		expect([changed.builds, changed.reused]).toEqual([1, 0]);
	});

	it("a local file that changed on disk is bundled again", async () => {
		const page = `[p]x[end]\nruntime \${ import { label } from "./lib.js"; window.seen = label; }$`;
		await writeFile(join(dir, "lib.js"), `export const label = "one";`);
		expect(run(await compile(page)).seen).toBe("one");
		await writeFile(join(dir, "lib.js"), `export const label = "two-longer";`);
		const again = await counts(() => compile(page));
		expect(again.builds).toBe(1);
		expect(run(again.result).seen).toBe("two-longer");
		const third = await counts(() => compile(page));
		expect([third.builds, third.reused]).toEqual([0, 1]);
	});

	it("a deleted local file is an error again, not a saved bundle", async () => {
		const page = `[p]x[end]\nruntime \${ import { label } from "./lib.js"; window.seen = label; }$`;
		await writeFile(join(dir, "lib.js"), `export const label = "one";`);
		await compile(page);
		await rm(join(dir, "lib.js"));
		await expect(compile(page)).rejects.toThrow(/lib\.js/);
	});

	it("data that looks like a placeholder or a replacement pattern is kept as written", async () => {
		const tricky = "__arcm_use_0__ $& $1 $$ </script><b>";
		await compile(PAGE, { who: "Ada" });
		const html = await compile(PAGE, { who: tricky });
		expect(run(html).seen).toBe(tricky);
		expect(html.match(/<\/script/g)).toHaveLength(1); // only the real closing tag
	});

	it("pages without runtime code don't use the saved bundles", async () => {
		const plain = await counts(() => compile(`[p]\${ 1 + 1 }$[end]`));
		expect([plain.builds, plain.reused]).toEqual([0, 0]);
	});

	it("a page with a runtime error in its data still reports it, and saves nothing for it", async () => {
		await expect(compile(`[p]x[end]\nruntime \${ import x from "left-pad"; }$`)).rejects.toThrow(/left-pad/);
		await expect(compile(`[p]x[end]\nruntime \${ import x from "left-pad"; }$`)).rejects.toThrow(/left-pad/);
	});
});
