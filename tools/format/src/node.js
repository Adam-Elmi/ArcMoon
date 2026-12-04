// ###################
// Node only: finds and reads .arcmoon-format.json
// ###################

import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { checkOptions, OptionsError } from "./options.js";

export const CONFIG_NAME = ".arcmoon-format.json";

const isFile = async (path) => {
	try {
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
};

// the first .arcmoon-format.json in the file's folder or above, or null
export async function findConfig(filepath) {
	let dir = dirname(resolve(filepath));
	while (true) {
		const candidate = join(dir, CONFIG_NAME);
		if (await isFile(candidate)) return candidate;
		const parent = dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

// ###################
// { options, path } from `config` (a path) or the file found for `filepath`; options is {} when there is none
// ###################
export async function resolveConfig(filepath, { config } = {}) {
	const path = config ? resolve(config) : filepath ? await findConfig(filepath) : null;
	if (!path) return { options: {}, path: null };
	let text;
	try {
		text = await readFile(path, "utf8");
	} catch (err) {
		throw new OptionsError(`${path}: cannot be read (${err.code ?? err.message})`);
	}
	let options;
	try {
		options = JSON.parse(text);
	} catch (err) {
		throw new OptionsError(`${path}: not valid JSON (${err.message})`);
	}
	return { options: checkOptions(options, { from: path, filepath: false }), path };
}
