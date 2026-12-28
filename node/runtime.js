// ###################
// Node.js runtime build: bundle the prepared runtime code with esbuild
// Inline (one page, one string) or files (many pages, shared chunks)
// ###################

import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { builtinModules } from "node:module";
import { build } from "esbuild";
import prepareRuntime, { RuntimeError } from "../core/runtime.js";

export { RuntimeError };

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNTIME_DIR = resolve(HERE, "../runtime");
const CLIENT = resolve(RUNTIME_DIR, "client.js");
const REACTIVE = resolve(RUNTIME_DIR, "reactive.js");
const UTILS = resolve(RUNTIME_DIR, "utils.js");
const UI = resolve(RUNTIME_DIR, "ui.js");
const I18N = resolve(RUNTIME_DIR, "i18n.js");
const BUILTINS = new Set(builtinModules);

// ###################
// Absolute path of a [script = src] file: "/x.js" is from the project root
// ###################
const scriptPath = (script, cwd) =>
	script.src.startsWith("/") ? resolve(cwd, `.${script.src}`) : resolve(isAbsolute(script.source) ? dirname(script.source) : cwd, script.src);

// ###################
// packages (1.1): npm names loaded from a URL instead of bundled, like the browser build's
// option. "dayjs" → its URL; "dayjs/plugin/utc" → its URL + "/plugin/utc"
// ###################
const urlFor = (spec, pkg, packages) => {
	const url = packages[spec] ?? (packages[pkg] !== undefined ? packages[pkg] + spec.slice(pkg.length) : undefined);
	if (url === undefined) return null;
	if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new Error(`packages: "${pkg}" in arcmoon.config.js must be a URL starting with https://`);
	return url;
};

const labelOf = (id, cwd) => (isAbsolute(id) ? relative(cwd, id).split(sep).join("/") : id);

// ###################
// The script of one page, written out as text now (its files, and its entry with markers where the file names go).
// The object that prepareRuntime gives holds the whole page (tree, parsed code, every use); many pages wait for the bundle
// at the same time, so this smaller object is what keeps the memory of a big site flat.
// ###################
const FILE_MARK = /arcm-file:@@(\d+)@@/g;
// at the top of the file, not inside settleCode: a function made there would keep that call (and the whole prepared page) alive
const importPositionOf = (file, spec) => file.parsed?.importAt.get(spec) ?? null;
export const settleCode = (prepared, { dev = false, cwd = process.cwd(), version = "0.0.0" } = {}) => {
	if (!prepared.hasCode) return prepared;
	const files = prepared.files.map((f) => ({ id: f.id, parsed: { importAt: f.parsed?.importAt ?? new Map() } }));
	const codes = prepared.files.map((f) => prepared.sourceOf(f, { map: dev, name: labelOf(f.id, cwd) }));
	const entryText = prepared.entry({
		client: CLIENT,
		fileSpecs: files.map((_, i) => `arcm-file:@@${i}@@`),
		scriptSpecs: prepared.scripts.map((s) => scriptPath(s, cwd)),
		version,
		placeholder: false,
		label: (id) => labelOf(id, cwd)
	});
	return {
		hasCode: true,
		files,
		scripts: prepared.scripts,
		warnings: prepared.warnings,
		importPosition: importPositionOf,
		codes,
		entryText
	};
};

