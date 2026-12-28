// ###################
// Routes: which page answers an address, and what the :names of a rewrite caught.
// Pure functions that touch no files: they run in the build, in the browser (ArcMoon.params) and in a Node server (arcmoon/routes).
// ###################

// ###################
// The first rewrite that matches a path, with what the :names caught. null when none does.
//   matchRewrite([{ from: "/u/:handle", to: "/u/_.html" }], "/u/sahra") -> { to: "/u/_.html", params: { handle: "sahra" } }
// A trailing "/" is ignored, and a :name never matches an empty part.
// ###################
export function matchRewrite(rewrites, pathname) {
	const path = pathname.split("/").slice(1);
	if (path.length > 1 && path.at(-1) === "") path.pop();
	for (const { from, to } of rewrites) {
		const pattern = from.split("/").slice(1);
		const rest = pattern.at(-1) === "*";
		const fixed = rest ? pattern.slice(0, -1) : pattern;
		if (rest ? path.length < fixed.length : path.length !== fixed.length) continue;
		const params = {};
		let ok = true;
		for (const [i, part] of fixed.entries()) {
			if (part.startsWith(":")) {
				if (path[i] === "") { ok = false; break; }
				try { params[part.slice(1)] = decodeURIComponent(path[i]); } catch { ok = false; break; }
			} else if (part !== path[i]) { ok = false; break; }
		}
		if (!ok) continue;
		if (rest) params["*"] = path.slice(fixed.length).join("/");
		return { to, params };
	}
	return null;
}

// ###################
// matchRewrite for an address a person opens: /read/git-tips.html and /read/git-tips are the same book, so a name that
// caught "git-tips.html" gets the ".html" taken off. A rewrite that names ".html" itself (from: "/old.html") is left as it is.
// ###################
export function matchPage(rewrites, pathname) {
	const found = matchRewrite(rewrites, pathname);
	if (!found || !/\.html$/i.test(pathname) || !Object.keys(found.params).length) return found;
	return matchRewrite(rewrites, pathname.replace(/\.html$/i, "")) ?? found;
}

// ###################
// The patterns of the rewrites that show one page, for ArcMoon.params() on that page.
//   routesFor([{ from: "/read/:id", to: "/read.html" }], "/read.html") -> ["/read/:id"]
// target is the page as an address: "/read.html", "/read" and "/read/index.html" are the same page.
// ###################
const pageKey = (path) => path.replace(/\.html$/i, "").replace(/\/index$/, "") || "/";
export function routesFor(rewrites, target) {
	if (!Array.isArray(rewrites) || typeof target !== "string") return [];
	const key = pageKey(target);
	return rewrites.filter((r) => r && typeof r.to === "string" && pageKey(r.to) === key).map((r) => r.from);
}

// ###################
// For a server that reads arcmoon.json: which page file answers an address.
//   routeOf(manifest, "/read/git-tips.html") -> { file: "read.html", status: 200, params: { id: "git-tips" } }
// A built page comes first, then a rewrite, then the notFound page (status 404). null when nothing answers.
// Files that are not pages (CSS, images) are not here: serve those yourself first.
// ###################
export function routeOf(manifest, pathname) {
	if (!manifest || typeof pathname !== "string" || !pathname.startsWith("/")) return null;
	const pages = new Set(manifest.pages ?? []);
	const clean = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
	for (const file of [clean.slice(1), `${clean.slice(1)}.html`]) {
		if (pages.has(file)) return { file, status: 200, params: {} };
	}
	const rewrite = matchPage(manifest.rewrites ?? [], pathname);
	if (rewrite) return { file: rewrite.to.slice(1), status: 200, params: rewrite.params };
	if (manifest.notFound) return { file: manifest.notFound, status: 404, params: {} };
	return null;
}
