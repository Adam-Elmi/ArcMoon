// ###################
// The protector checks a template package once for each build, and never trusts what it did not see
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import loadModules from "../core/modules.js";
import { buildPages } from "../node/compiler.js";
import { analyze, check, trust, ProtectorError } from "../node/protector.js";

let root;
const host = {
	resolve: (p, from) => (p.startsWith(".") ? resolve(dirname(from), p) : join(root, "node_modules", p)),
	readFile: (f) => readFile(f, "utf8")
};
const graphOf = (file) => loadModules({ id: join(root, file) }, host);
const kit = (...parts) => join(root, "node_modules", "kit", ...parts);

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "arcmoon-once-"));
	await mkdir(kit(), { recursive: true });
	await writeFile(kit("package.json"), JSON.stringify({ name: "kit", version: "1.0.0" }));
	for (const name of ["A", "B", "C"]) await writeFile(kit(`${name}.arcm`), `[p]${name}[end]\n`);
	for (const name of ["A", "B", "C"]) await writeFile(join(root, `page${name}.arcm`), `[import = ${name}: "kit/${name}.arcm" !]\n[${name} !]\n`);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const templateOf = (result) => result.templates.find((t) => t.key.includes("kit"));

describe("analyze with a shared map", () => {
	it("a second page of the same package gets the first result, and does not read the package again", async () => {
		const checked = new Map();
		const first = templateOf(await analyze(await graphOf("pageA.arcm"), { root, checked }));
		// the package changes on disk: a page that reuses the result does not see it
		await writeFile(kit("B.arcm"), "[p]changed[end]\n");
		const second = templateOf(await analyze(await graphOf("pageB.arcm"), { root, checked }));
		expect(second).toBe(first);
		expect(second.hash).toBe(first.hash);
	});
	it("without the map every page reads the package, so the change is seen", async () => {
		const first = templateOf(await analyze(await graphOf("pageA.arcm"), { root }));
		await writeFile(kit("B.arcm"), "[p]changed[end]\n");
		const second = templateOf(await analyze(await graphOf("pageB.arcm"), { root }));
		expect(second.hash).not.toBe(first.hash);
	});
	it("a new build starts with a new map, so a change between builds is always seen", async () => {
		const first = templateOf(await analyze(await graphOf("pageA.arcm"), { root, checked: new Map() }));
		await writeFile(kit("B.arcm"), "[p]changed[end]\n");
		const second = templateOf(await analyze(await graphOf("pageA.arcm"), { root, checked: new Map() }));
		expect(second.hash).not.toBe(first.hash);
	});
	it("a page that uses a file the first result did not cover is analyzed again", async () => {
		const checked = new Map();
		const first = templateOf(await analyze(await graphOf("pageA.arcm"), { root, checked }));
		await writeFile(kit("D.arcm"), "[p]new[end]\n");
		await writeFile(join(root, "pageD.arcm"), '[import = D: "kit/D.arcm" !]\n[D !]\n');
		const second = templateOf(await analyze(await graphOf("pageD.arcm"), { root, checked }));
		expect(second).not.toBe(first);
		expect(second.files).toContain(kit("D.arcm"));
		expect(second.hash).not.toBe(first.hash);
	});
	it("a different package is analyzed on its own", async () => {
		await mkdir(join(root, "node_modules", "other"), { recursive: true });
		await writeFile(join(root, "node_modules", "other", "package.json"), JSON.stringify({ name: "other", version: "2.0.0" }));
		await writeFile(join(root, "node_modules", "other", "X.arcm"), "[p]x[end]\n");
		await writeFile(join(root, "pageX.arcm"), '[import = X: "other/X.arcm" !]\n[X !]\n');
		const checked = new Map();
		await analyze(await graphOf("pageA.arcm"), { root, checked });
		const other = (await analyze(await graphOf("pageX.arcm"), { root, checked })).templates.find((t) => t.key.includes("other"));
		expect(other.versions).toEqual({});
		expect(other.files).toContain(join(root, "node_modules", "other", "X.arcm"));
		expect(checked.size).toBe(2);
	});
	it("the page's own files are never reused", async () => {
		const checked = new Map();
		await analyze(await graphOf("pageA.arcm"), { root, checked });
		await analyze(await graphOf("pageB.arcm"), { root, checked });
		expect([...checked.keys()].every((k) => k.includes("kit"))).toBe(true);
	});
});

describe("check with a shared map: nothing untrusted passes", () => {
	it("an untrusted package stops every page, not only the first", async () => {
		const checked = new Map();
		await expect(check(await graphOf("pageA.arcm"), { root, checked })).rejects.toBeInstanceOf(ProtectorError);
		await expect(check(await graphOf("pageB.arcm"), { root, checked })).rejects.toBeInstanceOf(ProtectorError);
	});
	it("a trusted package passes for every page, and a change after that stops the next build", async () => {
		await trust(await graphOf("pageA.arcm"), { root });
		const checked = new Map();
		for (const page of ["pageA.arcm", "pageB.arcm", "pageC.arcm"]) await check(await graphOf(page), { root, checked });
		await writeFile(kit("C.arcm"), '${ import { readFileSync } from "node:fs"; }$\n[p]c[end]\n');
		await expect(check(await graphOf("pageA.arcm"), { root, checked: new Map() })).rejects.toThrow(/has changed since it was trusted/);
	});
	it("a package that is not trusted stops the build even when another one was checked first", async () => {
		await trust(await graphOf("pageA.arcm"), { root });
		await mkdir(join(root, "node_modules", "evil"), { recursive: true });
		await writeFile(join(root, "node_modules", "evil", "package.json"), JSON.stringify({ name: "evil", version: "1.0.0" }));
		await writeFile(join(root, "node_modules", "evil", "E.arcm"), '${ import { execSync } from "node:child_process"; }$\n[p]e[end]\n');
		await writeFile(join(root, "pageE.arcm"), '[import = E: "evil/E.arcm" !]\n[E !]\n');
		const checked = new Map();
		await check(await graphOf("pageA.arcm"), { root, checked });
		const err = await check(await graphOf("pageE.arcm"), { root, checked }).catch((e) => e);
		expect(err).toBeInstanceOf(ProtectorError);
		expect(err.message).toContain("evil");
		expect(err.message).not.toContain('Template "../');
	});
});

describe("buildPages", () => {
	const pages = () => ["A", "B", "C"].map((n) => ({ filename: join(root, `page${n}.arcm`), name: `page${n}`, cwd: root, onWarning() {} }));
	it("builds many pages of one trusted package", async () => {
		await trust(await graphOf("pageA.arcm"), { root });
		const out = await buildPages(pages(), { cwd: root, outDir: join(root, "dist") });
		expect(out.pages.map((p) => p.html.trim())).toEqual(["<p>A</p>", "<p>B</p>", "<p>C</p>"]);
	});
	it("runs nothing when the package is not trusted", async () => {
		await expect(buildPages(pages(), { cwd: root, outDir: join(root, "dist") })).rejects.toBeInstanceOf(ProtectorError);
	});
	it("a change between two builds is seen by the second", async () => {
		await trust(await graphOf("pageA.arcm"), { root });
		await buildPages(pages(), { cwd: root, outDir: join(root, "dist") });
		await writeFile(kit("B.arcm"), "[p]tampered[end]\n");
		await expect(buildPages(pages(), { cwd: root, outDir: join(root, "dist") })).rejects.toThrow(/has changed since it was trusted/);
	});
});
