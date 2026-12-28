// ###################
// ArcMoon compiler: .arcm source to an HTML string
// ###################

import { readFile } from "node:fs/promises";
import { randomBytes, createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname, isAbsolute, join, relative, basename, sep } from "node:path";
import { toHtml } from "hast-util-to-html";
import loadModules from "../core/modules.js";
import { arcmoonDir } from "./packages.js";
import evaluate from "./evaluator.js";
import buildRuntime, { bundlePages, settleCode } from "./runtime.js";
import prepareRuntime from "../core/runtime.js";
import bundleStyles from "./styles.js";
import { loadI18n } from "./i18n.js";
import { direction } from "../core/i18n.js";
import { mergeIdentical } from "./dedupe.js";
import { copyHtmlAssets } from "./assets.js";
import { collectStyles, addStyle, addStyleHref, addToHead } from "../core/css.js";
import { check } from "./protector.js";
import unknownTags from "../core/tags.js";
import { routesFor } from "./routes.js";
import { toHast, addScript, addScriptSrc, addRawToBody, writeExact, CompilerError, formatWarning, charsetWarning } from "../core/html.js";

export { CompilerError };
import pkg from "../package.json" with { type: "json" };

// ###################
// "pkg/File.arcm" is looked up in node_modules, like Node does.
// A package that opts in with "arcmoon" in its package.json can also be imported without its
// folder: { "arcmoon": true } is the package root, { "arcmoon": { "dir": "icons" } } is that folder.
// The path as written always wins; the folder is tried only when that file doesn't exist.
// ###################
const packageName = (path) => {
	const parts = path.split("/");
	const len = parts[0].startsWith("@") ? 2 : 1;
	return parts.length > len ? { name: parts.slice(0, len).join("/"), rest: parts.slice(len).join("/") } : null;
};

const fromNodeModules = (path, from, cache = new Map()) => {
	const pkg = packageName(path);
	let dir = dirname(from);
	while (true) {
		const file = join(dir, "node_modules", path);
		if (existsSync(file)) return file;
		if (pkg) {
			const packageDir = join(dir, "node_modules", pkg.name);
			const inner = arcmoonDir(packageDir, cache);
			if (inner !== null) {
				const mapped = join(packageDir, inner, pkg.rest);
				// stay inside the package: "pkg/../../x.arcm" must not climb out of it
				if (relative(packageDir, mapped).split(sep)[0] !== ".." && existsSync(mapped)) return mapped;
			}
		}
		const up = dirname(dir);
		if (up === dir) return resolve(dirname(from), "node_modules", path);
		dir = up;
	}
};

// ###################
// Load the [import] tree; lexes and parses only, runs nothing
// ###################
export const loadGraph = (options = {}) => {
	const { src, filename, importAliases = {}, cwd = process.cwd() } = options;
	if (src === undefined && !filename) throw new TypeError("ArcMoon: pass src or filename");

	const id = filename ? resolve(cwd, filename) : resolve(cwd, "anonymous.arcm");
	const aliases = Object.fromEntries(
		Object.entries(importAliases).map(([alias, target]) => [alias, resolve(cwd, target)])
	);
	const packageCache = new Map(); // one package.json read per package, per build
	const host = {
		resolve: (path, from) => {
			if (isAbsolute(path)) return path;
			if (path.startsWith(".")) return resolve(dirname(from), path);
			return fromNodeModules(path, from, packageCache);
		},
		// options.loadCache: the text of the files and what was parsed from them, for the pages of one build
		readFile: (file) => {
			const files = options.loadCache?.files;
			if (!files) return readFile(file, "utf8");
			if (!files.has(file)) files.set(file, readFile(file, "utf8").catch((err) => { files.delete(file); throw err; }));
			return files.get(file);
		}
	};
	return loadModules({ id, src }, host, { importAliases: aliases, cache: options.loadCache?.modules });
};

// The patterns of the rewrites that show a page, in the page, for ArcMoon.params() (nothing when no rewrite shows it)
const addRoutes = (tree, patterns) => {
	if (!patterns.length) return;
	addRawToBody(tree, `<script type="application/json" data-arcm-routes>${JSON.stringify(patterns).replace(/</g, "\\u003c")}</script>`);
};

const HTML_OPTIONS = { allowDangerousHtml: true, characterReferences: { useNamedReferences: true } };
const defaultWarning = (w) => console.warn(formatWarning(w));

// ###################
// One page up to the page tree: load, warnings, protector, ${ }$
// ###################
// What the files of a page are: the same key means the same files, so the same check and the same graph
const graphKey = (graph) => {
	const hash = createHash("sha1");
	for (const m of graph.modules.values()) hash.update(`${m.id}\0${m.src}\0`);
	return `${graph.entry}\0${hash.digest("hex")}`;
};

