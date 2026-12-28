// ###################
// arcmoon check: look for mistakes in a built site. Reads HTML files, runs no code, uses no network.
// ###################

import { readFile, readdir } from "node:fs/promises";
import { join, relative, resolve, sep, posix } from "node:path";
import { fromHtml } from "hast-util-from-html";
import { loadGraph } from "./compiler.js";
import unknownTags from "../core/tags.js";
import { matchPage } from "../core/routes.js";

// error: the site is broken for visitors. warning: a likely mistake.
export const RULES = {
	"broken-link": "error",
	"missing-file": "error",
	"duplicate-id": "warning",
	"empty-link": "warning",
	"img-alt": "warning",
	"html-lang": "warning",
	"title": "warning",
	// source files (checkSources)
	"syntax": "error",
	"import": "error",
	"markup": "warning"
};

const checkIgnore = (ignore) => {
	for (const rule of ignore) if (!(rule in RULES)) throw new Error(`unknown rule "${rule}"; the rules are ${Object.keys(RULES).join(", ")}`);
	return new Set(ignore);
};

const MAX_FILES = 50000;

// ###################
// Every file in the site, as "/about/index.html" paths. Hidden folders and node_modules are not part of a site.
// ###################
const listFiles = async (root) => {
	const files = new Set();
	const htmlFiles = [];
	const walk = async (dir) => {
		let entries;
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries) {
			if (e.name.startsWith(".") || e.name === "node_modules") continue;
			const full = join(dir, e.name);
			if (e.isDirectory()) await walk(full);
			else if (e.isFile()) {
				if (files.size >= MAX_FILES) throw new Error(`more than ${MAX_FILES} files in ${root}: is this the right folder?`);
				const site = "/" + relative(root, full).split(sep).join("/");
				files.add(site);
				if (/\.html?$/i.test(e.name)) htmlFiles.push({ full, site });
			}
		}
	};
	await walk(root);
	return { files, htmlFiles };
};

// ###################
// Walk a hast tree without recursion (a page can be deeply nested)
// ###################
const walkTree = (root, visit) => {
	const stack = [root];
	while (stack.length) {
		const node = stack.pop();
		visit(node);
		if (node.children) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
	}
};

const text = (node) => {
	let out = "";
	walkTree(node, (n) => {
		if (n.type === "text") out += n.value;
	});
	return out;
};

const hasLabel = (node) => {
	let labelled = false;
	walkTree(node, (n) => {
		if (n.type !== "element") return;
		const p = n.properties ?? {};
		if (n.tagName === "img" && String(p.alt ?? "").trim()) labelled = true;
		if (p.ariaLabel || p.ariaLabelledBy || (n !== node && p.title) || n.tagName === "title") labelled = true;
	});
	return labelled;
};

// ###################
// Where a link points, or null for ones this check doesn't look at (other sites, mailto:, data: …)
// ###################
const decode = (v) => {
	try {
		return decodeURIComponent(v);
	} catch {
		return v; // a stray % in the link: use it as written
	}
};

const parseTarget = (value) => {
	const v = String(value ?? "").trim();
	if (!v) return null;
	if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(v)) return null; // https:, mailto:, tel:, javascript:, data:, //host
	const hash = v.indexOf("#");
	const beforeHash = hash === -1 ? v : v.slice(0, hash);
	const fragment = hash === -1 ? null : decode(v.slice(hash + 1));
	const q = beforeHash.indexOf("?");
	const path = decode(q === -1 ? beforeHash : beforeHash.slice(0, q));
	return { path, fragment };
};

// "/team" can be team.html or team/index.html, like the dev server and most hosts serve it
const candidates = (sitePath) => {
	const list = [sitePath];
	if (sitePath.endsWith("/")) list.push(sitePath + "index.html");
	else {
		if (!/\.[^/]+$/.test(sitePath)) list.push(sitePath + ".html", sitePath + "/index.html");
	}
	return list;
};

// ###################
// The `check` setting in the config: { ignoreLinks: ["/data/", "/auth/"] }. Links whose path starts with one of these are not checked
// (a server answers them, so they are not files in the built folder).
export function normalizeCheckSetting(check) {
	if (check === undefined || check === null) return { ignoreLinks: [] };
	if (typeof check !== "object" || Array.isArray(check)) throw new Error('check must be like { ignoreLinks: ["/data/", "/api/"] }');
	const unknown = Object.keys(check).filter((k) => k !== "ignoreLinks");
	if (unknown.length) throw new Error(`check: "${unknown[0]}" is not a setting. The setting is ignoreLinks`);
	const list = check.ignoreLinks ?? [];
	if (!Array.isArray(list)) throw new Error('check.ignoreLinks must be a list, like ["/data/", "/api/"]');
	for (const [i, value] of list.entries()) {
		if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) throw new Error(`check.ignoreLinks[${i}] must be the start of a path, like "/data/" (got ${JSON.stringify(value)})`);
	}
	return { ignoreLinks: list };
}

