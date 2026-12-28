// ###################
// Files that HTML attributes point at (<img src="logo.svg">) are copied with a hash, like url() in CSS
// ###################

import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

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
const project = async (files, config = "export default {};\n") => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-attr-"));
	const all = { "pages/img/logo.svg": "SVG1", "pages/pic.png": "PNG1", "arcmoon.config.js": config, ...files };
	for (const [name, text] of Object.entries(all)) { await mkdir(join(dir, name, ".."), { recursive: true }); await writeFile(join(dir, name), text); }
};
const page = (file = "index") => readFile(join(dir, `dist/${file}.html`), "utf8");
const assets = async () => (await readdir(join(dir, "dist/assets")).catch(() => [])).filter((f) => !f.startsWith("."));

describe("files that attributes point at", () => {
	it("copies a relative file that exists and rewrites the attribute", async () => {
		await project({ "pages/index.arcm": '[img = src: "img/logo.svg", alt: "Logo" !]\n' });
		const r = await run(dir, ["build", "pages"]);
		expect(r.code).toBe(0);
		const html = await page();
		const name = (await assets()).find((f) => f.startsWith("logo-") && f.endsWith(".svg"));
		expect(name).toBeTruthy();
		expect(html).toContain(`src="./assets/${name}"`);
		expect(await readFile(join(dir, "dist/assets", name), "utf8")).toBe("SVG1");
	});
	it("keeps ?query and #fragment, and writes one copy for pages that use the same file", async () => {
		await project({ "pages/index.arcm": '[img = src: "pic.png?v=2", alt: "" !]\n[img = src: "pic.png#a", alt: "" !]\n', "pages/two.arcm": '[img = src: "pic.png", alt: "" !]\n' });
		await run(dir, ["build", "pages"]);
		const png = (await assets()).filter((f) => f.endsWith(".png"));
		expect(png).toHaveLength(1);
		expect(await page()).toContain(`src="./assets/${png[0]}?v=2"`);
		expect(await page()).toContain(`src="./assets/${png[0]}#a"`);
		expect(await page("two")).toContain(`src="./assets/${png[0]}"`);
	});
	it("a page in a folder gets a path that goes up to the assets", async () => {
		await project({ "pages/index.arcm": "[h1]x[end]\n", "pages/admin/x.arcm": '[img = src: "../img/logo.svg", alt: "" !]\n' });
		await run(dir, ["build", "pages", "-r"]);
		expect(await page("admin/x")).toMatch(/src="\.\.\/assets\/logo-[A-Z0-9]{8}\.svg"/);
	});
	it("uses base when it is set", async () => {
		await project({ "pages/index.arcm": '[img = src: "pic.png", alt: "" !]\n' }, "export default { base: '/site/' };\n");
		await run(dir, ["build", "pages"]);
		expect(await page()).toMatch(/src="\/site\/assets\/pic-[A-Z0-9]{8}\.png"/);
	});
	it("also video poster, source, audio, track and link href", async () => {
		await project({ "pages/index.arcm": '[video = poster: "pic.png"][source = src: "img/logo.svg" !][end]\n[audio = src: "pic.png"][end]\n[link = rel: "icon", href: "img/logo.svg" !]\n' });
		await run(dir, ["build", "pages"]);
		const html = await page();
		expect(html).not.toContain('poster="pic.png"');
		expect(html).not.toContain('href="img/logo.svg"');
		expect(html.match(/\.\/assets\/(pic|logo)-/g)).toHaveLength(4);
	});
	it("leaves everything else as written", async () => {
		await project({ "pages/index.arcm": '[img = src: "missing.png", alt: "" !]\n[img = src: "/abs.png", alt: "" !]\n[img = src: "https://x.dev/a.png", alt: "" !]\n[img = src: "data:image/gif;base64,R0lG", alt: "" !]\n[img = src: "//cdn.dev/a.png", alt: "" !]\n[a = href: "pic.png"]dl[end]\n' });
		await run(dir, ["build", "pages"]);
		const html = await page();
		for (const kept of ['src="missing.png"', 'src="/abs.png"', 'src="https://x.dev/a.png"', 'src="data:image/gif;base64,R0lG"', 'src="//cdn.dev/a.png"', 'href="pic.png"']) expect(html).toContain(kept);
		expect(await assets()).toEqual([]);
	});
	it("a path made by build-time code is copied too", async () => {
		await project({ "pages/index.arcm": '[img = src: ${ "pic" + ".png" }$, alt: "" !]\n' });
		await run(dir, ["build", "pages"]);
		expect(await page()).toMatch(/src="\.\/assets\/pic-[A-Z0-9]{8}\.png"/);
	});
	it("a second build keeps the copied file, and a file no page uses any more is removed", async () => {
		await project({ "pages/index.arcm": '[img = src: "pic.png", alt: "" !]\n' });
		await run(dir, ["build", "pages"]);
		await run(dir, ["build", "pages"]);
		expect(await assets()).toHaveLength(1);
		await writeFile(join(dir, "pages/index.arcm"), "[h1]x[end]\n");
		await run(dir, ["build", "pages"]);
		expect(await assets()).toEqual([]);
	});
});
