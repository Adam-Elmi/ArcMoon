// ###################
// arcmoon build <dir> --recursive: pages in folders inside the folder, named by their path
// ###################

import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from "node:fs/promises";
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
const project = async (config = "export default {};\n") => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-recursive-"));
	const files = { "pages/index.arcm": "[h1]Home[end]\n", "pages/admin.arcm": "[h1]Admin[end]\n", "pages/admin/books.arcm": "[h1]Books[end]\n", "pages/admin/deep/x.arcm": "[h1]Deep[end]\n", "arcmoon.config.js": config };
	for (const [name, text] of Object.entries(files)) { await mkdir(join(dir, name, ".."), { recursive: true }); await writeFile(join(dir, name), text); }
};
const exists = (p) => stat(join(dir, p)).then(() => true, () => false);

describe("arcmoon build --recursive", () => {
	it("without the flag only the files directly in the folder are built, as before", async () => {
		await project();
		await run(dir, ["build", "pages"]);
		expect(await exists("dist/index.html")).toBe(true);
		expect(await exists("dist/admin/books.html")).toBe(false);
	});
	it("builds the folders inside it, named by their path", async () => {
		await project();
		const r = await run(dir, ["build", "pages", "--recursive"]);
		expect(r.code).toBe(0);
		expect(await readFile(join(dir, "dist/admin/books.html"), "utf8")).toContain("<h1>Books</h1>");
		expect(await exists("dist/admin/deep/x.html")).toBe(true);
		expect(await exists("dist/admin.html")).toBe(true);
	});
	it("-r is the short form", async () => {
		await project();
		await run(dir, ["build", "pages", "-r"]);
		expect(await exists("dist/admin/books.html")).toBe(true);
	});
	it("a page from data can't take the name of a page in a folder", async () => {
		await project("export default { pages: [{ template: 'pages/index.arcm', name: 'admin/books', paths: () => [{ props: {} }] }] };\n");
		const r = await run(dir, ["build", "pages", "-r"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain('the page name "admin/books" is made by pages[0] and also by a file in pages');
	});
	it("needs a folder", async () => {
		await project();
		const r = await run(dir, ["build", "pages/index.arcm", "-r"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("--recursive needs a folder");
	});
});
