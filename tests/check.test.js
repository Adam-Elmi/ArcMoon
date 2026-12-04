// ###################
// arcmoon check: mistakes in a built site
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { checkSite, checkSources, RULES } from "../node/check.js";
import { existsSync } from "node:fs";

let dir;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-check-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const site = async (files) => {
	for (const [name, text] of Object.entries(files)) {
		await mkdir(dirname(join(dir, name)), { recursive: true });
		await writeFile(join(dir, name), text);
	}
};
const page = (body) => `<!doctype html><html lang="en"><head><title>t</title></head><body>${body}</body></html>`;
const run = async (options) => (await checkSite(dir, options)).findings;
const rules = (findings) => findings.map((f) => f.rule);

describe("checkSite: links", () => {
	it("passes a site where everything exists", async () => {
		await site({
			"index.html": page(`<a href="/about">About</a> <a href="about.html">again</a> <a href="/blog/">Blog</a> <a href="/files/cv.pdf">CV</a> <img src="/img/logo.png" alt="Logo">`),
			"about.html": page(`<a href="/">Home</a>`),
			"blog/index.html": page(`<a href="../about">About</a>`),
			"files/cv.pdf": "pdf",
			"img/logo.png": "png"
		});
		expect(await run()).toEqual([]);
	});

	it("finds a link to a page that isn't there, with its position", async () => {
		await site({ "index.html": page(`<p>x</p>\n<a href="/team">Team</a>`) });
		const [f] = await run();
		expect(f).toMatchObject({ rule: "broken-link", severity: "error" });
		expect(f.message).toBe(`<a href="/team"> points to a page or file that isn't in the site`);
		expect(f.position.line).toBe(1);
		expect(f.file).toMatch(/index\.html$/);
	});

	it("resolves relative links from the page's own folder", async () => {
		await site({
			"docs/guide/index.html": page(`<a href="../intro.html">ok</a> <a href="missing.html">bad</a>`),
			"docs/intro.html": page("")
		});
		const found = await run();
		expect(found).toHaveLength(1);
		expect(found[0].message).toContain(`missing.html`);
	});

	it("ignores other sites, mailto:, tel:, data: and empty links", async () => {
		await site({ "index.html": page(`<a href="https://example.com/x">a</a> <a href="//cdn.example.com/y">b</a> <a href="mailto:a@b.c">c</a> <a href="tel:123">d</a> <a href="javascript:void(0)">e</a> <a href="">f</a>`) });
		expect(await run()).toEqual([]);
	});

	it("ignores a query string, and decodes %20", async () => {
		await site({ "index.html": page(`<a href="/a.html?x=1">a</a> <a href="/my%20file.pdf">b</a> <a href="/bad%zz.html">c</a>`), "a.html": page(""), "my file.pdf": "x" });
		const found = await run();
		expect(found).toHaveLength(1);
		expect(found[0].message).toContain("bad%zz.html");
	});

	it("checks #anchors on this page and on other pages", async () => {
		await site({
			"index.html": page(`<h2 id="top-part">x</h2><a href="#top-part">ok</a> <a href="#nope">bad</a> <a href="#">top</a> <a href="/other#intro">ok</a> <a href="/other#gone">bad</a>`),
			"other.html": page(`<h1 id="intro">x</h1><a name="old">y</a>`)
		});
		const found = await run();
		expect(found.map((f) => f.message)).toEqual([
			`<a href="#nope"> points to #nope, which isn't on this page`,
			`<a href="/other#gone"> points to #gone, which isn't on /other.html`
		]);
	});

	it("stops at the top of the site like a browser, and never reads outside the folder", async () => {
		await site({ "index.html": page(`<a href="../../../etc/passwd">x</a> <img src="../logo.png" alt=""> <img src="../../missing.png" alt="">`), "logo.png": "" });
		const found = await run();
		// ../logo.png from the top is /logo.png (it exists); the other two don't exist inside the site
		expect(found.map((f) => f.message)).toEqual([
			`<a href="../../../etc/passwd"> points to a page or file that isn't in the site`,
			`<img src="../../missing.png"> is not in the site`
		]);
	});
});