// checkSite(dir, { ignore, ignoreLinks, rewrites }) -> { files, pages, findings }
// rewrites: the `rewrites` setting; a link that one of them answers (/read/<id>.html -> read.html) is fine when its page is in the site
// finding: { rule, severity, file, position: { line, character } | null, message }  (line and character start at 0)
// ###################
export async function checkSite(dir, options = {}) {
	const root = resolve(dir);
	const ignore = checkIgnore(options.ignore ?? []);
	const { ignoreLinks } = normalizeCheckSetting({ ignoreLinks: options.ignoreLinks });
	const rewrites = Array.isArray(options.rewrites) ? options.rewrites : [];

	const { files, htmlFiles } = await listFiles(root);
	const findings = [];
	const add = (rule, page, node, message) => {
		if (ignore.has(rule)) return;
		const start = node?.position?.start;
		findings.push({
			rule,
			severity: RULES[rule],
			file: relative(process.cwd(), join(root, page.site)).split(sep).join("/"),
			position: start ? { line: start.line - 1, character: start.column - 1 } : null,
			message
		});
	};

	// parse every page once: its ids and what it links to
	const pages = new Map();
	for (const html of htmlFiles) {
		// vfile-location (used by fromHtml) rescans the whole text for "\r" on every line, so a big file with
		// only "\n" breaks takes minutes. Lines and columns are the same with CRLF, and parse5 turns it back to "\n".
		const tree = fromHtml((await readFile(html.full, "utf8")).replace(/(?<!\r)\n/g, "\r\n"));
		const page = { ...html, ids: new Set(), seenIds: new Map(), refs: [] };
		walkTree(tree, (n) => {
			if (n.type !== "element") return;
			const p = n.properties ?? {};
			if (typeof p.id === "string" && p.id) {
				if (page.seenIds.has(p.id)) add("duplicate-id", page, n, `id="${p.id}" is used more than once on this page (first at line ${page.seenIds.get(p.id).position?.start.line ?? "?"})`);
				else page.seenIds.set(p.id, n);
				page.ids.add(p.id);
			}
			if (n.tagName === "a" && typeof p.name === "string" && p.name) page.ids.add(p.name);
			if (n.tagName === "html" && !page.html) page.html = n;
			if (n.tagName === "head" && !page.head) page.head = n;
			// alt="" is fine: it says the image is only decoration. A missing alt says nothing.
			if (n.tagName === "img" && p.alt === undefined) {
				const src = typeof p.src === "string" ? ` src="${p.src}"` : "";
				add("img-alt", page, n, `<img${src}> has no alt attribute (write alt="" if the picture is only decoration)`);
			}
			collectRefs(n, page);
		});
		// A page, not a piece of one: it has a doctype or a real <html> tag. (parse5 adds <html> to any file, but without a position.)
		const isDocument = tree.children.some((c) => c.type === "doctype") || Boolean(page.html?.position);
		if (isDocument) {
			const at = page.html?.position ? page.html : null;
			const lang = page.html?.properties?.lang;
			if (typeof lang !== "string" || !lang.trim()) {
				add("html-lang", page, at, `<html> has no lang attribute, so screen readers and translation tools have to guess the language`);
			}
			const title = (page.head?.children ?? []).find((c) => c.type === "element" && c.tagName === "title");
			if (!title) add("title", page, page.head?.position ? page.head : at, `this page has no <title>`);
			else if (!text(title).trim()) add("title", page, title, `this page's <title> is empty`);
		}
		pages.set(html.site, page);
	}

	// ###################
	// Links and files
	// ###################
	const resolveSitePath = (page, path) => {
		if (path === "") return page.site; // "#x" and "?x": this page
		// like a browser: "../" at the top of the site stays at the top, so a link can never reach outside it
		return posix.normalize(path.startsWith("/") ? path : posix.join(posix.dirname(page.site), path));
	};
	const find = (sitePath) => candidates(sitePath).find((c) => files.has(c)) ?? null;
	// a link that a rewrite answers: the page the rewrite shows
	const rewritten = (sitePath) => {
		const hit = rewrites.length ? matchPage(rewrites, sitePath.startsWith("/") ? sitePath : `/${sitePath}`) : null;
		return hit && files.has(hit.to) ? hit.to : null;
	};

	for (const page of pages.values()) {
		for (const ref of page.refs) {
			const target = parseTarget(ref.value);
			if (!target) continue;
			const where = resolveSitePath(page, target.path);
			if (ignoreLinks.some((prefix) => `/${where}`.startsWith(prefix) || where.startsWith(prefix))) continue;
			const shown = `<${ref.tag} ${ref.attr}="${ref.value}">`;
			const rule = ref.tag === "a" ? "broken-link" : "missing-file";
			const found = find(where) ?? rewritten(where);
			if (!found) {
				add(rule, page, ref.node, ref.tag === "a" ? `${shown} points to a page or file that isn't in the site` : `${shown} is not in the site`);
				continue;
			}
			if (ref.tag === "a" && target.fragment && !/^(top)?$/i.test(target.fragment)) {
				const targetPage = pages.get(found);
				if (targetPage && !targetPage.ids.has(target.fragment)) {
					add("broken-link", page, ref.node, `${shown} points to #${target.fragment}, which isn't on ${found === page.site ? "this page" : found}`);
				}
			}
		}
	}

	findings.sort((a, b) => a.file.localeCompare(b.file) || (a.position?.line ?? 0) - (b.position?.line ?? 0) || (a.position?.character ?? 0) - (b.position?.character ?? 0));
	return { root, files: files.size, pages: pages.size, findings };

	// every attribute that names a file or a page
	function collectRefs(n, page) {
		const p = n.properties ?? {};
		const push = (attr, value) => {
			if (typeof value === "string") page.refs.push({ tag: n.tagName, attr, value, node: n });
		};
		const tag = n.tagName;
		if (tag === "a" || tag === "area") {
			if (typeof p.href === "string") push("href", p.href);
			if (tag === "a" && typeof p.href === "string" && !text(n).trim() && !hasLabel(n) && !p.ariaLabel && !p.title) {
				add("empty-link", page, n, `<a href="${p.href}"> has no text, so a screen reader can't say where it goes`);
			}
		} else if (tag === "link") {
			if (typeof p.href === "string" && !(Array.isArray(p.rel) ? p.rel : [p.rel]).some((r) => /^(canonical|alternate|dns-prefetch|preconnect)$/i.test(r))) push("href", p.href);
		} else if (tag === "script" || tag === "iframe" || tag === "embed" || tag === "img" || tag === "source" || tag === "video" || tag === "audio" || tag === "track") {
			if (typeof p.src === "string") push("src", p.src);
			if (typeof p.poster === "string") push("poster", p.poster);
			const srcset = p.srcSet ?? p.srcset;
			if (typeof srcset === "string") {
				for (const part of srcset.split(",")) {
					const url = part.trim().split(/\s+/)[0];
					if (url) push("srcset", url);
				}
			}
		}
	}
}

