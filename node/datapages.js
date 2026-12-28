// ###################
// Pages made from data: the `pages` setting in arcmoon.config.js
//   pages: [{ template: "templates/Book.arcm", name: "book/:id", paths: () => books.map((b) => ({ id: b.id, props: { book: b } })) }]
// One page for each item `paths()` returns. Read no files except to check the template exists.
// ###################

import { existsSync } from "node:fs";
import { resolve } from "node:path";

// A value that goes into a page name must be one safe part of a file name
const part = (value, at, param) => {
	const text = typeof value === "number" ? String(value) : value;
	if (typeof text !== "string" || !text) throw new Error(`${at}: "${param}" must be a text or a number (got ${JSON.stringify(value)})`);
	if (/[\\/?#%]/.test(text) || text.startsWith(".") || text.includes("..")) throw new Error(`${at}: "${param}" is ${JSON.stringify(text)}, which can't be part of a page name. It can't have / \\ ? # % or start with a dot`);
	return text;
};

// ###################
// The shape of the setting. Returns the entries as they are, or throws a message that names the wrong one.
// ###################
export function normalizePagesSetting(pages) {
	if (pages === undefined || pages === null) return [];
	if (!Array.isArray(pages)) throw new Error('pages must be a list, like [{ template: "templates/Book.arcm", name: "book/:id", paths: () => [...] }]');
	return pages.map((entry, i) => {
		const at = `pages[${i}]`;
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${at} must be like { template, name, paths }`);
		const { template, name, paths } = entry;
		if (typeof template !== "string" || !template.endsWith(".arcm")) throw new Error(`${at}.template must be the path of an .arcm file, like "templates/Book.arcm" (got ${JSON.stringify(template)})`);
		if (typeof name !== "string" || !name || name.startsWith("/") || name.endsWith("/") || name.endsWith(".html") || /[\\?#%]|\.\./.test(name)) throw new Error(`${at}.name must be a page name like "book/:id" (no leading or trailing "/", no ".html") (got ${JSON.stringify(name)})`);
		for (const segment of name.split("/")) {
			if (segment.startsWith(":") && !/^:[A-Za-z_]\w*$/.test(segment)) throw new Error(`${at}.name: "${segment}" is not a name. Use a name like ":id"`);
		}
		if (typeof paths !== "function") throw new Error(`${at}.paths must be a function that returns the list of pages: () => books.map((b) => ({ id: b.id, props: { book: b } }))`);
		return entry;
	});
}

// ###################
// Run each `paths()` and give the pages: [{ template (absolute), name, props, from: "pages[0]" }]
// Each item is { props, ...values for the :names }; { name } on an item replaces the name (for "books" and "books/2")
// ###################
export async function expandPages(pages, { cwd = process.cwd() } = {}) {
	const entries = normalizePagesSetting(pages);
	const out = [];
	for (const [i, entry] of entries.entries()) {
		const at = `pages[${i}]`;
		const template = resolve(cwd, entry.template);
		if (!existsSync(template)) throw new Error(`${at}.template: can't find "${entry.template}"`);
		const items = await entry.paths();
		if (!Array.isArray(items)) throw new Error(`${at}.paths() must return a list (got ${items === null ? "null" : typeof items})`);
		const names = entry.name.split("/");
		for (const [n, item] of items.entries()) {
			const here = `${at}.paths()[${n}]`;
			if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(`${here} must be an object like { id: "dune", props: { book } }`);
			const { props = {}, name: given, ...values } = item;
			let name;
			if (given !== undefined) {
				if (typeof given !== "string" || !given || given.startsWith("/") || given.endsWith("/") || given.endsWith(".html") || /[\\?#%]|\.\./.test(given)) throw new Error(`${here}.name must be a page name like "books/2" (got ${JSON.stringify(given)})`);
				name = given;
			} else {
				name = names.map((segment) => {
					if (!segment.startsWith(":")) return segment;
					const param = segment.slice(1);
					if (!(param in values)) throw new Error(`${here} has no "${param}", which the name "${entry.name}" needs`);
					return part(values[param], here, param);
				}).join("/");
			}
			if (props === null || typeof props !== "object" || Array.isArray(props)) throw new Error(`${here}.props must be an object`);
			try { structuredClone(props); } catch (err) { throw new Error(`${here}.props can't be used for a page: ${err.message}. Use plain data (text, numbers, lists, objects)`); }
			out.push({ template, name, props, from: at });
		}
	}
	// two pages with one name would write one file twice
	const seen = new Map();
	for (const page of out) {
		if (seen.has(page.name)) throw new Error(`the page name "${page.name}" is made twice (${seen.get(page.name)} and ${page.from})`);
		seen.set(page.name, page.from);
	}
	return out;
}