describe("checkSite: files", () => {
	it("finds missing images, scripts, stylesheets, posters and srcset files", async () => {
		await site({
			"index.html": page(
				`<link rel="stylesheet" href="/a.css"><script src="/a.js"></script><img src="/a.png" alt="" srcset="/a-1x.png 1x, /a-2x.png 2x"><video poster="/p.jpg"><source src="/v.mp4"></video>`
			),
			"a.css": "", "a.js": "", "a.png": "", "a-1x.png": ""
		});
		const found = await run();
		expect(rules(found)).toEqual(["missing-file", "missing-file", "missing-file"]);
		expect(found.map((f) => f.message).join("\n")).toMatch(/a-2x\.png[\s\S]*p\.jpg[\s\S]*v\.mp4/);
	});

	it("does not check canonical or preconnect links", async () => {
		await site({ "index.html": page(`<link rel="canonical" href="/gone"><link rel="preconnect" href="/x"><link rel="icon" href="/favicon.ico">`) });
		expect((await run()).map((f) => f.message)).toEqual([`<link href="/favicon.ico"> is not in the site`]);
	});
});

describe("checkSite: ids and empty links", () => {
	it("reports an id used twice, as a warning", async () => {
		await site({ "index.html": page(`<p id="x">a</p>\n<p id="x">b</p>`) });
		const [f] = await run();
		expect(f).toMatchObject({ rule: "duplicate-id", severity: "warning" });
		expect(f.position.line).toBe(1);
		// ids inside a <template> are not on the page
		await site({ "t.html": page(`<p id="y">a</p><template><p id="y">b</p></template>`) });
		expect((await run()).filter((x) => x.file.endsWith("t.html"))).toEqual([]);
	});

	it("reports a link nobody can name, but not one with text, a label, an alt or a title", async () => {
		await site({
			"index.html": page(
				`<a href="/">Home</a><a href="/" aria-label="Home"></a><a href="/"><img src="/i.png" alt="Home"></a><a href="/" title="Home"></a><a href="/"><svg><title>Home</title></svg></a>` +
					`<a href="/"></a><a href="/"><img src="/i.png" alt=""></a><a href="/"> </a>`
			),
			"i.png": ""
		});
		const found = await run();
		expect(rules(found)).toEqual(["empty-link", "empty-link", "empty-link"]);
	});
});

