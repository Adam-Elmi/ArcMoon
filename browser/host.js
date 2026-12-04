// ###################
// Files in the browser: virtual files first, then fetch from baseUrl
// ###################

import { resolve, dirname, normalize } from "pathe";

// ###################
// Every id is a path from the virtual root: "/pages/index.arcm"
// ###################
export const toId = (path) => normalize(path.startsWith("/") ? path : `/${path}`);

export function createHost({ files = {}, baseUrl = null } = {}) {
	const table = new Map(Object.entries(files).map(([path, text]) => [toId(path), text]));
	const fetched = new Map();

	const readFile = async (id) => {
		if (table.has(id)) return table.get(id);
		if (fetched.has(id)) return fetched.get(id);
		if (!baseUrl) throw new Error(`"${id}" is not in files, and no baseUrl is set`);
		const url = new URL(id.slice(1), baseUrl);
		const res = await fetch(url);
		if (!res.ok) throw new Error(`fetch ${url} failed: ${res.status}`);
		const text = await res.text();
		fetched.set(id, text);
		return text;
	};

	// ###################
	// Sync reads only see files already in memory
	// ###################
	const readFileSync = (id) => {
		if (table.has(id)) return table.get(id);
		if (fetched.has(id)) return fetched.get(id);
		throw new Error(`"${id}" is not loaded; use readFile from node:fs/promises to fetch it`);
	};

	// ###################
	// A package with "arcmoon" in its package.json can be imported without its folder.
	// The browser can't look around, so this only works when that package.json is in files.
	// The path as written wins; the folder is tried only when that file isn't there.
	// ###################
	const fromPackage = (path) => {
		const direct = toId(`/node_modules/${path}`);
		if (table.has(direct)) return direct;
		const parts = path.split("/");
		const len = parts[0].startsWith("@") ? 2 : 1;
		if (parts.length <= len) return direct;
		const base = `/node_modules/${parts.slice(0, len).join("/")}`;
		const manifest = table.get(`${base}/package.json`);
		if (manifest === undefined) return direct;
		let field;
		try {
			field = JSON.parse(manifest).arcmoon;
		} catch {
			return direct;
		}
		const dir = field === true ? "" : field && typeof field === "object" && typeof field.dir === "string" ? field.dir : field && typeof field === "object" && !Array.isArray(field) ? "" : null;
		if (dir === null) return direct;
		const mapped = toId(`${base}/${dir}/${parts.slice(len).join("/")}`);
		return mapped.startsWith(`${base}/`) && table.has(mapped) ? mapped : direct;
	};

	return {
		resolve: (path, from) => {
			if (path.startsWith("/")) return toId(path);
			if (path.startsWith(".")) return resolve(dirname(from), path);
			return fromPackage(path);
		},
		readFile,
		readFileSync,
		exists: (id) => table.has(id) || fetched.has(id)
	};
}
