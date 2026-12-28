// ###################
// i18n: the setting, @translate, attr.translate, arcmoon/i18n, and the page in a browser (jsdom)
// ###################

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import ArcMoon from "../node/compiler.js";
import { loadI18n } from "../node/i18n.js";
import { buildPages } from "../node/compiler.js";
import { flatten, direction } from "../core/i18n.js";
import { uiOf } from "../core/ui.js";

let dir;
const write = (name, text) => {
	mkdirSync(join(dir, "lang"), { recursive: true });
	writeFileSync(join(dir, name), typeof text === "string" ? text : JSON.stringify(text));
};
beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), "arcm-i18n-"));
	write("lang/en.json", { hello: "Hello {name}", nav: { books: "Books", home: "Home" }, search: "Search...", braces: "Use {{x}} like this", needs: "Hi {who}", only: { en: "Only English" } });
	write("lang/so.json", { hello: "Iska waran {name}", nav: { books: "Buugaag", home: "Hoyga" }, search: "Raadi...", braces: "Isticmaal {{x}}", needs: "Salaan {who}" });
	write("lang/ar.json", { nav: { books: "كتب" } });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SETTING = { default: "en", languages: { en: "lang/en.json", so: "lang/so.json", ar: "lang/ar.json" } };
const build = (src, options = {}) => new ArcMoon({ src, cwd: dir, i18n: SETTING, ...options }).compile();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const run = async (src, options = {}, before) => {
	const html = await build(src, { onWarning: () => {}, ...options });
	const dom = new JSDOM(html.replace(`<script type="module">`, "<script>"), { runScripts: "dangerously", pretendToBeVisual: true, url: "http://localhost/", beforeParse: before });
	await wait(30);
	return { html, window: dom.window, doc: dom.window.document };
};
const click = async (window, el) => {
	el.dispatchEvent(new window.Event("click", { bubbles: true }));
	await wait(10);
};
const page = (extra = "") => `[html][head][end][body]
[h1 = @translate: "nav.books"][end]
[input = placeholder.translate: "search", title.translate: "nav.home" !]
${extra}
[end][end]`;
const PAGE = page();

describe("the dictionary files", () => {
	it("flatten: nested keys get dots, and problems are named", () => {
		const problems = [];
		expect(flatten({ a: { b: "x" }, c: "y" }, problems)).toEqual({ "a.b": "x", c: "y" });
		expect(problems).toEqual([]);
		flatten({ n: 5, l: ["a"], z: null, a: { b: "x" }, "a.b": "again" }, problems);
		expect(problems.join("|")).toMatch(/"n" must be text.*got number/);
		expect(problems.join("|")).toMatch(/"l" must be text.*a list/);
		expect(problems.join("|")).toMatch(/"z" must be text.*null/);
		expect(problems.join("|")).toMatch(/"a.b" is written twice/);
	});
	it("loadI18n reads the files, and gives the codes", async () => {
		const i18n = await loadI18n(SETTING, dir);
		expect(i18n.default).toBe("en");
		expect(i18n.codes).toEqual(["en", "so", "ar"]);
		expect(i18n.dict.so["nav.books"]).toBe("Buugaag");
		expect(await loadI18n(undefined, dir)).toBeNull();
	});
	it("a wrong setting says what is wrong", async () => {
		await expect(loadI18n("en", dir)).rejects.toThrow(/i18n must be like/);
		await expect(loadI18n({ default: "en" }, dir)).rejects.toThrow(/i18n.languages must list/);
		await expect(loadI18n({ default: "fr", languages: { en: "lang/en.json" } }, dir)).rejects.toThrow(/i18n.default must be one of en, got "fr"/);
		await expect(loadI18n({ default: "x", languages: { x: "lang/en.json" } }, dir)).rejects.toThrow(/"x" is not a language code/);
		await expect(loadI18n({ default: "en", languages: { en: "lang/en.txt" } }, dir)).rejects.toThrow(/must be the path of a .json file/);
		await expect(loadI18n({ default: "en", languages: { en: "lang/none.json" } }, dir)).rejects.toThrow(/the file of "en" is missing: lang\/none.json/);
		write("lang/bad.json", "{ nope");
		await expect(loadI18n({ default: "en", languages: { en: "lang/bad.json" } }, dir)).rejects.toThrow(/lang\/bad.json is not valid JSON/);
		write("lang/list.json", "[1]");
		await expect(loadI18n({ default: "en", languages: { en: "lang/list.json" } }, dir)).rejects.toThrow(/must be an object/);
		write("lang/num.json", { a: 5 });
		await expect(loadI18n({ default: "en", languages: { en: "lang/num.json" } }, dir)).rejects.toThrow(/lang\/num.json: "a" must be text/);
	});
	it("direction: rtl for Arabic, Hebrew, Persian and Urdu", () => {
		for (const code of ["ar", "he", "fa", "ur", "ar-EG"]) expect(direction(code)).toBe("rtl");
		for (const code of ["en", "so", "pt-BR", "ja"]) expect(direction(code)).toBe("ltr");
	});
});

