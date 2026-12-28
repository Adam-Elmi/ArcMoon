// ###################
// publicDir: plain files. `arcmoon build` copies them to outDir as they are (same path, no hash), `arcmoon dev` serves them.
// For files no page points at: favicon.svg, a PDF viewer's runtime files, a JSON a script fetches.
//   publicDir: "./public"                                   one folder, copied to the root of the site
//   publicDir: ["./public", { from, to, only, skip }]       several. to: the folder in the site ("assets/viewer"),
//                                                           only / skip: a RegExp (or its text) tested on the path inside `from`
// ###################

import fs from "node:fs/promises";
import path from "node:path";
import { inside, decodePath } from "./static.js";

const toRegExp = (value, at, key) => {
	if (value === undefined) return null;
	if (value instanceof RegExp) return value;
	if (typeof value === "string" && value) {
		try { return new RegExp(value); } catch { throw new Error(`${at}.${key} is not a good pattern: ${JSON.stringify(value)}`); }
	}
	throw new Error(`${at}.${key} must be a RegExp, like /\\.(js|wasm)$/ (or its text)`);
};

// The setting, checked: [{ dir (absolute), to ("" or "assets/viewer"), only, skip, label }]. Empty when the setting is not used.
export async function publicEntries(config, { root = process.cwd(), outDir, pagesDir } = {}) {
	const value = config.publicDir;
	if (value === undefined || value === null || value === false) return [];
	const list = Array.isArray(value) ? value : [value];
	if (!list.length) throw new Error('publicDir is an empty list. Use a folder, like "./public"');
	const out = outDir && path.resolve(root, outDir);
	const pages = pagesDir && path.resolve(pagesDir);
	const entries = [];
	for (const [i, item] of list.entries()) {
		const at = Array.isArray(value) ? `publicDir[${i}]` : "publicDir";
		const entry = typeof item === "string" ? { from: item } : item;
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${at} must be a folder, or { from, to, only, skip }`);
		const unknown = Object.keys(entry).filter((k) => !["from", "to", "only", "skip"].includes(k));
		if (unknown.length) throw new Error(`${at}: "${unknown[0]}" is not a setting. The settings are from, to, only and skip`);
		if (typeof entry.from !== "string" || !entry.from) throw new Error(`${at}${typeof item === "string" ? "" : ".from"} must be the path of a folder, like "./public"`);
		const dir = path.resolve(root, entry.from);
		const stat = await fs.stat(dir).catch(() => null);
		if (!stat?.isDirectory()) throw new Error(`${at}: can't find the folder "${entry.from}"`);
		if (out && (inside(dir, out) || inside(out, dir))) throw new Error(`${at} "${entry.from}" and outDir can't hold each other: the build would copy its own output. Use a separate folder`);
		if (pages && (inside(dir, pages) || inside(pages, dir))) throw new Error(`${at} "${entry.from}" and the pages folder can't hold each other: the .arcm files would be copied to the site`);
		let to = entry.to ?? "";
		if (typeof to !== "string" || to.startsWith("/") || to.split("/").includes("..") || /[\\?#%]/.test(to)) throw new Error(`${at}.to must be a folder inside the site, like "assets/viewer" (got ${JSON.stringify(entry.to)})`);
		to = to.replace(/\/+$/, "");
		entries.push({ dir, to, only: toRegExp(entry.only, at, "only"), skip: toRegExp(entry.skip, at, "skip"), label: entry.from });
	}
	return entries;
}

// A path inside `from` ("a/b.js") passes when it matches only (if given) and not skip. Names that start with a dot stay out.
const wanted = (entry, rel) => !rel.split("/").some((part) => part.startsWith(".")) && (!entry.only || entry.only.test(rel)) && !(entry.skip && entry.skip.test(rel));

// Every file to copy: [{ from (absolute), to ("assets/viewer/a.js"), entry }]
export async function publicFiles(entries) {
	const found = [];
	for (const entry of entries) {
		const walk = async (d, prefix) => {
			for (const e of await fs.readdir(d, { withFileTypes: true })) {
				if (e.name.startsWith(".")) continue;
				if (e.isDirectory()) await walk(path.join(d, e.name), `${prefix}${e.name}/`);
				else if (e.isFile() && wanted(entry, `${prefix}${e.name}`)) found.push({ from: path.join(d, e.name), to: entry.to ? `${entry.to}/${prefix}${e.name}` : `${prefix}${e.name}`, entry });
			}
		};
		await walk(entry.dir, "");
	}
	return found.sort((a, b) => a.to.localeCompare(b.to));
}

// Names that two public files, or a public file and a file the build writes, both want: stop, so none silently replaces the other
export function publicClashes(files, built) {
	const taken = new Set(built.map((f) => f.split(path.sep).join("/")));
	const clashes = [];
	for (const f of files) {
		if (taken.has(f.to)) clashes.push(f.to);
		taken.add(f.to);
	}
	return [...new Set(clashes)];
}

// dev: the file for a URL path, or null
export async function publicFileFor(entries, pathname) {
	for (const entry of entries) {
		const prefix = entry.to ? `/${entry.to}/` : "/";
		if (!pathname.startsWith(prefix)) continue;
		const decoded = decodePath(pathname.slice(prefix.length));
		if (decoded === null) continue;
		// checked against the folder itself, so a folder inside node_modules (a library's files) can be served
		const file = path.resolve(entry.dir, decoded);
		if (!inside(entry.dir, file) || file === entry.dir) continue;
		const rel = path.relative(entry.dir, file).split(path.sep).join("/");
		if (wanted(entry, rel) && (await fs.stat(file).then((s) => s.isFile()).catch(() => false))) return file;
	}
	return null;
}
