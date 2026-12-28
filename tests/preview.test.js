// ###################
// arcmoon preview: a built folder served like a host does
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createPreviewServer } from "../cli/helpers/previewserver.js";
import { parsePreviewArgs } from "../cli/commands/preview.js";

const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const strip = (text) => text.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");
const freePort = () => new Promise((resolve, reject) => {
	const probe = net.createServer();
	probe.once("error", reject);
	probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close((err) => err ? reject(err) : resolve(port)); });
});
const raw = (base, path, method = "GET") => new Promise((resolve, reject) => {
	const u = new URL(base);
	http.request({ hostname: u.hostname, port: u.port, path, method }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); }).on("error", reject).end();
});

describe("parsePreviewArgs", () => {
	it("folder, port and host in any order", () => {
		expect(parsePreviewArgs(["out", "--port", "5000", "host=true"], "/p")).toEqual({ dir: resolve("/p", "out"), host: true, port: 5000 });
		expect(parsePreviewArgs([], "/p")).toEqual({ dir: null, host: undefined, port: 4000 });
	});
	it("refuses what it doesn't know", () => {
		expect(() => parsePreviewArgs(["--wat"])).toThrow("unknown preview option: --wat");
		expect(() => parsePreviewArgs(["a", "b"])).toThrow("pass only one folder to arcmoon preview");
		expect(() => parsePreviewArgs(["--port", "x"])).toThrow(/port must be an integer/);
		expect(() => parsePreviewArgs(["color=red"])).toThrow("unknown preview option: color");
	});
});

