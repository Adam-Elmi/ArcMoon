// ###################
// afterBuild: a function in arcmoon.config.js that runs once after `arcmoon build <folder>`, for files that need code
// (a search index made from your data, a favicon drawn by a script).
//   afterBuild: async ({ outDir, pages, write }) => { await write("search-index.json", JSON.stringify(index)); }
// pages: the page names that were built. write(path, text): a file in outDir; a path that leaves outDir is refused.
// dev: true when `arcmoon dev` runs it: write keeps the files in memory and serves them, so skip other work on disk.
// ###################

import fs from "node:fs/promises";
import path from "node:path";
import { inside } from "./static.js";

export function normalizeAfterBuild(value) {
	if (value === undefined || value === null) return null;
	if (typeof value !== "function") throw new Error('afterBuild must be a function, like async ({ outDir, pages, write }) => { await write("search-index.json", "{}") }');
	return value;
}

// memory: a Map. Given (arcmoon dev), write keeps the files in it and writes nothing to disk, and the function gets dev: true.
export async function runAfterBuild(fn, { outDir, pages, built = [], memory = null }) {
	const root = path.resolve(outDir);
	const written = [];
	const write = async (file, contents) => {
		if (typeof file !== "string" || !file) throw new Error('write needs a path inside the site, like write("search-index.json", text)');
		const target = path.resolve(root, file);
		if (target === root || !inside(root, target)) throw new Error(`write("${file}"): the path is outside ${outDir}`);
		if (typeof contents !== "string" && !(contents instanceof Uint8Array)) throw new Error(`write("${file}"): the contents must be text or bytes`);
		if (memory) memory.set(path.relative(root, target).split(path.sep).join("/"), typeof contents === "string" ? Buffer.from(contents) : Buffer.from(contents));
		else {
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, contents);
		}
		written.push(path.relative(root, target).split(path.sep).join("/"));
	};
	try {
		await fn({ outDir: root, pages, built, write, dev: Boolean(memory) });
	} catch (err) {
		throw new Error(`afterBuild: ${err?.message ?? err}`, { cause: err });
	}
	return written;
}
