// ###################
// ArcMoon compiler: .arcm source to an HTML string
// ###################

import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname, isAbsolute, join, relative, basename, sep } from "node:path";
import { toHtml } from "hast-util-to-html";
import loadModules from "../core/modules.js";
import { arcmoonDir } from "./packages.js";
import evaluate from "./evaluator.js";
import buildRuntime, { bundlePages } from "./runtime.js";
import prepareRuntime from "../core/runtime.js";
import bundleStyles from "./styles.js";
import { collectStyles, addStyle, addStyleHref } from "../core/css.js";
import { check } from "./protector.js";
import unknownTags from "../core/tags.js";
import { toHast, addScript, addScriptSrc, writeExact, CompilerError, formatWarning, charsetWarning } from "../core/html.js";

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
		readFile: (file) => readFile(file, "utf8")
	};
	return loadModules({ id, src }, host, { importAliases: aliases });
};

const HTML_OPTIONS = { allowDangerousHtml: true, characterReferences: { useNamedReferences: true } };
const defaultWarning = (w) => console.warn(formatWarning(w));

// ###################
// One page up to the page tree: load, warnings, protector, ${ }$
// ###################
const evaluatePage = async (options) => {
	const { props = {}, removeComments = true, timeout = 5000, cwd = process.cwd(), root = cwd, onWarning = defaultWarning, worker, autoTrust, fetchCache } = options;
	const graph = await loadGraph(options);
	unknownTags(graph).forEach((w) => onWarning(w));
	await check(graph, { root, autoTrust });
	// fetchCache: { mode, dir, headers, stats } asks for the build-time fetch cache (off when not given); stats is filled here
	const cache = fetchCache && { mode: fetchCache.mode, dir: fetchCache.dir, headers: fetchCache.headers };
	const result = await evaluate(graph, {
		props, removeComments, timeout, version: pkg.version, cwd, worker, fetchCache: cache,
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
// → { pages: [{ name, html }], files: [{ path, contents }] }
// base: URL the assets are served from ("/"); by default URLs are relative to each page
// ###################
export async function buildPages(list, shared = {}) {
	const cwd = shared.cwd ?? process.cwd();
	const outDir = resolve(cwd, shared.outDir ?? ".");
	const siteDir = resolve(cwd, shared.siteDir ?? shared.outDir ?? ".");
	const assetsDir = shared.assetsDir ?? "assets";
	const { externalScripts = true, externalStyles = false, bundle = [], packages = {}, dev = false } = shared;

	const pages = [];
	for (const options of list) {
		const onWarning = options.onWarning ?? shared.onWarning ?? defaultWarning;
		const result = await evaluatePage({ cwd, ...options, onWarning });
		const pieces = collectStyles(result.tree);
		const name = options.name ?? (options.filename ? basename(options.filename, ".arcm") : "page");
		const page = { name, result, pieces, onWarning };
		if (externalScripts) {
			page.prepared = prepareRuntime(result);
			page.prepared.warnings.forEach((w) => onWarning(w));
		} else {
			const { js, warnings } = await buildRuntime(result, { bundle, packages, version: pkg.version, cwd, dev });
			warnings.forEach((w) => onWarning(w));
			page.js = js;
		}
		pages.push(page);
	}

	const styles = await bundleStyles(pages, { cwd, outDir, assetsDir, external: externalStyles });
	const sharedWarning = shared.onWarning ?? defaultWarning;
	for (const { page, ...w } of styles.warnings) (page === null ? sharedWarning : pages[page].onWarning)(w);
	const scripts = externalScripts
		? await bundlePages(pages, { bundle, packages, version: pkg.version, cwd, outDir, assetsDir, dev })
		: { entries: new Map(), files: [] };

	return {
		pages: pages.map(({ name, result, js }) => {
			if (styles.css.has(name)) addStyle(result.tree, styles.css.get(name));
			if (styles.entries.has(name)) addStyleHref(result.tree, urlOf(styles.entries.get(name), name, { outDir, base: shared.base, siteDir }));
			const tree = toHast(result.tree);
			if (js) addScript(tree, js);
			const entry = scripts.entries.get(name);
			if (entry) addScriptSrc(tree, urlOf(entry, name, { outDir, base: shared.base, siteDir }));
			return { name, html: writeExact(toHtml(tree, HTML_OPTIONS), tree) };
		}),
		files: [...styles.files, ...scripts.files]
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