describe("preview server", () => {
	let root, server, base, backend;
	const manifest = (extra = {}) => writeFile(join(root, "arcmoon.json"), JSON.stringify({ pages: [], notFound: "404.html", noindex: [], rewrites: [{ from: "/u/:handle", to: "/profile.html" }], ...extra }));
	const start = async (config = {}) => {
		server = createPreviewServer({ root, config, port: 0, host: "127.0.0.1" });
		base = `http://127.0.0.1:${(await server.listen()).port}`;
	};

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "arcmoon-preview-"));
		await mkdir(join(root, "docs"), { recursive: true });
		await mkdir(join(root, "assets"), { recursive: true });
		await mkdir(join(root, ".secret"), { recursive: true });
		await writeFile(join(root, "index.html"), "<h1>Home</h1>");
		await writeFile(join(root, "about.html"), "<h1>About</h1>");
		await writeFile(join(root, "profile.html"), "<h1>Profile</h1>");
		await writeFile(join(root, "404.html"), "<h1>Lost</h1>");
		await writeFile(join(root, "docs", "index.html"), "<h1>Docs</h1>");
		await writeFile(join(root, "assets", "site.css"), "body{}");
		await writeFile(join(root, "audio.bin"), Buffer.from("0123456789"));
		await writeFile(join(root, ".env"), "KEY=1");
		await writeFile(join(root, ".secret", "x.html"), "no");
	});
	afterEach(async () => {
		await server?.close();
		await new Promise((resolve) => backend ? (backend.closeAllConnections?.(), backend.close(resolve)) : resolve());
		backend = null;
		await rm(root, { recursive: true, force: true });
	});

	it("serves files the way a static host does", async () => {
		await start();
		const get = async (p) => (await fetch(`${base}${p}`)).text();
		expect(await get("/")).toBe("<h1>Home</h1>");
		expect(await get("/index.html")).toBe("<h1>Home</h1>");
		expect(await get("/about")).toBe("<h1>About</h1>");
		expect(await get("/about.html")).toBe("<h1>About</h1>");
		expect(await get("/docs/")).toBe("<h1>Docs</h1>");
		expect(await get("/docs")).toBe("<h1>Docs</h1>");
		const css = await fetch(`${base}/assets/site.css?v=1`);
		expect(css.headers.get("content-type")).toBe("text/css; charset=utf-8");
		expect(await css.text()).toBe("body{}");
	});

	it("never sends dotfiles, node_modules or anything outside the folder", async () => {
		await start();
		await mkdir(join(root, "node_modules", "x"), { recursive: true });
		await writeFile(join(root, "node_modules", "x", "i.html"), "no");
		for (const p of ["/.env", "/.secret/x.html", "/node_modules/x/i.html"]) expect((await fetch(`${base}${p}`)).status).toBe(404);
		for (const p of ["/../x", "/%2e%2e/x", "/%252e%252e/etc/passwd", "/a/..%2f..%2fb"]) expect(await raw(base, p)).toBe(403);
	});

	it("only GET and HEAD", async () => {
		await start();
		expect((await fetch(`${base}/`, { method: "POST" })).status).toBe(405);
		const head = await fetch(`${base}/about`, { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(await head.text()).toBe("");
	});

	it("takes a range, so audio can jump", async () => {
		await start();
		const r = await fetch(`${base}/audio.bin`, { headers: { Range: "bytes=2-5" } });
		expect(r.status).toBe(206);
		expect(await r.text()).toBe("2345");
	});

	describe("with arcmoon.json", () => {
		it("a rewrite shows its page with 200, and a real page comes first", async () => {
			await manifest();
			await start();
			const r = await fetch(`${base}/u/sahra`);
			expect(r.status).toBe(200);
			expect(await r.text()).toBe("<h1>Profile</h1>");
			await manifest({ rewrites: [{ from: "/:any", to: "/profile.html" }] });
			expect(await (await fetch(`${base}/about`)).text()).toBe("<h1>About</h1>");
			expect(await (await fetch(`${base}/anything`)).text()).toBe("<h1>Profile</h1>");
		});
		it("an unknown path shows the 404 page with 404", async () => {
			await manifest();
			await start();
			const r = await fetch(`${base}/nothing/here`);
			expect(r.status).toBe(404);
			expect(await r.text()).toBe("<h1>Lost</h1>");
		});
		it("a missing file with an extension is a plain 404", async () => {
			await manifest();
			await start();
			const r = await fetch(`${base}/missing.png`);
			expect(r.status).toBe(404);
			expect(await r.text()).toBe("Not found");
		});
		it("is read again for each request, so a new build is seen", async () => {
			await start();
			expect(await (await fetch(`${base}/nothing`)).text()).toBe("Not found");
			await manifest();
			expect(await (await fetch(`${base}/nothing`)).text()).toBe("<h1>Lost</h1>");
			await manifest({ notFound: null, rewrites: [] });
			expect(await (await fetch(`${base}/nothing`)).text()).toBe("Not found");
		});
		it("a rewrite or 404 page that is not in the folder falls back to the plain 404", async () => {
			await manifest({ notFound: "gone.html", rewrites: [{ from: "/u/:h", to: "/gone2.html" }] });
			await start();
			expect((await fetch(`${base}/u/sahra`)).status).toBe(404);
			expect(await (await fetch(`${base}/x`)).text()).toBe("Not found");
		});
		it("a broken arcmoon.json is the same as none", async () => {
			await writeFile(join(root, "arcmoon.json"), "{ nope");
			await start();
			expect((await fetch(`${base}/nothing`)).status).toBe(404);
			expect(await (await fetch(`${base}/about`)).text()).toBe("<h1>About</h1>");
		});
	});

	it("sends dev.proxy paths to the backend, with any method, and still serves the rest", async () => {
		backend = http.createServer((req, res) => { let b = ""; req.on("data", (c) => b += c); req.on("end", () => { res.writeHead(201, { "Content-Type": "application/json" }); res.end(JSON.stringify({ m: req.method, u: req.url, b })); }); });
		await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
		await start({ dev: { proxy: { "/api": `http://127.0.0.1:${backend.address().port}` } } });
		const r = await fetch(`${base}/api/books?x=1`, { method: "POST", body: "hi" });
		expect(r.status).toBe(201);
		expect(await r.json()).toEqual({ m: "POST", u: "/api/books?x=1", b: "hi" });
		expect(await (await fetch(`${base}/about`)).text()).toBe("<h1>About</h1>");
		expect(server.proxyRoutes()).toHaveLength(1);
	});

	it("wrong proxy settings stop the start", () => {
		expect(() => createPreviewServer({ root, config: { dev: { proxy: { api: "http://x" } } } })).toThrow(/dev\.proxy "api"/);
	});
});

