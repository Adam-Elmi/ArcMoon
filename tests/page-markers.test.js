// ###################
// A page is written as text when it is evaluated; its <style>, <link> and <script> are put in at the end of the build
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPages } from "../node/compiler.js";

let dir;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "arcm-markers-"));
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

const build = async (files, shared = {}) => {
	for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
	const list = Object.keys(files).map((name) => ({ filename: join(dir, name), name: name.replace(".arcm", "") }));
	return buildPages(list, { cwd: dir, outDir: join(dir, "dist"), ...shared });
};

describe("markers in the page text", () => {
	it("CSS with $ patterns is written as it is", async () => {
		const { pages } = await build({ "a.arcm": "[html][head][style]p::after { content: \"$& $' $1 $$\"; }[end][end][body][p]x[end][end][end]" }, { externalStyles: false });
		const html = pages[0].html;
		expect(html).toContain('content:"$& $\' $1 $$"');
		expect(html).not.toContain("arcm-head");
		expect(html).not.toContain("arcm-body");
	});

	it("a page with no CSS and no script has no marker left", async () => {
		const { pages } = await build({ "a.arcm": "[html][head][title]t[end][end][body][p]x[end][end][end]" });
		expect(pages[0].html).not.toMatch(/arcm-(head|body)-/);
		expect(pages[0].html).toContain("<title>t</title>");
	});

	it("the style link goes at the end of <head> in each page, and pages with the same CSS share one file", async () => {
		const { pages } = await build({
			"a.arcm": "[html][head][title]a[end][style]p { color: red }[end][end][body][p]a[end][end][end]",
			"b.arcm": "[html][head][title]b[end][style]p { color: red }[end][end][body][p]b[end][end][end]"
		}, { externalStyles: true, externalScripts: true });
		for (const p of pages) {
			expect(p.html).toMatch(/<link rel="stylesheet" href="[^"]+"><\/head>/);
			expect(p.html).not.toMatch(/arcm-(head|body)-/);
		}
		// the two pages have the same CSS: one file
		expect(pages[0].html.match(/href="([^"]+)"/)[1]).toBe(pages[1].html.match(/href="([^"]+)"/)[1]);
	});
});