describe("the page, built", () => {
	it("is in the default language, marked for the browser, with only the keys it uses", async () => {
		const html = await build(PAGE);
		expect(html).toContain('<h1 data-arcm-t="nav.books">Books</h1>');
		expect(html).toContain('placeholder="Search..."');
		expect(html).toContain('title="Home"');
		expect(html).toContain("data-arcm-a=");
		const island = JSON.parse(/id="arcm-i18n">(.*?)<\/script>/s.exec(html)[1]);
		expect(island.default).toBe("en");
		expect(island.languages).toEqual(["en", "so", "ar"]);
		expect(Object.keys(island.dict.en).sort()).toEqual(["nav.books", "nav.home", "search"]);
		expect(island.dict.ar).toEqual({ "nav.books": "كتب" });
		expect(html).toContain("<html lang=\"en\"");
	});
	it("a page that does not translate has none of it, even with the setting", async () => {
		const html = await build(`[html][body][p]Hi[end][end][end]`);
		expect(html).not.toContain("arcm-i18n");
		expect(html).not.toContain("<script");
		expect(html).not.toContain(" lang=");
	});
	it("a right-to-left default language sets dir; the page's own lang is kept", async () => {
		const rtl = await build(`[html][body][h1 = @translate: "nav.books"][end][end][end]`, { i18n: { default: "ar", languages: { ar: "lang/ar.json", en: "lang/en.json" } } });
		expect(rtl).toContain('<html lang="ar" dir="rtl">');
		const own = await build(`[html = lang: "en-GB"][body][h1 = @translate: "nav.books"][end][end][end]`);
		expect(own).toContain('lang="en-GB"');
	});
	it("a key that is not in the default dictionary is an error with a hint; a missing language is one warning", async () => {
		await expect(build(`[h1 = @translate: "nav.bokos"][end]`)).rejects.toThrow(/"nav.bokos" is not in the en dictionary \(lang\/en.json\) \(did you mean "nav.books"\?\)/);
		const warnings = [];
		await build(`[h1 = @translate: "only.en"][end]\n[h2 = @translate: "only.en"][end]`, { onWarning: (w) => warnings.push(w.message) });
		expect(warnings.filter((m) => /"only.en" is missing in so/.test(m))).toHaveLength(1);
		expect(warnings.filter((m) => /"only.en" is missing in ar/.test(m))).toHaveLength(1);
	});
	it("errors: no setting, a body, a void tag, both the attribute and translate, a key that is not text", async () => {
		await expect(build(`[h1 = @translate: "search"][end]`, { i18n: undefined })).rejects.toThrow(/@translate needs the i18n setting in arcmoon.config.js/);
		await expect(build(`[h1 = @translate: "search"]Books[end]`)).rejects.toThrow(/@translate gives the text; remove the body of <h1>/);
		await expect(build(`[input = @translate: "search" !]`)).rejects.toThrow(/<input> has none. For an attribute, write it like placeholder.translate/);
		await expect(build(`[input = placeholder: "x", placeholder.translate: "search" !]`)).rejects.toThrow(/has both placeholder and placeholder.translate/);
		await expect(build(`[h1 = @translate: 5][end]`)).rejects.toThrow(/takes a key as text/);
		await expect(build(`[h1 = @translate: ""][end]`)).rejects.toThrow(/takes a key as text/);
	});
	it("not inside a live for-each row (the rows are made in the browser)", async () => {
		await expect(build(`runtime \${ import { signal } from "arcmoon/reactive"; const rows = signal([1]); }$\n[for-each = runtime \${ rows() }$, as: "r"][p = @translate: "search"][end][end:for-each]`)).rejects.toThrow(/isn't supported inside a live \[for-each\] row yet/);
	});
	it("class.translate and css.translate keep their own meaning", () => {
		expect(uiOf("class.translate")).toMatchObject({ type: "class", name: "translate" });
		expect(uiOf("css.translate")).toBeNull();
		expect(uiOf("placeholder.translate")).toMatchObject({ type: "translate", attr: "placeholder" });
		expect(uiOf("onclick.translate")?.type).not.toBe("translate");
		expect(uiOf("@translate")).toMatchObject({ type: "translate", attr: null });
	});
	it("the long name works", async () => {
		expect(await build(`[h1 = arcm-translate: "nav.books"][end]`)).toContain('data-arcm-t="nav.books"');
	});
});

describe("arcmoon/i18n in code", () => {
	it("imports need the setting, and only the four names exist", async () => {
		await expect(build(`runtime \${ import { t } from "arcmoon/i18n"; }$`, { i18n: undefined })).rejects.toThrow(/arcmoon\/i18n needs the i18n setting/);
		await expect(build(`runtime \${ import { translat } from "arcmoon/i18n"; }$`)).rejects.toThrow(/"translat" is not in arcmoon\/i18n; it has t, lang, setLang and languages/);
		await expect(build(`runtime \${ import { setlang } from "arcmoon/i18n"; }$`)).rejects.toThrow(/did you mean "setLang"\?/);
	});
	it("a page that imports it carries every key", async () => {
		const html = await build(`runtime \${ import { t } from "arcmoon/i18n"; }$\n[h1 = @translate: "nav.books"][end]`);
		const island = JSON.parse(/id="arcm-i18n">(.*?)<\/script>/s.exec(html)[1]);
		expect(Object.keys(island.dict.en)).toContain("only.en");
		expect(Object.keys(island.dict.so)).toContain("hello");
	});
});

describe("the page, in a browser", () => {
	const CODE = `runtime \${ import { t, lang, setLang, languages } from "arcmoon/i18n"; import { computed } from "arcmoon/reactive"; const shown = computed(() => lang() + ":" + t("hello", { name: "Adam" })); window.api = { setLang, t, lang, languages }; }$`;
	const FULL = `${CODE}\n${page("[p]runtime \${ shown() }$[end]")}`;
	const read = (doc) => ({ h1: doc.querySelector("h1").textContent, ph: doc.querySelector("input").placeholder, title: doc.querySelector("input").title, lang: doc.documentElement.lang, dir: doc.documentElement.dir, p: doc.querySelector("p")?.textContent });

	it("setLang changes every marked element, <html lang dir>, and what code reads", async () => {
		const { window, doc } = await run(FULL);
		expect(read(doc)).toMatchObject({ h1: "Books", ph: "Search...", lang: "en", p: "en:Hello Adam" });
		window.api.setLang("so");
		await wait(10);
		expect(read(doc)).toMatchObject({ h1: "Buugaag", ph: "Raadi...", title: "Hoyga", lang: "so", dir: "ltr", p: "so:Iska waran Adam" });
		window.api.setLang("ar");
		await wait(10);
		// Arabic only has one key: the rest shows the English text
		expect(read(doc)).toMatchObject({ h1: "كتب", ph: "Search...", lang: "ar", dir: "rtl", p: "ar:Hello Adam" });
		window.api.setLang("en");
		await wait(10);
		expect(read(doc)).toMatchObject({ h1: "Books", lang: "en", dir: "ltr" });
	});
	it("the choice is saved and used next time", async () => {
		const { window } = await run(FULL);
		window.api.setLang("so");
		expect(window.localStorage.getItem("arcmoon-lang")).toBe("so");
		const { doc } = await run(FULL, {}, (w) => w.localStorage.setItem("arcmoon-lang", "so"));
		expect(read(doc)).toMatchObject({ h1: "Buugaag", lang: "so", p: "so:Iska waran Adam" });
		const stale = await run(FULL, {}, (w) => w.localStorage.setItem("arcmoon-lang", "xx"));
		expect(read(stale.doc)).toMatchObject({ h1: "Books", lang: "en" });
	});
	it("t(): params, braces, a missing param, a missing key", async () => {
		const { window } = await run(FULL);
		const { t, setLang, languages, lang } = window.api;
		expect(t("hello", { name: "Amal" })).toBe("Hello Amal");
		expect(t("braces")).toBe("Use {x} like this");
		const warn = vi.spyOn(window.console, "warn").mockImplementation(() => {});
		expect(t("needs")).toBe("Hi {who}");
		expect(t("needs", {})).toBe("Hi {who}");
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0][0]).toMatch(/the text has \{who\} but no param "who"/);
		expect(t("no.such.key")).toBe("no.such.key");
		expect(languages).toEqual(["en", "so", "ar"]);
		expect(lang()).toBe("en");
		setLang("so");
		expect(t("needs", { who: "Adam" })).toBe("Salaan Adam");
	});
	it("setLang with an unknown code is a TypeError that lists the codes", async () => {
		const { window } = await run(FULL);
		expect(() => window.api.setLang("fr")).toThrow(/setLang expected one of en, so, ar, got "fr"/);
		expect(window.api.lang()).toBe("en");
	});
	it("a page with its own lang gets it back for the default language", async () => {
		const { window, doc } = await run(`${CODE}\n[html = lang: "en-GB"][body][h1 = @translate: "nav.books"][end][end][end]`);
		window.api.setLang("so");
		await wait(10);
		expect(doc.documentElement.lang).toBe("so");
		window.api.setLang("en");
		await wait(10);
		expect(doc.documentElement.lang).toBe("en-GB");
	});
	it("a page with only @translate (no runtime block of its own) still switches", async () => {
		const { window, doc } = await run(`[html][body][h1 = @translate: "nav.books"][end][end][end]`, {}, (w) => w.localStorage.setItem("arcmoon-lang", "so"));
		expect(doc.querySelector("h1").textContent).toBe("Buugaag");
		expect(window.localStorage.getItem("arcmoon-lang")).toBe("so");
	});
	it("a key from code: text, attribute, and in a live for-each row", async () => {
		const src = `runtime \${ import { signal } from "arcmoon/reactive"; import { setLang } from "arcmoon/i18n"; const key = signal("nav.books"); const rows = signal(["nav.home", "search"]); window.api = { setLang, key }; }$
[h1 = @translate: runtime \${ key() }$][end]
[input = placeholder.translate: runtime \${ key() }$ !]
[for-each = runtime \${ rows() }$, as: "k"][p = @translate: runtime \${ k }$][end][end:for-each]`;
		const { window, doc } = await run(src);
		const texts = () => [doc.querySelector("h1").textContent, doc.querySelector("input").placeholder, ...[...doc.querySelectorAll("p")].map((p) => p.textContent)];
		expect(texts()).toEqual(["Books", "Books", "Home", "Search..."]);
		window.api.setLang("so");
		await wait(10);
		expect(texts()).toEqual(["Buugaag", "Buugaag", "Hoyga", "Raadi..."]);
		window.api.key("nav.home");
		await wait(10);
		expect(texts().slice(0, 2)).toEqual(["Hoyga", "Hoyga"]);
		// a dynamic key makes the page carry every key
		expect(Object.keys(JSON.parse(/id="arcm-i18n">(.*?)<\/script>/s.exec(await build(src))[1]).dict.en)).toContain("only.en");
	});
	it("the text is never read as HTML", async () => {
		write("lang/html.json", { x: "<b>bold</b> & more" });
		const options = { i18n: { default: "en", languages: { en: "lang/html.json" } } };
		const { window, doc } = await run(`[html][body][p = @translate: "x"][end][end][end]`, options);
		expect(doc.querySelector("p").textContent).toBe("<b>bold</b> & more");
		expect(doc.querySelector("p b")).toBeNull();
		expect(window).toBeTruthy();
	});
});

