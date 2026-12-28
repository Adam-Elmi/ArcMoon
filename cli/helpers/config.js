// ###################
// arcmoon.config.js or arcmoon.config.json, only from the folder where arcmoon runs
// ###################

import path from "node:path";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { isExist } from "./file.js";
import { CONFIG_FILE, CONFIG_JSON } from "../constants.js";
import { reportWarning } from "./report.js";

let resolvedConfigPath = null;

// ###################
// arcmoon.config.json: settings that are only data. Nothing runs, so any tool can read it, in the browser too.
// "pages" needs a function (paths), so it stays in arcmoon.config.js.
// ###################
async function loadJsonConfig(file) {
	const text = (await readFile(file, "utf8")).replace(/^\uFEFF/, "");
	if (!text.trim()) throw new Error(`${file} is empty. Write {} for the default settings`);
	let config;
	try {
		config = JSON.parse(text);
	} catch (err) {
		throw new Error(`${file} is not valid JSON: ${err.message}`);
	}
	if (config === null || typeof config !== "object" || Array.isArray(config)) throw new Error(`${CONFIG_JSON} must be an object, like { "site": "https://example.com" }`);
	if ("afterBuild" in config) throw new Error(`${CONFIG_JSON}: "afterBuild" can't be used here. It needs a function, which JSON can't hold. Use ${CONFIG_FILE}`);
	if ("pages" in config) throw new Error(`${CONFIG_JSON}: "pages" can't be used here. It needs a function (paths), which JSON can't hold. Use ${CONFIG_FILE} for pages made from data`);
	return config;
}

export async function loadConfig(root = process.cwd()) {
	const file = path.join(root, CONFIG_FILE);
	const jsonFile = path.join(root, CONFIG_JSON);
	const hasJs = await isExist(file);
	const hasJson = await isExist(jsonFile);
	if (hasJs && hasJson) throw new Error(`both ${CONFIG_FILE} and ${CONFIG_JSON} are in ${root}. Keep one of them, so it is clear which settings count`);
	if (hasJson) {
		const config = await loadJsonConfig(jsonFile);
		resolvedConfigPath = jsonFile;
		return config;
	}
	if (!hasJs) {
		resolvedConfigPath = null;
		return {};
	}
	resolvedConfigPath = file;
	const loaded = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
	const empty = !(await readFile(file, "utf8")).trim();
	if (empty || loaded.default === undefined) {
		reportWarning({ message: `${file} exports nothing; using the default settings. Add "export default { … }".` });
	}
	const config = loaded.default ?? {};
	if (typeof config !== "object" || Array.isArray(config)) throw new Error(`${CONFIG_FILE} must export an object`);
	return config;
}

export const getResolvedConfigPath = () => resolvedConfigPath;