describe("arcmoon preview (the command)", () => {
	let dir, child;
	afterEach(async () => {
		if (child) {
			// wait until it has exited: on Windows a running process keeps its folder locked (EBUSY)
			const closed = child.exitCode === null && child.signalCode === null ? new Promise((resolve) => child.once("close", resolve)) : null;
			child.kill("SIGTERM");
			await closed;
			child = null;
		}
		await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
	});
	const run = (args) => new Promise((resolve) => {
		const c = spawn(process.execPath, [CLI, ...args], { cwd: dir });
		let out = ""; c.stdout.on("data", (d) => out += d); c.stderr.on("data", (d) => out += d);
		c.on("close", (code) => resolve({ code, out: strip(out) }));
	});
	const startPreview = async (args) => {
		const port = await freePort();
		child = spawn(process.execPath, [CLI, "preview", ...args, "--port", String(port)], { cwd: dir });
		let out = "";
		child.stdout.on("data", (d) => out += d); child.stderr.on("data", (d) => out += d);
		const url = `http://127.0.0.1:${port}`;
		// the last line it prints is the one about arcmoon.json, so wait for that, not for the address
		for (let i = 0; i < 200; i++) { if (strip(out).includes("arcmoon.json")) break; await new Promise((r) => setTimeout(r, 50)); }
		return { url, out: () => strip(out) };
	};

	it("builds, then previews with the 404 page and the rewrite from arcmoon.json", async () => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-preview-cli-"));
		await mkdir(join(dir, "pages"));
		await writeFile(join(dir, "pages", "index.arcm"), "[h1]Home[end]\n");
		await writeFile(join(dir, "pages", "404.arcm"), "[h1]Lost page[end]\n");
		await writeFile(join(dir, "pages", "profile.arcm"), "[h1]A profile[end]\n");
		await writeFile(join(dir, "arcmoon.config.js"), 'export default { rewrites: [{ from: "/u/:handle", to: "/profile.html" }], notFound: "404.html" };\n');
		expect((await run(["build", "pages"])).code).toBe(0);
		const p = await startPreview([]);
		expect(p.out()).toContain("Serving: dist");
		expect(p.out()).toContain("arcmoon.json: 1 rewrite, 404 page 404.html");
		expect(await (await fetch(`${p.url}/u/sahra`)).text()).toContain("A profile");
		const lost = await fetch(`${p.url}/nope`);
		expect(lost.status).toBe(404);
		expect(await lost.text()).toContain("Lost page");
		// no reload script: it serves the build, it does not watch
		expect(await (await fetch(`${p.url}/`)).text()).not.toContain("__arcmoon/reload");
		child.kill("SIGTERM");
		await new Promise((resolve) => child.once("close", resolve));
		// Windows has no SIGTERM to catch: it ends the process outright, with no exit code
		if (process.platform === "win32") expect(child.exitCode === 0 || child.signalCode !== null).toBe(true);
		else expect(child.exitCode).toBe(0);
	});

	it("says so when the folder is not there", async () => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-preview-cli-"));
		const r = await run(["preview"]);
		expect(r.code).not.toBe(0);
		expect(r.out).toContain("is not a folder. Build first: arcmoon build <pages> -o dist");
	});

	it("tells when there is no arcmoon.json", async () => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-preview-cli-"));
		await mkdir(join(dir, "out"));
		await writeFile(join(dir, "out", "index.html"), "<p>x</p>");
		const p = await startPreview(["out"]);
		expect(p.out()).toContain("no arcmoon.json here: rewrites and the 404 page are not applied");
		expect(await (await fetch(`${p.url}/`)).text()).toBe("<p>x</p>");
	});
});