// ###################
// Batch 8: a function, a lazy file, a { url }
// ###################
describe("a language from a function", () => {
	it("is read like a file: nested or flat, checked, called once", async () => {
		let calls = 0;
		const so = async () => {
			calls++;
			return { nav: { books: "Buugaag" }, search: "Raadi..." };
		};
		const setting = { default: "en", languages: { en: "lang/en.json", so } };
		const one = await loadI18n(setting, dir);
		const two = await loadI18n(setting, dir);
		expect(one.dict.so).toEqual({ "nav.books": "Buugaag", search: "Raadi..." });
		expect(two.dict.so).toBe(one.dict.so);
		expect(calls).toBe(1);
		expect(one.files.so).toBe("a function");
		// a plain (not async) function works too, and the default may be a function
		const plain = await loadI18n({ default: "en", languages: { en: () => ({ hello: "Hi" }) } }, dir);
		expect(plain.dict.en).toEqual({ hello: "Hi" });
	});
	it("a failure or a bad answer is an error that names the language", async () => {
		const set = (fn) => ({ default: "en", languages: { en: "lang/en.json", so: fn } });
		await expect(loadI18n(set(async () => { throw new Error("server down"); }), dir)).rejects.toThrow(/i18n.languages.so \(function\) failed: server down/);
		await expect(loadI18n(set(async () => [1]), dir)).rejects.toThrow(/i18n.languages.so \(function\) must be an object/);
		await expect(loadI18n(set(async () => ({ a: 5 })), dir)).rejects.toThrow(/i18n.languages.so \(function\): "a" must be text/);
	});
	it("a page is built with it, and its keys are checked like a file's", async () => {
		const so = async () => ({ "nav.books": "Buugaag" });
		const html = await build(`[html][body][h1 = @translate: "nav.books"][end][end][end]`, { i18n: { default: "en", languages: { en: "lang/en.json", so } } });
		expect(JSON.parse(/id="arcm-i18n">(.*?)<\/script>/s.exec(html)[1]).dict.so).toEqual({ "nav.books": "Buugaag" });
		const warnings = [];
		await build(`[p = @translate: "nav.home"][end]`, { i18n: { default: "en", languages: { en: "lang/en.json", so } }, onWarning: (w) => warnings.push(w.message) });
		expect(warnings.join("|")).toMatch(/"nav.home" is missing in so \(a function\)/);
	});
});

