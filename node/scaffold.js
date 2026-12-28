// ###################
// arcmoon create: what a new project holds, and writing it. It plans first (a list of files in memory), then writes.
// Nothing here asks a question, runs npm or uses the network.
// ###################

import { readdir, readFile, mkdir, writeFile, stat } from "node:fs/promises";
import { join, dirname, resolve, relative, sep, isAbsolute } from "node:path";
import { normalizeSite } from "./site.js";
import pkg from "../package.json" with { type: "json" };

export const TEMPLATES = {
	starter: "One page and one component: the smallest project that shows how ArcMoon works",
	site: "A small multi-page site with a shared layout, a menu, and sitemap.xml and robots.txt when you set its address"
};

const TEMPLATE_DIR = new URL("../templates/", import.meta.url);
const DEFAULT_NAME = "my-arcmoon-site";

// ###################
// A package name from what was typed: the last part of a path, lowercase, letters, digits and . _ - only.
// This is also what goes into the .arcm files (as a title), so no typed character can ever be ArcMoon syntax.
// ###################
export function projectName(input) {
	const last = String(input ?? "").trim().split(/[\\/]+/).filter(Boolean).at(-1) ?? "";
	const name = last.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/-{2,}/g, "-").replace(/^[._-]+|[._-]+$/g, "").slice(0, 60).replace(/[._-]+$/g, "");
	return name || DEFAULT_NAME;
}

// "my-site" -> "My Site"
export const titleOf = (name) => name.split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

const files = async (dir, base = dir) => {
	const out = [];
	for (const e of await readdir(dir, { withFileTypes: true })) {
		const full = join(dir, e.name);
		if (e.isDirectory()) out.push(...(await files(full, base)));
		else if (e.isFile()) out.push(relative(base, full).split(sep).join("/"));
	}
	return out;
};

const fill = (text, vars, file) =>
	text.replace(/\{\{(\w+)\}\}/g, (_m, key) => {
		if (!(key in vars)) throw new Error(`the template file ${file} uses {{${key}}}, which is not a known value`);
		return vars[key];
	});

// ###################
// planProject({ template, name, site }) -> { name, title, template, files: [{ path, contents }] }
// name is made into a safe project name. site (optional) is checked like the `site` setting (§9.5).
// ###################
export async function planProject({ template = "starter", name, site } = {}) {
	if (!Object.hasOwn(TEMPLATES, template)) throw new Error(`unknown template "${template}"; choose ${Object.keys(TEMPLATES).join(" or ")}`);
	const safe = projectName(name);
	const title = titleOf(safe);
	const address = site === undefined || site === null || site === "" ? null : normalizeSite(site);
	const vars = { name: safe, title };

	const planned = [];
	const root = new URL(`${template}/`, TEMPLATE_DIR);
	for (const file of await files(root.pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
		const text = await readFile(new URL(file, root), "utf8");
		// npm leaves .gitignore out of a published package, so it is stored as _gitignore
		planned.push({ path: file.replace(/(^|\/)_gitignore$/, "$1.gitignore"), contents: fill(text, vars, `${template}/${file}`) });
	}

	planned.push({
		path: "package.json",
		contents: `${JSON.stringify({
			name: safe,
			version: "0.1.0",
			private: true,
			type: "module", // arcmoon.config.js is an ES module; without this Node warns on every command
			scripts: { dev: "arcmoon dev pages", build: "arcmoon build pages", preview: "arcmoon preview", check: "arcmoon build pages && arcmoon check dist --source pages" },
			devDependencies: { arcmoon: `^${pkg.version}` }
		}, null, 2)}\n`
	});
	planned.push({
		path: "arcmoon.config.js",
		contents: `// ArcMoon settings. Everything is documented at https://github.com/Adam-Elmi/ArcMoon\nexport default {\n\timportAliases: { "@": "./src" },\n\toutDir: "./dist"${address ? `,\n\tsite: ${JSON.stringify(address)}` : ""}\n};\n`
	});
	// sorted by code point, so the order is the same on every machine
	return { name: safe, title, template, files: planned.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) };
}

// ###################
// checkFolder(dir) -> the full path, or an error saying why the folder can't be used.
// writeProject(dir, files) -> the paths written
// The folder must not exist or must be empty (a .git folder is fine). Nothing is ever overwritten, and every path stays inside the folder.
// ###################
export async function checkFolder(dir, label = dir) {
	const target = resolve(dir);
	let info = null;
	try {
		info = await stat(target);
	} catch {
		// does not exist yet: it is created
	}
	if (info) {
		if (!info.isDirectory()) throw new Error(`"${label}" is a file, not a folder`);
		const entries = (await readdir(target)).filter((n) => n !== ".git");
		if (entries.length) throw new Error(`"${label}" is not empty (${entries.length} item${entries.length === 1 ? "" : "s"}, like ${entries[0]}). Pick a new or empty folder`);
	}
	return target;
}

export async function writeProject(dir, planned, label = dir) {
	const target = await checkFolder(dir, label);
	// every path is checked before anything is written
	const seen = new Set();
	for (const f of planned) {
		if (seen.has(f.path)) throw new Error(`the file "${f.path}" appears twice in the project`);
		seen.add(f.path);
	}
	for (const f of planned) {
		const full = resolve(target, f.path);
		const rel = relative(target, full);
		if (isAbsolute(f.path) || rel === "" || rel.split(sep)[0] === "..") throw new Error(`the file path "${f.path}" is outside the project folder`);
	}
	await mkdir(target, { recursive: true });
	const written = [];
	for (const f of planned) {
		const full = resolve(target, f.path);
		await mkdir(dirname(full), { recursive: true });
		await writeFile(full, f.contents, { flag: "wx" });
		written.push(f.path);
	}
	return written;
}