// ###################
// One esbuild plugin for any number of pages; pages is keyed by page index
// ###################
const pluginFor = (pages, { allowed, packages = {}, version, cwd, dev, files = [], placeholder = false }) => {
	const allowedSet = new Set(allowed);
	const checked = (a) =>
		a.namespace === "arcm" ||
		(a.importer && !a.importer.includes(`${sep}node_modules${sep}`) && !a.importer.startsWith(RUNTIME_DIR));

	const fileMap = new Map();
	for (const page of Object.values(pages)) {
		const { prepared } = page;
		page.fileSpecs = prepared.files.map((f, i) => {
			const code = prepared.codes?.[i] ?? prepared.sourceOf(f, { map: dev, name: labelOf(f.id, cwd) });
			const key = `${f.id}\0${code}`;
			let index = fileMap.get(key);
			if (index === undefined) {
				index = files.length;
				fileMap.set(key, index);
				files.push({ file: f, prepared, contents: code, resolveDir: isAbsolute(f.id) ? dirname(f.id) : cwd });
			}
			return `arcm-file:${index}`;
		});
	}

	return {
		name: "arcmoon",
		setup(b) {
			b.onResolve({ filter: /^arcm-(entry|file):/ }, (a) => ({ path: a.path, namespace: "arcm" }));
			b.onLoad({ filter: /^arcm-entry:/, namespace: "arcm" }, (a) => {
				const page = pages[Number(a.path.slice("arcm-entry:".length))];
				const { prepared } = page;
				const contents = prepared.entryText
					? prepared.entryText.replace(FILE_MARK, (_, i) => page.fileSpecs[Number(i)])
					: prepared.entry({
						client: CLIENT,
						fileSpecs: page.fileSpecs,
						scriptSpecs: prepared.scripts.map((s) => scriptPath(s, cwd)),
						version,
						placeholder,
						label: (id) => labelOf(id, cwd)
					});
				return { contents, loader: "js", resolveDir: cwd };
			});
			b.onLoad({ filter: /^arcm-file:/, namespace: "arcm" }, (a) => {
				const index = Number(a.path.slice("arcm-file:".length));
				const item = files[index];
				return { contents: item.contents, loader: "js", resolveDir: item.resolveDir };
			});
			b.onResolve({ filter: /^arcmoon\/reactive$/ }, () => ({ path: REACTIVE }));
			b.onResolve({ filter: /^arcmoon\/utils$/ }, () => ({ path: UTILS }));
			// arcmoon/ui is only for the code ArcMoon writes (event modifiers, class.name, @bind, @copy)
			b.onResolve({ filter: /^arcmoon\/ui$/ }, () => ({ path: UI }));
			b.onResolve({ filter: /^arcmoon\/i18n$/ }, () => ({ path: I18N }));
			// ###################
			// A URL import (1.1) stays an import in the page's script: the visitor's browser loads it
			// ###################
			b.onResolve({ filter: /^https?:\/\// }, (a) => ({ path: a.path, external: true }));
			b.onResolve({ filter: /^[^./]/ }, (a) => {
				if (/^arcm-/.test(a.path) || isAbsolute(a.path) || !checked(a)) return;
				const pkg = a.path.startsWith("@") ? a.path.split("/").slice(0, 2).join("/") : a.path.split("/")[0];
				const detail = { spec: a.path, importer: a.importer };
				if (a.path.startsWith("node:") || BUILTINS.has(pkg)) {
					return { errors: [{ text: `runtime import "${a.path}" is a Node.js module, which doesn't exist in the browser`, detail }] };
				}
				let url;
				try {
					url = urlFor(a.path, pkg, packages);
				} catch (err) {
					return { errors: [{ text: err.message, detail }] };
				}
				if (url) return { path: url, external: true };
				if (!allowedSet.has(pkg)) {
					return { errors: [{ text: `runtime import "${pkg}" is not listed in bundle (arcmoon.config.js). Add it to bundle to bundle it from node_modules, or to packages to load it from a URL`, detail }] };
				}
			});
		}
	};
};

// ###################
// esbuild errors pointed at the .arcm file or the [script] file
// ###################
const toError = (err, files) => {
	const first = err.errors?.[0];
	if (!first) return err;
	const importer = first.detail?.importer ?? first.location?.file ?? "";
	const match = /arcm-file:(\d+)(?::(\d+))?/.exec(importer);
	if (match) {
		const item = match[2] !== undefined ? files[Number(match[1])]?.prepared?.files?.[Number(match[2])] : files[Number(match[1])];
		const file = item?.file ?? item;
		const prepared = item?.prepared ?? files[Number(match[1])]?.prepared;
		if (file && prepared) {
			return new RuntimeError(first.text, file.id, first.detail ? prepared.importPosition(file, first.detail.spec) : null);
		}
	}
	if (first.location?.file && !first.location.file.startsWith("arcm")) {
		const where = { line: first.location.line - 1, character: first.location.column };
		return new RuntimeError(first.text, resolve(first.location.file), where);
	}
	return new RuntimeError(first.text, "runtime bundle");
};

// ###################
// Every [script = src] file must exist
// ###################
const checkScripts = (pages, cwd) => {
	for (const { prepared } of Object.values(pages)) {
		for (const s of prepared.scripts) {
			if (!existsSync(scriptPath(s, cwd))) throw new RuntimeError(`can't find script "${s.src}"`, s.source, s.position);
		}
	}
};

// ###################
// Bundles are reused (B45). The code around each use's data (refs, live targets, exported
// values) depends only on the page's runtime code, so it is bundled once with a placeholder
// for the data, and the data of each call is filled in afterwards. A saved bundle is used
// only while every file esbuild read from disk has the same time and size.
// ###################
const CACHE_MAX = 64;
const bundles = new Map();
export const bundleStats = { builds: 0, reused: 0 };
export const clearBundleCache = () => bundles.clear();

const unchanged = (deps) =>
	deps.every((d) => {
		try {
			const st = statSync(d.path);
			return st.mtimeMs === d.mtimeMs && st.size === d.size;
		} catch {
			return false;
		}
	});

const readDeps = (metafile, cwd) => {
	const deps = [];
	for (const input of Object.keys(metafile.inputs)) {
		if (/^arcm[-:]/.test(input)) continue; // made up by the plugin
		const path = resolve(cwd, input);
		try {
			const st = statSync(path);
			deps.push({ path, mtimeMs: st.mtimeMs, size: st.size });
		} catch {
			return null; // can't be checked, so it isn't saved
		}
	}
	return deps;
};

const fillData = (js, data) => js.replace(/__arcm_use_(\d+)__/g, (_, k) => `(${data[Number(k)]})`);

// ###################
// Inline: one page, one minified script string
// dev: not minified, with a source map back to the .arcm files (never reused: the map holds line positions)
// ###################
export default async function buildRuntime(result, options = {}) {
	const { bundle: allowed = [], packages = {}, version = "0.0.0", cwd = process.cwd(), dev = false } = options;
	const prepared = prepareRuntime(result);
	if (!prepared.hasCode) return { js: null, warnings: prepared.warnings };

	const pages = { 0: { index: 0, prepared } };
	checkScripts(pages, cwd);
	const files = [];
	const reuse = !dev;
	const label = (id) => (isAbsolute(id) ? relative(cwd, id).split(sep).join("/") : id);
	let key = null;
	if (reuse) {
		const skeleton = prepared.entry({
			client: CLIENT,
			fileSpecs: prepared.files.map((_, i) => `arcm-file:${i}`),
			scriptSpecs: prepared.scripts.map((sc) => scriptPath(sc, cwd)),
			version,
			placeholder: true,
			label
		});
		const codes = prepared.files.map((f) => [f.id, prepared.sourceOf(f, { map: false, name: label(f.id) })]);
		key = createHash("sha256").update(JSON.stringify([skeleton, codes, allowed, packages, version, cwd])).digest("hex");
		const saved = bundles.get(key);
		if (saved && unchanged(saved.deps)) {
			bundles.delete(key);
			bundles.set(key, saved); // most recently used last
			bundleStats.reused++;
			return { js: fillData(saved.js, prepared.useData({ version, label })).replace(/<\/script/gi, "<\\/script"), warnings: prepared.warnings };
		}
	}
	try {
		bundleStats.builds++;
		const out = await build({
			entryPoints: ["arcm-entry:0"],
			bundle: true,
			write: false,
			format: "esm",
			platform: "browser",
			minify: !dev,
			sourcemap: dev ? "inline" : false,
			metafile: reuse,
			logLevel: "silent",
			absWorkingDir: cwd,
			plugins: [pluginFor(pages, { allowed, packages, version, cwd, dev, files, placeholder: reuse })]
		});
		let js = out.outputFiles[0].text;
		if (reuse) {
			const deps = readDeps(out.metafile, cwd);
			if (deps) {
				bundles.set(key, { js, deps });
				if (bundles.size > CACHE_MAX) bundles.delete(bundles.keys().next().value);
			}
			js = fillData(js, prepared.useData({ version, label }));
		}
		return { js: js.replace(/<\/script/gi, "<\\/script"), warnings: prepared.warnings };
	} catch (err) {
		throw toError(err, files);
	}
}

// ###################
// Files: many pages in one build; shared code goes to chunks
// pages: [{ name, prepared }] → { entries: Map(name → file path), files: [{ path, contents }] }
// ###################
export async function bundlePages(list, options = {}) {
	const { bundle: allowed = [], packages = {}, version = "0.0.0", cwd = process.cwd(), outDir = cwd, assetsDir = "assets", dev = false } = options;
	const pages = {};
	list.forEach((p, index) => {
		if (p.prepared.hasCode) pages[index] = { ...p, index };
	});
	if (!Object.keys(pages).length) return { entries: new Map(), files: [] };

	checkScripts(pages, cwd);
	const files = [];
	let out;
	try {
		out = await build({
			entryPoints: Object.values(pages).map((p) => ({ in: `arcm-entry:${p.index}`, out: p.name })),
			bundle: true,
			splitting: true,
			write: false,
			format: "esm",
			platform: "browser",
			minify: !dev,
			sourcemap: dev ? "inline" : false,
			logLevel: "silent",
			absWorkingDir: cwd,
			outdir: resolve(outDir, assetsDir),
			entryNames: "[name]-[hash]",
			chunkNames: "chunks/[name]-[hash]",
			metafile: true,
			plugins: [pluginFor(pages, { allowed, packages, version, cwd, dev, files })]
		});
	} catch (err) {
		throw toError(err, files);
	}

	const entries = new Map();
	for (const [file, meta] of Object.entries(out.metafile.outputs)) {
		const match = meta.entryPoint && /arcm-entry:(\d+)/.exec(meta.entryPoint);
		if (match) entries.set(list[Number(match[1])].name, resolve(cwd, file));
	}
	return { entries, files: out.outputFiles.map((f) => ({ path: f.path, contents: f.text })) };
}