describe("setting: the forms of a language", () => {
	it("a wrong form says what to write", async () => {
		const set = (entry) => ({ default: "en", languages: { en: "lang/en.json", so: entry } });
		await expect(loadI18n(set(5), dir)).rejects.toThrow(/i18n.languages.so must be a path to a .json file, a function, \{ url/);
		await expect(loadI18n(set({}), dir)).rejects.toThrow(/must be a path to a .json file, a function/);
		await expect(loadI18n(set({ url: "" }), dir)).rejects.toThrow(/i18n.languages.so.url must be an address/);
		await expect(loadI18n(set({ url: "/x", file: "lang/so.json" }), dir)).rejects.toThrow(/\{ url \} takes only the url/);
		await expect(loadI18n(set({ file: "lang/so.txt" }), dir)).rejects.toThrow(/so.file must be the path of a .json file/);
		await expect(loadI18n(set({ file: "lang/so.json", lazy: "yes" }), dir)).rejects.toThrow(/so.lazy must be true or false/);
		await expect(loadI18n(set({ file: "lang/so.json", other: 1 }), dir)).rejects.toThrow(/must be a path to a .json file/);
	});
	it("the default can't be a url or lazy", async () => {
		await expect(loadI18n({ default: "en", languages: { en: { url: "/x" } } }, dir)).rejects.toThrow(/i18n.default \("en"\) can't be a \{ url \}: the pages are built in it/);
		await expect(loadI18n({ default: "en", languages: { en: { file: "lang/en.json", lazy: true } } }, dir)).rejects.toThrow(/can't be lazy/);
	});
	it("{ file } alone is a normal file; lazy and url are noted; a url has no dictionary", async () => {
		const i18n = await loadI18n({ default: "en", languages: { en: { file: "lang/en.json" }, so: { file: "lang/so.json", lazy: true }, fr: { url: "https://api.example.com/fr" } } }, dir);
		expect(i18n.lazy).toEqual({ so: true });
		expect(i18n.urls).toEqual({ fr: "https://api.example.com/fr" });
		expect(i18n.dict.fr).toBeUndefined();
		expect(i18n.dict.so["nav.books"]).toBe("Buugaag");
	});
});

describe("lazy files and urls, built", () => {
	const REMOTE = { default: "en", languages: { en: "lang/en.json", so: { file: "lang/so.json", lazy: true }, ar: { file: "lang/ar.json", lazy: true }, fr: { url: "https://api.example.com/fr" } } };
	const islandOf = (html) => JSON.parse(/id="arcm-i18n">(.*?)<\/script>/s.exec(html)[1]);
	const pageSrc = `[html][head][end][body][h1 = @translate: "nav.books"][end][end][end]`;

	it("compile() has nowhere to write a file: a lazy language is put in the page; a url is not", async () => {
		const island = islandOf(await build(pageSrc, { i18n: REMOTE }));
		expect(Object.keys(island.dict)).toEqual(["en", "so", "ar"]);
		expect(island.remote).toEqual({ fr: "https://api.example.com/fr" });
	});
	it("a build writes each lazy language once, with a hash in its name, and the pages point at it", async () => {
		const out = join(dir, "dist");
		const { pages, files } = await buildPages(
			[
				{ src: pageSrc, cwd: dir, i18n: REMOTE, name: "a" },
				{ src: pageSrc, cwd: dir, i18n: REMOTE, name: "docs/b" }
			],
			{ cwd: dir, outDir: out }
		);
		const langFiles = files.filter((f) => f.path.includes(join("assets", "lang")));
		expect(langFiles.map((f) => f.path.split(/[\\/]/).pop().replace(/\.[0-9A-F]{8}\./, ".")).sort()).toEqual(["ar.json", "so.json"]);
		const so = langFiles.find((f) => f.path.includes("so."));
		expect(JSON.parse(so.contents)["nav.books"]).toBe("Buugaag");
		expect(JSON.parse(so.contents)["only.en"]).toBeUndefined();
		const a = islandOf(pages.find((p) => p.name === "a").html);
		const b = islandOf(pages.find((p) => p.name === "docs/b").html);
		// only English is in the pages; the address is relative to each page
		expect(Object.keys(a.dict)).toEqual(["en"]);
		expect(a.remote.so).toMatch(/^\.\/assets\/lang\/so\.[0-9A-F]{8}\.json$/);
		expect(b.remote.so).toMatch(/^\.\.\/assets\/lang\/so\.[0-9A-F]{8}\.json$/);
		expect(a.remote.fr).toBe("https://api.example.com/fr");
		expect(JSON.stringify(a)).not.toContain("arcm-lang");
	});
	it("with a base, the address starts from it; a page that does not translate writes nothing", async () => {
		const { pages, files } = await buildPages([{ src: pageSrc, cwd: dir, i18n: REMOTE, name: "a" }, { src: `[html][body][p]x[end][end][end]`, cwd: dir, i18n: REMOTE, name: "plain" }], { cwd: dir, outDir: join(dir, "dist2"), base: "/site/" });
		expect(islandOf(pages[0].html).remote.so).toMatch(/^\/site\/assets\/lang\/so\.[0-9A-F]{8}\.json$/);
		expect(pages[1].html).not.toContain("arcm-i18n");
		expect(files.filter((f) => f.path.includes("lang")).length).toBe(2);
	});
	it("a changed file changes the name", async () => {
		const names = [];
		for (const text of ["Buugaag", "Buugaag!"]) {
			write("lang/xx.json", { nav: { books: text } });
			const { files } = await buildPages([{ src: pageSrc, cwd: dir, name: "a", i18n: { default: "en", languages: { en: "lang/en.json", xx: { file: "lang/xx.json", lazy: true } } } }], { cwd: dir, outDir: join(dir, "dist3") });
			names.push(files.find((f) => f.path.includes("xx.")).path);
		}
		expect(names[0]).not.toBe(names[1]);
	});
	it("a missing key in a lazy file is warned about; a url language is not checked", async () => {
		const warnings = [];
		await build(`[p = @translate: "nav.home"][end]`, { i18n: REMOTE, onWarning: (w) => warnings.push(w.message) });
		expect(warnings.join("|")).toMatch(/"nav.home" is missing in ar \(lang\/ar.json\)/);
		expect(warnings.join("|")).not.toMatch(/missing in fr/);
		expect(warnings.join("|")).not.toMatch(/missing in so/);
	});
});

describe("lazy files and urls, in a browser", () => {
	const CODE = `runtime \${ import { setLang, lang, languages, t } from "arcmoon/i18n"; window.api = { setLang, lang, languages, t }; }$`;
	const LAZY = { default: "en", languages: { en: "lang/en.json", so: { url: "https://api.example.com/so" }, ar: { url: "/api/ar" } } };
	const page = `${CODE}\n[html][head][end][body][h1 = @translate: "nav.books"][end][end][end]`;
	// a fetch we control: each call waits for the test to answer it
	const server = () => {
		const calls = [];
		const fetch = (url) => new Promise((resolve, reject) => calls.push({ url, answer: (body, status = 200, statusText = "OK") => resolve({ ok: status < 300, status, statusText, json: async () => { if (body instanceof Error) throw body; return body; } }), fail: (message) => reject(new Error(message)) }));
		return { calls, fetch };
	};
	const open = async (src, options, before) => run(src, options, before);

	it("setLang gives a promise; the old language stays until the new one is here", async () => {
		const s = server();
		const { window, doc } = await open(page, { i18n: LAZY }, (w) => (w.fetch = s.fetch));
		const done = window.api.setLang("so");
		expect(done).toBeInstanceOf(window.Promise);
		expect(s.calls.map((c) => c.url)).toEqual(["https://api.example.com/so"]);
		expect(window.api.lang()).toBe("en");
		expect(doc.querySelector("h1").textContent).toBe("Books");
		s.calls[0].answer({ nav: { books: "Buugaag" }, hello: "Iska waran {name}" });
		await done;
		await wait(10);
		expect(window.api.lang()).toBe("so");
		expect(doc.querySelector("h1").textContent).toBe("Buugaag");
		expect(doc.documentElement.lang).toBe("so");
		expect(window.localStorage.getItem("arcmoon-lang")).toBe("so");
		expect(window.api.t("hello", { name: "Adam" })).toBe("Iska waran Adam");
		// loaded once: going back and forth asks no more
		await window.api.setLang("en");
		await window.api.setLang("so");
		expect(s.calls).toHaveLength(1);
		expect(window.api.languages).toEqual(["en", "so", "ar"]);
	});
	it("a language that is in the page is done at once", async () => {
		const s = server();
		const { window } = await open(page, { i18n: { default: "en", languages: { en: "lang/en.json", so: "lang/so.json" } } }, (w) => (w.fetch = s.fetch));
		const done = window.api.setLang("so");
		expect(window.api.lang()).toBe("so");
		await done;
		expect(s.calls).toHaveLength(0);
	});
	it("a failure rejects with the address and why; nothing changes and nothing is saved", async () => {
		const s = server();
		const { window, doc } = await open(page, { i18n: LAZY }, (w) => (w.fetch = s.fetch));
		const status = window.api.setLang("so");
		s.calls[0].answer({}, 503, "Service Unavailable");
		await expect(status).rejects.toThrow(/arcmoon\/i18n: could not load "so" from https:\/\/api.example.com\/so: 503 Service Unavailable/);
		const network = window.api.setLang("so");
		s.calls[1].fail("Failed to fetch");
		await expect(network).rejects.toThrow(/could not load "so" from .*: Failed to fetch/);
		const notJson = window.api.setLang("so");
		s.calls[2].answer(new Error("Unexpected token <"));
		await expect(notJson).rejects.toThrow(/the answer is not JSON \(Unexpected token </);
		const notDict = window.api.setLang("so");
		s.calls[3].answer(["a"]);
		await expect(notDict).rejects.toThrow(/https:\/\/api.example.com\/so is not a dictionary: it must be an object/);
		const badValue = window.api.setLang("so");
		s.calls[4].answer({ a: 5 });
		await expect(badValue).rejects.toThrow(/is not a dictionary: "a" must be text/);
		expect(window.api.lang()).toBe("en");
		expect(doc.querySelector("h1").textContent).toBe("Books");
		expect(window.localStorage.getItem("arcmoon-lang")).toBeNull();
		// and it can be tried again
		const again = window.api.setLang("so");
		s.calls[5].answer({ nav: { books: "Buugaag" } });
		await again;
		expect(window.api.lang()).toBe("so");
	});
	it("two calls in a row: the last one wins; two calls for the same language share one request", async () => {
		const s = server();
		const { window } = await open(page, { i18n: LAZY }, (w) => (w.fetch = s.fetch));
		const first = window.api.setLang("so");
		const again = window.api.setLang("so");
		const second = window.api.setLang("ar");
		expect(s.calls.map((c) => c.url)).toEqual(["https://api.example.com/so", "/api/ar"]);
		s.calls[1].answer({ nav: { books: "كتب" } });
		await second;
		expect(window.api.lang()).toBe("ar");
		s.calls[0].answer({ nav: { books: "Buugaag" } });
		await Promise.all([first, again]);
		expect(window.api.lang()).toBe("ar");
		// a language that is in the page, chosen while another loads, also wins
		const slow = window.api.setLang("so");
		await window.api.setLang("en");
		await slow;
		expect(window.api.lang()).toBe("en");
	});
	it("a saved language that is not in the page is loaded at the start; if it fails the choice is kept", async () => {
		const s = server();
		const { window, doc } = await open(page, { i18n: LAZY }, (w) => {
			w.fetch = s.fetch;
			w.localStorage.setItem("arcmoon-lang", "so");
		});
		expect(window.api.lang()).toBe("en");
		expect(doc.querySelector("h1").textContent).toBe("Books");
		s.calls[0].answer({ nav: { books: "Buugaag" } });
		await wait(20);
		expect(window.api.lang()).toBe("so");
		expect(doc.querySelector("h1").textContent).toBe("Buugaag");

		const f = server();
		const shown = [];
		const failed = await open(page, { i18n: LAZY }, (w) => {
			w.fetch = f.fetch;
			w.localStorage.setItem("arcmoon-lang", "so");
			w.console.error = (...a) => shown.push(a.join(" "));
		});
		f.calls[0].fail("offline");
		await wait(20);
		expect(failed.window.api.lang()).toBe("en");
		expect(failed.window.localStorage.getItem("arcmoon-lang")).toBe("so");
		expect(shown.join("|")).toMatch(/could not load "so" from https:\/\/api.example.com\/so: offline/);
	});
	it("the text from a server is text, never HTML", async () => {
		const s = server();
		const { window, doc } = await open(page, { i18n: LAZY }, (w) => (w.fetch = s.fetch));
		const done = window.api.setLang("so");
		s.calls[0].answer({ nav: { books: "<img src=x onerror=alert(1)>" } });
		await done;
		await wait(10);
		expect(doc.querySelector("h1").textContent).toBe("<img src=x onerror=alert(1)>");
		expect(doc.querySelector("h1 img")).toBeNull();
	});
});
