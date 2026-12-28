// ###################
// One page for many addresses: rewrites { from: "/read/:id", to: "/read.html" } and ArcMoon.params()
// ###################

import { describe, it, expect } from "vitest";
import { JSDOM } from "jsdom";
import ArcMoon from "../node/compiler.js";
import { matchPage, routesFor, routeOf } from "../core/routes.js";
import * as published from "../dist/routes.js";

describe("routesFor", () => {
	const rewrites = [{ from: "/read/:id", to: "/read.html" }, { from: "/u/:handle", to: "/u/_.html" }];
	it("the patterns of the rewrites that show a page, however the page is written", () => {
		expect(routesFor(rewrites, "/read.html")).toEqual(["/read/:id"]);
		expect(routesFor(rewrites, "/read")).toEqual(["/read/:id"]);
		expect(routesFor(rewrites, "/u/_.html")).toEqual(["/u/:handle"]);
	});
	it("nothing for another page, no rewrites or no target", () => {
		expect(routesFor(rewrites, "/about.html")).toEqual([]);
		expect(routesFor(undefined, "/read.html")).toEqual([]);
		expect(routesFor(rewrites, undefined)).toEqual([]);
	});
});

describe("matchPage", () => {
	const rewrites = [{ from: "/read/:id", to: "/read.html" }, { from: "/old.html", to: "/new.html" }, { from: "/a/:x/b.html", to: "/ab.html" }];
	it("takes .html off the name that was caught", () => {
		expect(matchPage(rewrites, "/read/git-tips.html").params).toEqual({ id: "git-tips" });
		expect(matchPage(rewrites, "/read/git-tips").params).toEqual({ id: "git-tips" });
	});
	it("leaves a rewrite that names .html itself", () => {
		expect(matchPage(rewrites, "/old.html")).toEqual({ to: "/new.html", params: {} });
		expect(matchPage(rewrites, "/a/1/b.html").params).toEqual({ x: "1" });
	});
	it("null when nothing matches", () => {
		expect(matchPage(rewrites, "/nope")).toBeNull();
	});
});

describe("routeOf", () => {
	const manifest = { pages: ["index.html", "about.html", "read.html", "404.html"], rewrites: [{ from: "/read/:id", to: "/read.html" }], notFound: "404.html" };
	it("a built page first, with or without .html, and the folder's index", () => {
		expect(routeOf(manifest, "/")).toEqual({ file: "index.html", status: 200, params: {} });
		expect(routeOf(manifest, "/about")).toEqual({ file: "about.html", status: 200, params: {} });
		expect(routeOf(manifest, "/about.html")).toEqual({ file: "about.html", status: 200, params: {} });
	});
	it("then a rewrite, with what it caught", () => {
		expect(routeOf(manifest, "/read/git-tips.html")).toEqual({ file: "read.html", status: 200, params: { id: "git-tips" } });
	});
	it("then the notFound page with 404, or null without one", () => {
		expect(routeOf(manifest, "/nope")).toEqual({ file: "404.html", status: 404, params: {} });
		expect(routeOf({ ...manifest, notFound: null }, "/nope")).toBeNull();
	});
	it("bad input gives null", () => {
		expect(routeOf(null, "/")).toBeNull();
		expect(routeOf(manifest, "read")).toBeNull();
	});
	it("is what `import ... from \"arcmoon/routes\"` gives", () => {
		expect(Object.keys(published).sort()).toEqual(["matchPage", "matchRewrite", "routeOf", "routesFor"]);
	});
});

describe("ArcMoon.params() in a page", () => {
	const SRC = `[p = arcm-ref: "out"][end]\nruntime \${ ArcMoon.ref(ArcMoon.defineRef("out")).textContent = JSON.stringify(ArcMoon.params()); }$`;
	const rewrites = [{ from: "/read/:id", to: "/read.html" }];
	// jsdom doesn't run module scripts; the bundle has no import/export left
	const text = (html, url) => {
		const window = new JSDOM(html.replace(`<script type="module">`, "<script>"), { runScripts: "dangerously", url }).window;
		return window.document.querySelector("p").textContent;
	};

	it("gives what the address caught", async () => {
		const html = await new ArcMoon({ src: SRC, cwd: process.cwd(), rewrites, target: "/read.html" }).compile();
		expect(html).toContain('<script type="application/json" data-arcm-routes>["/read/:id"]</script>');
		expect(text(html, "http://localhost/read/git-tips.html")).toBe('{"id":"git-tips"}');
		expect(text(html, "http://localhost/read/Math%20for%20kids")).toBe('{"id":"Math for kids"}');
	});
	it("gives {} when the address matches nothing", async () => {
		const html = await new ArcMoon({ src: SRC, cwd: process.cwd(), rewrites, target: "/read.html" }).compile();
		expect(text(html, "http://localhost/read.html")).toBe("{}");
	});
	it("a page that no rewrite shows has no routes in it, and params() is {}", async () => {
		const html = await new ArcMoon({ src: SRC, cwd: process.cwd(), rewrites, target: "/about.html" }).compile();
		expect(html).not.toContain(`<script type="application/json"`);
		expect(text(html, "http://localhost/read/git-tips.html")).toBe("{}");
	});
});