// ###################
// checkSources(files, { importAliases, cwd, ignore }) -> { files, findings }
// The .arcm files themselves, before a build: syntax, imports and markup. It reads and parses; it runs no ${ }$ or
// runtime code, so what only shows when code runs (a value that is undefined, an unused ref) is for the build to say.
// ###################
export async function checkSources(files, options = {}) {
	const { importAliases = {}, cwd = process.cwd() } = options;
	const ignore = checkIgnore(options.ignore ?? []);
	const findings = [];
	const seen = new Set();
	const shown = (file) => relative(cwd, file).split(sep).join("/") || file;
	const add = (rule, file, position, message) => {
		if (ignore.has(rule)) return;
		const key = `${rule}|${file}|${position?.line}|${position?.character}|${message}`;
		if (seen.has(key)) return; // a component used by many pages is checked once
		seen.add(key);
		findings.push({ rule, severity: RULES[rule], file: shown(file), position: position ?? null, message });
	};
	// ArcMoon errors read "file:line:col  message": the place is shown on its own
	const plain = (err) => {
		const text = String(err.message);
		const at = text.indexOf("  ");
		return err.source && at !== -1 && text.startsWith(err.source) ? text.slice(at + 2) : text;
	};

	for (const file of files) {
		let graph;
		try {
			graph = await loadGraph({ filename: file, importAliases, cwd });
		} catch (err) {
			if (err?.name === "ModuleError") add("import", err.source ?? file, err.position, plain(err));
			else if (err?.name === "LexerError" || err?.name === "ParserError") add("syntax", err.source ?? file, err.position, plain(err));
			else throw err;
			continue;
		}
		for (const w of unknownTags(graph)) add("markup", w.source, w.position, w.message);
	}

	findings.sort((a, b) => a.file.localeCompare(b.file) || (a.position?.line ?? 0) - (b.position?.line ?? 0) || (a.position?.character ?? 0) - (b.position?.character ?? 0));
	return { files: files.length, findings };
}