describe("checkSite: accessibility and head", () => {
	it("img-alt: a missing alt is reported, an empty one is not", async () => {
		await site({ "index.html": page(`<img src="/a.png" alt="A"><img src="/b.png" alt=""><img src="/c.png">`), "a.png": "", "b.png": "", "c.png": "" });
		const found = await run();
		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ rule: "img-alt", severity: "warning" });
		expect(found[0].message).toBe(`<img src="/c.png"> has no alt attribute (write alt="" if the picture is only decoration)`);
	});

	it("html-lang: reports a missing or empty lang, at the <html> tag", async () => {
		await site({
			"a.html": `<!doctype html>\n<html><head><title>t</title></head><body></body></html>`,
			"b.html": `<!doctype html><html lang=""><head><title>t</title></head></html>`,
			"c.html": `<!doctype html><html lang="so"><head><title>t</title></head></html>`
		});
		const found = await run();
		expect(found.map((f) => `${f.file.split("/").pop()} ${f.rule}`)).toEqual(["a.html html-lang", "b.html html-lang"]);
		expect(found[0].position).toEqual({ line: 1, character: 0 });
	});

	it("title: reports a missing or an empty title, and ignores an svg <title>", async () => {
		await site({
			"a.html": `<!doctype html><html lang="en"><head></head><body></body></html>`,
			"b.html": `<!doctype html><html lang="en"><head><title>  </title></head></html>`,
			"c.html": `<!doctype html><html lang="en"><head><title>Hi</title></head></html>`,
			"d.html": `<!doctype html><html lang="en"><head></head><body><svg><title>icon</title></svg></body></html>`
		});
		const found = await run();
		expect(found.map((f) => `${f.file.split("/").pop()}: ${f.message}`)).toEqual([
			"a.html: this page has no <title>",
			"b.html: this page's <title> is empty",
			"d.html: this page has no <title>"
		]);
	});

	it("does not ask a piece of a page (no doctype, no <html>) for a lang or a title", async () => {
		await site({ "partial.html": `<nav><a href="/">Home</a></nav>`, "index.html": page("") });
		expect(await run()).toEqual([]);
	});

	it("a page with a doctype but no <html> tag still needs a title", async () => {
		await site({ "x.html": `<!doctype html><p>hi</p>` });
		expect(rules(await run())).toEqual(["html-lang", "title"]);
	});

	it("ignore works for the new rules", async () => {
		await site({ "x.html": `<!doctype html><html><body><img src="/a.png"></body></html>`, "a.png": "" });
		expect(rules(await run())).toEqual(["html-lang", "title", "img-alt"]);
		expect(await run({ ignore: ["html-lang", "title", "img-alt"] })).toEqual([]);
	});
});

describe("checkSite: big files", () => {
	// vfile-location rescans a file once per line, so cost grows with lines x size unless node/check.js gives the parser CRLF breaks.
	// Compare 5 times more lines under the same load: linear is about 5x, the slow way is about 20x. (No fixed time: a busy machine can't fail it.)
	const timeIt = async (lines) => {
		await rm(join(dir, "index.html"), { force: true });
		const body = Array.from({ length: lines }, (_, i) => `<p>line ${i} ${"x".repeat(40)}</p>`).join("\n");
		await site({ "index.html": page(body + `\n<a href="/nope">x</a>`) });
		const started = performance.now();
		const [f] = await run();
		expect(f.position.line).toBe(lines); // the position is right in a big file
		return performance.now() - started;
	};

	it("grows in step with the size of the file", async () => {
		await timeIt(2000); // warm up
		const small = await timeIt(16000);
		const big = await timeIt(80000);
		expect(big / small).toBeLessThan(12);
	}, 120000);
});

describe("checkSite: options", () => {
	it("ignore turns a rule off, and an unknown rule is an error", async () => {
		await site({ "index.html": page(`<a href="/x">x</a><p id="a"></p><p id="a"></p>`) });
		expect(rules(await run())).toEqual(["broken-link", "duplicate-id"]);
		expect(rules(await run({ ignore: ["duplicate-id"] }))).toEqual(["broken-link"]);
		await expect(checkSite(dir, { ignore: ["nope"] })).rejects.toThrow(/unknown rule "nope".*broken-link/);
	});

	it("skips hidden folders and node_modules, and counts files and pages", async () => {
		await site({ "index.html": page(""), ".git/x.html": page(`<a href="/z">z</a>`), "node_modules/p/i.html": page(`<a href="/z">z</a>`), "a.txt": "" });
		const r = await checkSite(dir);
		expect(r).toMatchObject({ pages: 1, files: 2 });
		expect(r.findings).toEqual([]);
	});

	it("knows its rules", () => {
		expect(RULES).toEqual({
			"broken-link": "error",
			"missing-file": "error",
			"duplicate-id": "warning",
			"empty-link": "warning",
			"img-alt": "warning",
			"html-lang": "warning",
			"title": "warning",
			"syntax": "error",
			"import": "error",
			"markup": "warning"
		});
	});
});

