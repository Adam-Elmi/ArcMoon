import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { safePath, decodePath, contentType, sendFile, inside, parseRange } from "../cli/helpers/static.js";

describe("static file helpers", () => {
	const root = path.resolve("/site");

	it("decodes up to three times and gives null for a broken escape", () => {
		expect(decodePath("/a%20b")).toBe("/a b");
		expect(decodePath("/%252e%252e")).toBe("/..");
		expect(decodePath("/%E0%A4%A")).toBeNull();
	});

	it("keeps paths inside the root", () => {
		expect(safePath(root, "/css/site.css")).toBe(path.join(root, "css", "site.css"));
		expect(safePath(root, "/../etc/passwd")).toBeNull();
		expect(safePath(root, "/%2e%2e/etc/passwd")).toBeNull();
		expect(safePath(root, "/%252e%252e/etc/passwd")).toBeNull();
		expect(safePath(root, "/a/..%2f..%2fb")).toBeNull();
	});

	it("refuses dotfiles and node_modules but allows .arcm files", () => {
		expect(safePath(root, "/.env")).toBeNull();
		expect(safePath(root, "/a/.git/config")).toBeNull();
		expect(safePath(root, "/node_modules/x/index.js")).toBeNull();
		expect(safePath(root, "/page.arcm")).toBe(path.join(root, "page.arcm"));
	});

	it("inside() does not match a folder that only starts with the same name", () => {
		// built with path.join, so the separators are the ones of the system (Windows has backslashes)
		const site = path.join("/a", "site");
		expect(inside(site, path.join(site, "x"))).toBe(true);
		expect(inside(site, path.join("/a", "site-other", "x"))).toBe(false);
	});

	it("content types: text gets a charset, case of the extension doesn't matter, unknown is binary", () => {
		expect(contentType("a.css")).toBe("text/css; charset=utf-8");
		expect(contentType("a.js")).toBe("text/javascript; charset=utf-8");
		expect(contentType("a.PNG")).toBe("image/png");
		expect(contentType("a.woff2")).toBe("font/woff2");
		expect(contentType("a.xyz")).toBe("application/octet-stream");
	});

	describe("sendFile", () => {
		let dir, server, port;
		beforeAll(async () => {
			dir = await fs.mkdtemp(path.join(os.tmpdir(), "arcm-static-"));
			await fs.writeFile(path.join(dir, "a.txt"), "hello");
			await fs.mkdir(path.join(dir, "folder"));
			server = http.createServer((req, res) => sendFile(req, res, path.join(dir, req.url.slice(1)), req.headers["x-cache"] ? { headers: { "Cache-Control": req.headers["x-cache"] } } : {}));
			await new Promise((r) => server.listen(0, "127.0.0.1", r));
			port = server.address().port;
		});
		afterAll(async () => { server.close(); await fs.rm(dir, { recursive: true, force: true }); });
		const get = (p, opts = {}) => fetch(`http://127.0.0.1:${port}/${p}`, opts);

		it("sends the file with its type and no-store", async () => {
			const r = await get("a.txt");
			expect(r.status).toBe(200);
			expect(r.headers.get("content-type")).toBe("text/plain; charset=utf-8");
			expect(r.headers.get("cache-control")).toBe("no-store");
			expect(await r.text()).toBe("hello");
		});
		it("HEAD sends the headers and no body", async () => {
			const r = await get("a.txt", { method: "HEAD" });
			expect(r.status).toBe(200);
			expect(await r.text()).toBe("");
		});
		it("404 for a missing file and for a folder", async () => {
			expect((await get("nope.txt")).status).toBe(404);
			expect((await get("folder")).status).toBe(404);
		});
		it("says it takes ranges, and gives the length", async () => {
			const r = await get("a.txt");
			expect(r.headers.get("accept-ranges")).toBe("bytes");
			expect(r.headers.get("content-length")).toBe("5");
		});
		const ranged = (value) => get("a.txt", { headers: { Range: value } });
		it("a range: the part, 206 and Content-Range", async () => {
			const r = await ranged("bytes=1-3");
			expect(r.status).toBe(206);
			expect(r.headers.get("content-range")).toBe("bytes 1-3/5");
			expect(r.headers.get("content-length")).toBe("3");
			expect(await r.text()).toBe("ell");
			expect(await (await ranged("bytes=2-")).text()).toBe("llo");
			expect(await (await ranged("bytes=-2")).text()).toBe("lo");
		});
		it("an end past the file is cut to the file", async () => {
			const r = await ranged("bytes=0-99");
			expect(r.status).toBe(206);
			expect(r.headers.get("content-range")).toBe("bytes 0-4/5");
			expect(await r.text()).toBe("hello");
		});
		it("a range outside the file is 416, and one we don't understand gets the whole file", async () => {
			const r = await ranged("bytes=9-");
			expect(r.status).toBe(416);
			expect(r.headers.get("content-range")).toBe("bytes */5");
			for (const odd of ["items=0-1", "bytes=a-b", "bytes=0-1,3-4", "bytes=-"]) {
				const w = await ranged(odd);
				expect(w.status).toBe(200);
				expect(await w.text()).toBe("hello");
			}
		});
		it("HEAD with a range: the headers of the part, no body", async () => {
			const r = await get("a.txt", { method: "HEAD", headers: { Range: "bytes=1-2" } });
			expect(r.status).toBe(206);
			expect(r.headers.get("content-length")).toBe("2");
			expect(await r.text()).toBe("");
		});
		it("an empty file is fine", async () => {
			await fs.writeFile(path.join(dir, "empty.txt"), "");
			const r = await get("empty.txt");
			expect(r.status).toBe(200);
			expect(r.headers.get("content-length")).toBe("0");
			expect(await r.text()).toBe("");
		});
		it("a big file arrives whole", async () => {
			await fs.writeFile(path.join(dir, "big.bin"), Buffer.alloc(3_000_000, 7));
			const r = await get("big.bin");
			expect((await r.arrayBuffer()).byteLength).toBe(3_000_000);
		});
		it("the caller can change a header", async () => {
			const r = await get("a.txt", { headers: { "x-cache": "max-age=60" } });
			expect(r.headers.get("cache-control")).toBe("max-age=60");
		});
	});
});

describe("parseRange", () => {
	it("understands the three forms", () => {
		expect(parseRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
		expect(parseRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
		expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
		expect(parseRange("bytes=-500", 100)).toEqual({ start: 0, end: 99 });
	});
	it("outside the file is unsatisfiable, a reversed range too", () => {
		expect(parseRange("bytes=100-", 100)).toBe("unsatisfiable");
		expect(parseRange("bytes=5-2", 100)).toBe("unsatisfiable");
		expect(parseRange("bytes=0-", 0)).toBe("unsatisfiable");
	});
	it("anything else is no range", () => {
		expect(parseRange(undefined, 10)).toBeNull();
		expect(parseRange("bytes=0-1,4-5", 10)).toBeNull();
		expect(parseRange("pages=0-1", 10)).toBeNull();
	});
});

