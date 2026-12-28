// ###################
// rewrites, notFound and arcmoon.json: what a server needs to know about the built site
// Pure functions: they read no files and print nothing.
// ###################

// ###################
// The `rewrites` and `notFound` settings. Returns { rewrites: [{ from, to }], notFound: "404.html" | null }
//   rewrites: [{ from: "/u/:handle", to: "/u/_.html" }]   :name is one part of the path, a last * is the rest
//   notFound: "404.html"
// pages: the built pages as file names ("index.html", "u/_.html"). When given, `to` and `notFound` must be one of them.
// ###################
export function normalizeRoutes({ rewrites, notFound } = {}, pages = null) {
	const exists = (file) => pages === null || pages.includes(file);
	const out = { rewrites: [], notFound: null };
	if (rewrites !== undefined && rewrites !== null) {
		if (!Array.isArray(rewrites)) throw new Error('rewrites must be a list, like [{ from: "/u/:handle", to: "/u/_.html" }]');
		for (const [i, entry] of rewrites.entries()) {
			const at = `rewrites[${i}]`;
			if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${at} must be like { from: "/u/:handle", to: "/u/_.html" }`);
			const { from, to } = entry;
			if (typeof from !== "string" || !from.startsWith("/") || from === "/") throw new Error(`${at}.from must start with "/" and name a path, like "/u/:handle" (got ${JSON.stringify(from)})`);
			if (/[?#]/.test(from)) throw new Error(`${at}.from can't have a ?query or #fragment (got ${JSON.stringify(from)})`);
			const parts = from.split("/").slice(1);
			parts.forEach((part, n) => {
				if (part === "*" && n !== parts.length - 1) throw new Error(`${at}.from: "*" can only be the last part (got ${JSON.stringify(from)})`);
				if (part.startsWith(":") && !/^:[A-Za-z_]\w*$/.test(part)) throw new Error(`${at}.from: "${part}" is not a name. Use a name like ":handle"`);
			});
			if (typeof to !== "string" || !to.startsWith("/") || !to.endsWith(".html")) throw new Error(`${at}.to must be a built page, like "/u/_.html" (got ${JSON.stringify(to)})`);
			if (!exists(to.slice(1))) throw new Error(`${at}.to: "${to}" is not a page of this build`);
			out.rewrites.push({ from, to });
		}
	}
	if (notFound !== undefined && notFound !== null) {
		if (typeof notFound !== "string" || !notFound.endsWith(".html") || notFound.startsWith("/")) throw new Error(`notFound must be a built page file, like "404.html" (got ${JSON.stringify(notFound)})`);
		if (!exists(notFound)) throw new Error(`notFound: "${notFound}" is not a page of this build`);
		out.notFound = notFound;
	}
	return out;
}

// matchRewrite lives in core/routes.js (it also runs in the browser and in a Node server); it is exported from here as before
export { matchRewrite, matchPage, routesFor, routeOf } from "../core/routes.js";

// ###################
// The text of dist/arcmoon.json. pages: [{ name, html }]; noindex: the page files that ask to stay out of search.
// isNoindex is passed in, so this file does not depend on how a page is read.
// ###################
export function manifestFile({ pages, rewrites = [], notFound = null, isNoindex }) {
	const files = pages.map((page) => `${page.name}.html`).sort();
	const manifest = {
		pages: files,
		notFound,
		noindex: pages.filter((page) => isNoindex(page.html)).map((page) => `${page.name}.html`).sort(),
		rewrites
	};
	return `${JSON.stringify(manifest, null, 2)}\n`;
}
