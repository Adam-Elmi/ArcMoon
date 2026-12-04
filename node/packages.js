// ###################
// ArcMoon packages installed in node_modules: which ones there are, which .arcm files they hold, and search.
// Reads folder and file names and each package.json only. It never reads a .arcm file or runs anything.
// ###################

import { readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, dirname, relative, sep, isAbsolute } from "node:path";

// ###################
// Where a package keeps its .arcm files, from the "arcmoon" field of its package.json:
// true or {} is the package root ("") and { dir: "icons" } is that folder. null: not an ArcMoon package.
// ###################
export const arcmoonDir = (packageDir, cache = new Map()) => {
	if (cache.has(packageDir)) return cache.get(packageDir);
	let dir = null;
	try {
		const field = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")).arcmoon;
		if (field === true) dir = "";
		else if (field && typeof field === "object" && !Array.isArray(field)) dir = typeof field.dir === "string" ? field.dir : "";
	} catch {
		// no package.json, or not valid JSON: not an ArcMoon package
	}
	cache.set(packageDir, dir);
	return dir;
};

const isFolder = (path) => stat(path).then((s) => s.isDirectory(), () => false);

// ###################
// findPackages(cwd) -> [{ name, version, packageDir, root, problem }]
// Every package with an "arcmoon" field in node_modules, here and in the folders above (like imports are looked up).
// The nearest one wins when a name is found twice. root is where its .arcm files are; problem is set when `dir` leaves the package.
// ###################
export async function findPackages(cwd = process.cwd()) {
	const found = new Map();
	const cache = new Map();
	let dir = cwd;
	while (true) {
		const modules = join(dir, "node_modules");
		let names = [];
		try {
			names = await readdir(modules);
		} catch {
			// no node_modules here
		}
		const candidates = [];
		for (const name of names) {
			if (name.startsWith(".")) continue;
			if (name.startsWith("@")) {
				for (const inner of await readdir(join(modules, name)).catch(() => [])) if (!inner.startsWith(".")) candidates.push(`${name}/${inner}`);
			} else candidates.push(name);
		}
		for (const name of candidates) {
			if (found.has(name)) continue;
			const packageDir = join(modules, name);
			if (!(await isFolder(packageDir))) continue;
			const inner = arcmoonDir(packageDir, cache);
			if (inner === null) continue;
			const root = join(packageDir, inner);
			const outside = relative(packageDir, root).split(sep)[0] === ".." || isAbsolute(inner);
			let version = null;
			try {
				version = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8")).version ?? null;
			} catch {}
			found.set(name, { name, version, packageDir, root, problem: outside ? `"arcmoon": { "dir": ${JSON.stringify(inner)} } leaves the package` : null });
		}
		const up = dirname(dir);
		if (up === dir) break;
		dir = up;
	}
	return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const MAX_FILES = 100000;

// ###################
// The .arcm files of a package, as paths from its root with "/" ("outline/copy.arcm"): the path an import adds after the package name.
// Folders are walked at any depth; node_modules, hidden folders and links to folders are skipped.
// ###################
export async function listArcmFiles(pkg) {
	if (pkg.problem) return [];
	const files = [];
	const walk = async (dir, prefix) => {
		let entries;
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			if (e.name.startsWith(".") || e.name === "node_modules") continue;
			if (e.isDirectory()) await walk(join(dir, e.name), `${prefix}${e.name}/`);
			else if (e.name.endsWith(".arcm") && (e.isFile() || e.isSymbolicLink())) {
				if (files.length >= MAX_FILES) throw new Error(`more than ${MAX_FILES} .arcm files in ${pkg.name}`);
				files.push(`${prefix}${e.name}`);
			}
		}
	};
	await walk(pkg.root, "");
	return files.sort();
}

// ###################
// A name to import it as, from the whole path: "outline/copy.arcm" is OutlineCopy, "file-volume-2.arcm" is FileVolume2.
// It always starts with a letter, so it is a valid component name ("0.arcm" is Icon0).
// ###################
export function aliasFor(path) {
	const words = path.replace(/\.arcm$/, "").split(/[^A-Za-z0-9]+/).filter(Boolean);
	const name = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
	return /^[A-Za-z]/.test(name) ? name : `Icon${name}`;
}

export const importLine = (packageName, path) => `[import = ${aliasFor(path)}: "${packageName}/${path}" !]`;

// ###################
// searchFiles(files, query) -> paths that match, best first
// Every word of the query (split at spaces and "/") must be in the path. A file named exactly as the query comes first,
// then names that start with it, then names that contain it, then paths that match only in a folder name.
// ###################
export function searchFiles(files, query) {
	const words = String(query).toLowerCase().split(/[\s/]+/).filter(Boolean);
	if (!words.length) return [];
	const whole = words.join("-");
	const ranked = [];
	for (const path of files) {
		const lower = path.toLowerCase().replace(/\.arcm$/, "");
		if (!words.every((w) => lower.includes(w))) continue;
		const name = lower.slice(lower.lastIndexOf("/") + 1);
		const rank = name === whole || name === words.join("") ? 0 : name.startsWith(words.at(-1)) || name.startsWith(whole) ? 1 : words.every((w) => name.includes(w)) ? 2 : 3;
		ranked.push({ path, rank });
	}
	return ranked.sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || a.path.localeCompare(b.path)).map((r) => r.path);
}
