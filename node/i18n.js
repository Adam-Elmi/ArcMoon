// ###################
// The i18n setting of arcmoon.config.js: read the languages once, check them, and give
// { default, codes, files, dict: { en: { "nav.books": "Books" } }, lazy: { ar: true }, urls: { fr: "https://..." } }
// A language is written as:
//   "lang/en.json"                     a file, put in the pages
//   async () => ({ ... })              a function (a server, at build time), called once
//   { file: "lang/ar.json", lazy: true }   a file the browser loads when it is chosen
//   { url: "https://..." }             a server the browser asks when it is chosen (not read at build)
// dict has no entry for a url language (the build does not read it)
// ###################

import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { flatten, CODE_RE } from "../core/i18n.js";

const SHAPE = 'i18n: { default: "en", languages: { en: "lang/en.json", so: "lang/so.json" } }';
const cache = new Map(); // "file:mtime" -> dictionary
const called = new WeakMap(); // a function -> its flat dictionary (it is called once)

const check = (json, where) => {
	if (json === null || typeof json !== "object" || Array.isArray(json)) throw new Error(`i18n: ${where} must be an object, like { "hello": "Hello" }`);
	const problems = [];
	const dict = flatten(json, problems);
	if (problems.length) throw new Error(`i18n: ${where}: ${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ""}`);
	return dict;
};

const readLanguage = (code, file, cwd) => {
	const path = resolve(cwd, file);
	let stamp;
	try {
		stamp = `${path}:${statSync(path).mtimeMs}`;
	} catch {
		throw new Error(`i18n: the file of "${code}" is missing: ${file} (looked for ${path})`);
	}
	if (cache.has(stamp)) return cache.get(stamp);
	let json;
	try {
		json = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
	} catch (err) {
		throw new Error(`i18n: ${file} is not valid JSON: ${err.message}`);
	}
	const dict = check(json, file);
	cache.set(stamp, dict);
	return dict;
};

const callLanguage = (code, fn) => {
	if (!called.has(fn)) {
		called.set(
			fn,
			(async () => {
				let json;
				try {
					json = await fn();
				} catch (err) {
					throw new Error(`i18n.languages.${code} (function) failed: ${err?.message ?? err}`);
				}
				return check(json, `i18n.languages.${code} (function)`);
			})()
		);
	}
	return called.get(fn);
};

const kindOf = (code, entry) => {
	if (typeof entry === "string") {
		if (!entry.endsWith(".json")) throw new Error(`i18n.languages.${code} must be the path of a .json file, like "lang/${code}.json"`);
		return { kind: "file", file: entry };
	}
	if (typeof entry === "function") return { kind: "function" };
	const bad = () => new Error(`i18n.languages.${code} must be a path to a .json file, a function, { url: "https://..." } or { file: "lang/${code}.json", lazy: true }`);
	if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw bad();
	if ("url" in entry) {
		if (Object.keys(entry).length > 1) throw new Error(`i18n.languages.${code}: { url } takes only the url`);
		if (typeof entry.url !== "string" || !entry.url) throw new Error(`i18n.languages.${code}.url must be an address, like "https://api.example.com/lang/${code}" or "/api/lang/${code}"`);
		return { kind: "url", url: entry.url };
	}
	if ("file" in entry) {
		if (Object.keys(entry).some((k) => k !== "file" && k !== "lazy")) throw bad();
		if (typeof entry.file !== "string" || !entry.file.endsWith(".json")) throw new Error(`i18n.languages.${code}.file must be the path of a .json file, like "lang/${code}.json"`);
		if ("lazy" in entry && typeof entry.lazy !== "boolean") throw new Error(`i18n.languages.${code}.lazy must be true or false`);
		return { kind: "file", file: entry.file, lazy: entry.lazy === true };
	}
	throw bad();
};

export const loadI18n = async (setting, cwd = process.cwd()) => {
	if (setting === undefined || setting === null || setting === false) return null;
	if (typeof setting !== "object" || Array.isArray(setting)) throw new Error(`i18n must be like ${SHAPE}`);
	const { default: main, languages } = setting;
	if (languages === null || typeof languages !== "object" || Array.isArray(languages) || !Object.keys(languages).length) throw new Error(`i18n.languages must list the languages, like ${SHAPE}`);
	const codes = Object.keys(languages);
	for (const code of codes) if (!CODE_RE.test(code)) throw new Error(`i18n.languages: "${code}" is not a language code. Use a code like en, so, ar or pt-BR`);
	if (typeof main !== "string" || !codes.includes(main)) throw new Error(`i18n.default must be one of ${codes.join(", ")}, got ${JSON.stringify(main)}`);
	const out = { default: main, codes, files: {}, dict: {}, lazy: {}, urls: {} };
	for (const code of codes) {
		const entry = kindOf(code, languages[code]);
		if (code === main && (entry.kind === "url" || entry.lazy)) throw new Error(`i18n.default ("${main}") can't be ${entry.kind === "url" ? "a { url }" : "lazy"}: the pages are built in it`);
		if (entry.kind === "url") {
			out.urls[code] = entry.url;
			out.files[code] = entry.url;
		} else if (entry.kind === "function") {
			out.files[code] = "a function";
			out.dict[code] = await callLanguage(code, languages[code]);
		} else {
			out.files[code] = entry.file;
			if (entry.lazy) out.lazy[code] = true;
			out.dict[code] = readLanguage(code, entry.file, cwd);
		}
	}
	return out;
};