describe("checkSources: the .arcm files before a build", () => {
	const src = async (files, options = {}) => {
		await site(files);
		return checkSources(Object.keys(files).filter((f) => f.endsWith(".arcm")).map((f) => join(dir, f)), { cwd: dir, ...options });
	};

	it("passes good files", async () => {
		const r = await src({ "a.arcm": `[import = B: "./b.arcm" !][B!]`, "b.arcm": `[p]hi[end]` });
		expect(r.files).toBe(2);
		expect(r.findings).toEqual([]);
	});

	it("syntax: a block that isn't closed, at its position", async () => {
		const { findings } = await src({ "bad.arcm": `[div]\n[p]x` });
		expect(findings).toEqual([
			{ rule: "syntax", severity: "error", file: "bad.arcm", position: { line: 1, character: 4 }, message: "[p] opened at 2:1 is missing [end]" }
		]);
	});

	it("import: a file that isn't there, a circular import, and a wrong kind of file", async () => {
		const { findings } = await src({
			"missing.arcm": `[import = A: "./nope.arcm" !][A!]`,
			"loop1.arcm": `[import = B: "./loop2.arcm" !][B!]`,
			"loop2.arcm": `[import = A: "./loop1.arcm" !][A!]`,
			"txt.arcm": `[import = A: "./x.txt" !][A!]`
		});
		expect(rules(findings)).toEqual(["import", "import", "import", "import"]);
		const byFile = Object.fromEntries(findings.map((f) => [f.file, f.message]));
		expect(byFile["missing.arcm"]).toMatch(/^can't read "\.\/nope\.arcm"/);
		// the report is on the file that holds the repeated import; both files appear in the loop
		const loops = findings.filter((f) => f.message.startsWith("circular import: "));
		expect(loops).toHaveLength(2);
		for (const f of loops) expect(f.message).toMatch(/loop1\.arcm.*loop2\.arcm|loop2\.arcm.*loop1\.arcm/);
		expect(byFile["txt.arcm"]).toBe(`[import] only loads .arcm files, got "./x.txt"`);
	});

	it("markup: unknown tags are warnings, and a component used by many pages is reported once", async () => {
		const { findings } = await src({
			"c.arcm": `[frobnicate]x[end]`,
			"p1.arcm": `[import = C: "./c.arcm" !][C!]`,
			"p2.arcm": `[import = C: "./c.arcm" !][C!]`
		});
		const own = findings.filter((f) => f.file === "c.arcm");
		expect(own).toHaveLength(1);
		expect(own[0]).toMatchObject({ rule: "markup", severity: "warning", message: "[frobnicate] is not an HTML element or an imported component" });
		expect(findings.every((f) => f.rule === "markup")).toBe(true);
	});

	it("runs no code, even a ${ }$ block that writes a file", async () => {
		const marker = join(dir, "ran.txt");
		const { findings } = await src({
			"danger.arcm": `\${ import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "x"); }$[p]x[end]`,
			"rt.arcm": `runtime \${ document.title = "x"; }$[p]x[end]`
		});
		expect(findings).toEqual([]);
		expect(existsSync(marker)).toBe(false);
	});

	it("ignore works, and unknown rules are rejected", async () => {
		const files = { "bad.arcm": `[div]`, "t.arcm": `[frobnicate]x[end]` };
		expect(rules((await src(files)).findings)).toEqual(["syntax", "markup"]);
		expect(rules((await src(files, { ignore: ["markup"] })).findings)).toEqual(["syntax"]);
		await expect(src(files, { ignore: ["nope"] })).rejects.toThrow(/unknown rule "nope"/);
	});

	it("uses importAliases", async () => {
		const files = { "lib/Card.arcm": `[p]card[end]`, "page.arcm": `[import = Card: "@lib/Card.arcm" !][Card!]` };
		expect((await src(files)).findings.map((f) => f.rule)).toEqual(["import"]);
		await site({});
		expect((await checkSources([join(dir, "page.arcm")], { cwd: dir, importAliases: { "@lib": join(dir, "lib") } })).findings).toEqual([]);
	});
});