// <html lang dir>: the default language, unless the page wrote its own lang
const setHtmlLanguage = (tree, code) => {
	const html = (function find(nodes) {
		for (const n of nodes ?? []) {
			if (n.type !== "element") continue;
			if (String(n.tagName).toLowerCase() === "html") return n;
			const inner = find(n.children);
			if (inner) return inner;
		}
		return null;
	})(tree.children);
	if (!html) return;
	html.properties.lang ??= code;
	const dir = direction(html.properties.lang);
	if (dir === "rtl") html.properties.dir ??= "rtl";
};

const evaluatePage = async (options) => {
	const { props = {}, removeComments = true, timeout = 5000, cwd = process.cwd(), root = cwd, onWarning = defaultWarning, worker, autoTrust, fetchCache, checked, graphs } = options;
	const graph = await loadGraph(options);
	unknownTags(graph).forEach((w) => onWarning(w));
	// pages of one template have the same files: the protector looks at them once, and the worker thread is sent them once
	const key = graphs ? graphKey(graph) : undefined;
	if (!key || !graphs.has(key)) {
		await check(graph, { root, autoTrust, checked });
		if (key) graphs.set(key, true);
	}
	// fetchCache: { mode, dir, headers, stats } asks for the build-time fetch cache (off when not given); stats is filled here
	const cache = fetchCache && { mode: fetchCache.mode, dir: fetchCache.dir, headers: fetchCache.headers };
	// the i18n setting: the language files are read once (and again when one changes)
	const i18n = await loadI18n(options.i18n, cwd);
	const importsI18n = [...graph.modules.values()].some((m) => /from\s*["']arcmoon\/i18n["']/.test(m.src ?? ""));
	if (importsI18n && !i18n) throw new Error(`${graph.entry}  arcmoon/i18n needs the i18n setting in arcmoon.config.js, like i18n: { default: "en", languages: { en: "lang/en.json", so: "lang/so.json" } }`);
	const result = await evaluate(graph, {
		props, removeComments, timeout, version: pkg.version, cwd, worker, fetchCache: cache, graphKey: key, i18n,
		onFetchWarning: (message) => onWarning({ source: graph.entry, message }),
		onFetchStats: (s) => {
			if (!fetchCache?.stats) return;
			fetchCache.stats.network += s.network;
			fetchCache.stats.cache += s.cache;
		}
	});
	result.warnings.forEach((w) => onWarning(w));
	const charset = charsetWarning(result.tree, graph.entry);
	if (charset) onWarning(charset);
	// ###################
	// A page that translates: its dictionary goes in the page as data (the same script serves every page),
	// <html> gets the default language and its direction, and the page loads arcmoon/i18n
	// ###################
	if (i18n && (result.i18n || importsI18n)) {
		const all = importsI18n || result.i18n?.dynamic;
		const keys = all ? null : result.i18n.keys;
		// in the page: the languages that are files and functions. Not in the page: { url } ones, and lazy ones when the build can write their file
		const lazyHere = (code) => i18n.lazy[code] && options.langMark;
		const inline = i18n.codes.filter((code) => !i18n.urls[code] && !lazyHere(code));
		const dict = Object.fromEntries(inline.map((code) => [code, keys ? Object.fromEntries([...keys].filter((k) => k in i18n.dict[code]).map((k) => [k, i18n.dict[code][k]])) : i18n.dict[code]]));
		const remote = {};
		const lazy = [];
		for (const code of i18n.codes) {
			if (i18n.urls[code]) remote[code] = i18n.urls[code];
			else if (lazyHere(code)) {
				remote[code] = `${options.langMark}:${code}`;
				lazy.push(code);
				options.langSink?.set(code, i18n.dict[code]);
			}
		}
		const data = JSON.stringify({ default: i18n.default, languages: i18n.codes, dict, remote }).replace(/</g, "\\u003c");
		addToHead(result.tree, { type: "raw", value: `<script type="application/json" id="arcm-i18n">${data}</script>` });
		setHtmlLanguage(result.tree, i18n.default);
		result.i18n = { ...(result.i18n ?? { keys: new Set(), dynamic: false }), used: true, lazy };
	}
	return result;
};

// ###################
// URL of a bundled file from a page: relative to the page, or from base. siteDir is the
// project's outDir: a build into a folder under it (-o dist/blog) adds that folder to base (B35)
// ###################
const urlOf = (file, name, { outDir, base, siteDir = outDir }) => {
	const under = relative(siteDir, outDir);
	const prefix = under && !under.startsWith("..") && !isAbsolute(under) ? `${under.split(sep).join("/")}/` : "";
	const path = base
		? `${base.replace(/\/?$/, "/")}${prefix}${relative(outDir, file).split(sep).join("/")}`
		: relative(dirname(resolve(outDir, `${name}.html`)), file).split(sep).join("/");
	return path.startsWith(".") || path.startsWith("/") ? path : `./${path}`;
};

// ###################
// Many pages at once
// shared: { outDir, siteDir, assetsDir, base, bundle, packages, cwd, externalScripts, externalStyles, dev }
//   siteDir: the project's outDir, when outDir is a folder under it (base gets that folder)
//   dev: runtime JS not minified, with source maps to the .arcm files
//   externalScripts (default true): JS as separate files with shared chunks, else inside each page
//   externalStyles (default false): CSS as separate files, else a <style> in each page
// → { pages: [{ name, html }], files: [{ path, contents }], merged }
//   merged: how many identical CSS or JS files were written once instead of for each page
// base: URL the assets are served from ("/"); by default URLs are relative to each page
// ###################
export async function buildPages(list, shared = {}) {
	const cwd = shared.cwd ?? process.cwd();
	const outDir = resolve(cwd, shared.outDir ?? ".");
	const siteDir = resolve(cwd, shared.siteDir ?? shared.outDir ?? ".");
	const assetsDir = shared.assetsDir ?? "assets";
	const { externalScripts = true, externalStyles = false, bundle = [], packages = {}, dev = false } = shared;

	// ###################
	// Memory: a page's tree is big, and a site can have thousands of pages. So each page becomes its HTML text as soon as
	// it is evaluated, and the tree is let go. The CSS and JS need every page (they are merged and shared), so two
	// markers stand where they will go; the end of the build swaps them for the real <style>, <link> and <script>.
	// ###################
	const marker = randomBytes(8).toString("hex");
	const HEAD_MARK = `<!--arcm-head-${marker}-->`;
	const BODY_MARK = `<!--arcm-body-${marker}-->`;
	// lazy language files: a page says "<LANG_MARK>:ar" and the end of the build writes the file and swaps in its address
	const LANG_MARK = `arcm-lang-${marker}`;
	const langSink = new Map();
	const urlFrom = (file, name) => urlOf(file, name, { outDir, base: shared.base, siteDir });

	const pages = [];
	const attributeFiles = [];
	const copied = new Map();
	// The protector checks each template package once for the whole build, not once for each page
	const checked = new Map();
	const graphs = new Map();
	const loadCache = { files: new Map(), modules: new Map() };
	for (const options of list) {
		const onWarning = options.onWarning ?? shared.onWarning ?? defaultWarning;
		const result = await evaluatePage({ cwd, ...options, onWarning, checked, graphs, loadCache, langMark: LANG_MARK, langSink });
		const pieces = collectStyles(result.tree);
		const name = options.name ?? (options.filename ? basename(options.filename, ".arcm") : "page");
		const page = { name, pieces, onWarning, filename: options.filename };
		if (externalScripts) {
			const prepared = prepareRuntime(result);
			prepared.warnings.forEach((w) => onWarning(w));
			page.prepared = settleCode(prepared, { dev, cwd, version: pkg.version });
		} else {
			const { js, warnings } = await buildRuntime(result, { bundle, packages, version: pkg.version, cwd, dev });
			warnings.forEach((w) => onWarning(w));
			page.js = js;
		}
		addToHead(result.tree, { type: "raw", value: HEAD_MARK });
		const tree = toHast(result.tree);
		addRoutes(tree, routesFor(shared.rewrites, `/${name}.html`));
		addRawToBody(tree, BODY_MARK);
		// files that attributes point at (<img src="logo.svg">): one copy for each source file, however many pages use it
		attributeFiles.push(...copyHtmlAssets(tree, { filename: options.filename, outDir, assetsDir, written: copied, urlFor: (file) => urlFrom(file, name) }));
		page.html = writeExact(toHtml(tree, HTML_OPTIONS), tree);
		pages.push(page);
	}

	// the lazy languages some page asked for: one file for each, with a hash of its content in the name
	const langPaths = new Map();
	const langFiles = [];
	for (const [code, dict] of langSink) {
		const contents = JSON.stringify(dict);
		const hash = createHash("sha1").update(contents).digest("hex").slice(0, 8).toUpperCase();
		const path = join(outDir, assetsDir, "lang", `${code}.${hash}.json`);
		langPaths.set(code, path);
		langFiles.push({ path, contents });
	}
	const langAddress = new RegExp(`${LANG_MARK}:([A-Za-z0-9-]+)`, "g");

	// ###################
	// Pages made from one template have the same style pieces. esbuild bundles one entry for each page (and a big site has
	// thousands), so it bundles one for each group of pages with the same pieces, the one whose name sorts first, and the
	// others get its result. Same files, same names as merging them afterwards (mergeIdentical), at a fraction of the memory.
	// ###################
	const groups = new Map();
	for (const page of pages) {
		if (!page.pieces.length) continue;
		const key = JSON.stringify(page.pieces);
		const first = groups.get(key);
		if (!first) groups.set(key, [page]);
		else first.push(page);
	}
	const sameAs = new Map(); // page name -> the page of its group that is bundled
	const bundled = new Set();
	for (const group of groups.values()) {
		const rep = group.reduce((a, b) => (b.name < a.name ? b : a));
		bundled.add(rep);
		for (const page of group) if (page !== rep) sameAs.set(page.name, rep.name);
	}
	const forStyles = pages.map((page) => (page.pieces.length && !bundled.has(page) ? { ...page, pieces: [] } : page));
	const styles = await bundleStyles(forStyles, { cwd, outDir, assetsDir, external: externalStyles });
	let sharedStyles = 0;
	for (const [name, rep] of sameAs) {
		if (styles.css.has(rep)) styles.css.set(name, styles.css.get(rep));
		if (styles.entries.has(rep)) {
			styles.entries.set(name, styles.entries.get(rep));
			sharedStyles++;
		}
	}
	const sharedWarning = shared.onWarning ?? defaultWarning;
	for (const { page, ...w } of styles.warnings) (page === null ? sharedWarning : pages[page].onWarning)(w);
	const scripts = externalScripts
		? await bundlePages(pages, { bundle, packages, version: pkg.version, cwd, outDir, assetsDir, dev })
		: { entries: new Map(), files: [] };
	// pages made from one template have the same CSS and JS: one file for them all
	const mergedCss = mergeIdentical(styles.entries, styles.files);
	const mergedJs = mergeIdentical(scripts.entries, scripts.files);

	// the <style>, <link> and <script> of one page, written as the tree would have written them
	const headOf = (name) => {
		const root = { type: "root", children: [] };
		if (styles.css.has(name)) addStyle(root, styles.css.get(name));
		if (mergedCss.entries.has(name)) addStyleHref(root, urlFrom(mergedCss.entries.get(name), name));
		return root.children.length ? toHtml(toHast(root), HTML_OPTIONS) : "";
	};
	const bodyOf = (name, js) => {
		const root = { type: "root", children: [] };
		if (js) addScript(root, js);
		const entry = mergedJs.entries.get(name);
		if (entry) addScriptSrc(root, urlFrom(entry, name));
		return root.children.length ? toHtml(root, HTML_OPTIONS) : "";
	};
	return {
		pages: pages.map((page) => {
			const head = headOf(page.name);
			const body = bodyOf(page.name, page.js);
			// a function, so "$" in the CSS or JS is not read as a replacement pattern
			const html = page.html
				.replace(HEAD_MARK, () => head)
				.replace(BODY_MARK, () => body)
				.replace(langAddress, (_, code) => urlFrom(langPaths.get(code), page.name));
			page.html = null;
			return { name: page.name, html };
		}),
		files: [...mergedCss.files, ...mergedJs.files, ...attributeFiles, ...langFiles],
		merged: mergedCss.merged + mergedJs.merged + sharedStyles
	};
}

export default class ArcMoon {
	constructor(options = {}) {
		this.options = options;
	}

	// ###################
	// One HTML string; runtime JS is an inline script, CSS one <style>
	// url() files in CSS are left as written (there is nowhere to copy them)
	// ###################
	async compile() {
		const { bundle = [], packages = {}, cwd = process.cwd(), onWarning = defaultWarning, dev = false } = this.options;
		const result = await evaluatePage(this.options);
		const { css, warnings: cssWarnings } = await bundleStyles([{ name: "page", pieces: collectStyles(result.tree) }], { cwd, copyAssets: false });
		cssWarnings.forEach(({ page, ...w }) => onWarning(w));
		if (css.has("page")) addStyle(result.tree, css.get("page"));
		const { js, warnings } = await buildRuntime(result, { bundle, packages, version: pkg.version, cwd, dev });
		warnings.forEach((w) => onWarning(w));
		const tree = toHast(result.tree);
		addRoutes(tree, routesFor(this.options.rewrites, this.options.target));
		if (js) addScript(tree, js);
		return writeExact(toHtml(tree, HTML_OPTIONS), tree);
	}

	// ###################
	// HTML plus files: { html, files: [{ path, contents }] }
	// ###################
	async build(shared = {}) {
		const { pages, files } = await buildPages([this.options], { bundle: this.options.bundle, packages: this.options.packages, cwd: this.options.cwd, dev: this.options.dev, ...shared });
		return { html: pages[0].html, files };
	}
}
