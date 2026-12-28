// ###################
// dev.proxy: requests for a backend are forwarded, pages still work
// ###################

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import net from "node:net";
import { createDevServer } from "../cli/helpers/devserver.js";
import { parseProxy, matchProxy } from "../cli/helpers/proxy.js";

const freePort = () => new Promise((resolve, reject) => {
	const probe = net.createServer();
	probe.once("error", reject);
	probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close((err) => err ? reject(err) : resolve(port)); });
});

describe("parseProxy", () => {
	it("returns the longest path first and drops a trailing slash", () => {
		const routes = parseProxy({ "/api": "http://localhost:3000", "/api/v2/": "http://localhost:4000" });
		expect(routes.map((r) => r.prefix)).toEqual(["/api/v2", "/api"]);
		expect(routes[0].target.origin).toBe("http://localhost:4000");
	});
	it("nothing set means no routes", () => {
		expect(parseProxy(undefined)).toEqual([]);
		expect(parseProxy({})).toEqual([]);
	});
	it("names the wrong entry", () => {
		expect(() => parseProxy("http://x")).toThrow(/must be an object/);
		expect(() => parseProxy(["/api"])).toThrow(/must be an object/);
		expect(() => parseProxy({ api: "http://localhost:3000" })).toThrow(/"api".*start with "\/"/);
		expect(() => parseProxy({ "/": "http://localhost:3000" })).toThrow(/"\/".*name a folder/);
		expect(() => parseProxy({ "/api": "localhost:3000" })).toThrow(/"\/api".*must start with http:\/\/ or https:\/\//);
		expect(() => parseProxy({ "/api": "not an address" })).toThrow(/"\/api".*not an address/);
		expect(() => parseProxy({ "/api": "ftp://localhost" })).toThrow(/http:\/\/ or https:\/\//);
		expect(() => parseProxy({ "/api": "http://localhost:3000/v1" })).toThrow(/use only the address, like "http:\/\/localhost:3000"/);
	});
	it("matches a folder, not a name that only starts the same", () => {
		const routes = parseProxy({ "/api": "http://localhost:3000" });
		expect(matchProxy(routes, "/api")).not.toBeNull();
		expect(matchProxy(routes, "/api/me")).not.toBeNull();
		expect(matchProxy(routes, "/apiary")).toBeNull();
		expect(matchProxy(routes, "/other/api")).toBeNull();
	});
});

describe("dev server proxy", () => {
	let root, dev, base, backend, backendPort, seen;

	const startBackend = async (port = 0) => {
		backend = http.createServer((req, res) => {
			const chunks = [];
			req.on("data", (c) => chunks.push(c));
			req.on("end", () => {
				const body = Buffer.concat(chunks).toString();
				seen.push({ method: req.method, url: req.url, headers: req.headers, body });
				if (req.url.startsWith("/api/echo")) { res.writeHead(201, { "Content-Type": "application/json", "Set-Cookie": ["a=1; Path=/", "b=2; Path=/"], "X-Custom": "yes" }); res.end(JSON.stringify({ method: req.method, url: req.url, body })); }
				else if (req.url.startsWith("/api/missing")) { res.writeHead(404, { "Content-Type": "text/plain" }); res.end("no such thing"); }
				else if (req.url.startsWith("/api/stream")) { res.writeHead(200, { "Content-Type": "text/plain" }); res.write("one,"); setTimeout(() => res.end("two"), 30); }
				else if (req.url.startsWith("/api/hang")) { req.socket.once("close", () => seen.push({ closed: true })); }
				else { res.writeHead(200); res.end("backend"); }
			});
		});
		await new Promise((resolve) => backend.listen(port, "127.0.0.1", resolve));
		backendPort = backend.address().port;
	};

	const start = async (proxy) => {
		dev = createDevServer({ root, port: 0, host: "127.0.0.1", config: { dev: { proxy } } });
		base = `http://127.0.0.1:${(await dev.listen()).port}`;
	};

	beforeEach(async () => {
		seen = [];
		root = await mkdtemp(join(tmpdir(), "arcmoon-proxy-"));
		await writeFile(join(root, "index.arcm"), "[h1]Home[end]\n");
		await writeFile(join(root, "style.css"), "body{}");
		await startBackend();
	});
	afterEach(async () => {
		await dev?.close();
		await new Promise((resolve) => { backend.closeAllConnections?.(); backend.close(resolve); });
		await rm(root, { recursive: true, force: true });
	});

	it("forwards GET with the path and query, and sends back status, headers and cookies", async () => {
		await start({ "/api": `http://127.0.0.1:${backendPort}` });
		const r = await fetch(`${base}/api/echo/1?x=2&y=3`);
		expect(r.status).toBe(201);
		expect(r.headers.get("x-custom")).toBe("yes");
		expect(r.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
		expect(await r.json()).toMatchObject({ method: "GET", url: "/api/echo/1?x=2&y=3" });
	});

	it("forwards POST and PUT with their body, which the file server alone would refuse", async () => {
		await start({ "/api": `http://127.0.0.1:${backendPort}` });
		const post = await fetch(`${base}/api/echo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Dune" }) });
		expect((await post.json()).body).toBe('{"title":"Dune"}');
		const put = await fetch(`${base}/api/echo`, { method: "PUT", body: "x".repeat(200000) });
		expect((await put.json()).body.length).toBe(200000);
		expect((await fetch(`${base}/index.html`, { method: "POST" })).status).toBe(405);
	});

	it("passes error statuses through, and sends the request headers on", async () => {
		await start({ "/api": `http://127.0.0.1:${backendPort}` });
		const r = await fetch(`${base}/api/missing`, { headers: { Authorization: "Bearer t", Cookie: "s=1" } });
		expect(r.status).toBe(404);
		expect(await r.text()).toBe("no such thing");
		const got = seen.at(-1).headers;
		expect(got.authorization).toBe("Bearer t");
		expect(got.cookie).toBe("s=1");
		expect(got.host).toBe(`127.0.0.1:${backendPort}`);
		expect(got["x-forwarded-host"]).toBe(new URL(base).host);
		expect(got["x-forwarded-for"]).toMatch(/127\.0\.0\.1/);
	});

	it("streams a response while it is still being written", async () => {
		await start({ "/api": `http://127.0.0.1:${backendPort}` });
		const r = await fetch(`${base}/api/stream`);
		expect(await r.text()).toBe("one,two");
	});

	it("HEAD works", async () => {
		await start({ "/api": `http://127.0.0.1:${backendPort}` });
		const r = await fetch(`${base}/api/echo`, { method: "HEAD" });
		expect(r.status).toBe(201);
		expect(seen.at(-1).method).toBe("HEAD");
	});

	it("only the configured folders go to the backend; pages and files are still served", async () => {
		await start({ "/api": `http://127.0.0.1:${backendPort}` });
		expect(await (await fetch(`${base}/`)).text()).toContain("<h1>Home</h1>");
		expect(await (await fetch(`${base}/style.css`)).text()).toBe("body{}");
		expect((await fetch(`${base}/apiary`)).status).toBe(404);
		expect(seen.length).toBe(0);
	});

	it("a path that leaves the folder is not sent, and what is sent is the cleaned path", async () => {
		await start({ "/api": `http://127.0.0.1:${backendPort}` });
		const raw = (path) => new Promise((resolve, reject) => { const u = new URL(base); http.get({ hostname: u.hostname, port: u.port, path }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); }).on("error", reject); });
		expect(await raw("/api/../style.css")).toBe(403);
		expect(await raw("/api/%2e%2e/index.arcm")).not.toBe(200);
		expect(seen.length).toBe(0);
		await raw("/api/a/./b");
		expect(seen.at(-1).url).toBe("/api/a/b");
	});

	it("the reload stream of the dev server is not taken by a proxy for /", async () => {
		await start({ "/api": `http://127.0.0.1:${backendPort}` });
		const r = await fetch(`${base}/__arcmoon/reload`);
		expect(r.headers.get("content-type")).toBe("text/event-stream");
		await r.body.cancel();
	});

	it("longest path wins between two backends", async () => {
		const other = http.createServer((req, res) => res.end("second"));
		await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
		await start({ "/api": `http://127.0.0.1:${backendPort}`, "/api/v2": `http://127.0.0.1:${other.address().port}` });
		expect(await (await fetch(`${base}/api/v2/x`)).text()).toBe("second");
		expect(await (await fetch(`${base}/api/x`)).text()).toBe("backend");
		await new Promise((resolve) => other.close(resolve));
	});

	it("502 with a plain message when the backend is not running, logged once until it is back", async () => {
		const down = await freePort();
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await start({ "/api": `http://127.0.0.1:${down}` });
			for (let i = 0; i < 3; i++) {
				const r = await fetch(`${base}/api/me`);
				expect(r.status).toBe(502);
				const text = await r.text();
				expect(text).toContain(`can't reach http://127.0.0.1:${down}`);
				expect(text).toContain("ECONNREFUSED");
				expect(text).toContain('"/api"');
			}
			const said = () => log.mock.calls.filter((c) => String(c[0]).includes("can't reach")).length;
			expect(said()).toBe(1);
			// the backend starts on that port: it works, and a later failure is said again
			await new Promise((resolve) => { backend.closeAllConnections?.(); backend.close(resolve); });
			await startBackend(down);
			expect((await fetch(`${base}/api/echo`)).status).toBe(201);
			await new Promise((resolve) => { backend.closeAllConnections?.(); backend.close(resolve); });
			expect((await fetch(`${base}/api/me`)).status).toBe(502);
			expect(said()).toBe(2);
			backend = http.createServer(); // for afterEach
			await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
		} finally { log.mockRestore(); }
	});

	it("when the tab goes away, the request to the backend is stopped", async () => {
		await start({ "/api": `http://127.0.0.1:${backendPort}` });
		const controller = new AbortController();
		const pending = fetch(`${base}/api/hang`, { signal: controller.signal }).catch(() => "aborted");
		await vi.waitFor(() => expect(seen.some((s) => s.url === "/api/hang")).toBe(true));
		controller.abort();
		expect(await pending).toBe("aborted");
		await vi.waitFor(() => expect(seen.some((s) => s.closed)).toBe(true));
	});

	it("wrong settings stop the start with the entry named", () => {
		expect(() => createDevServer({ root, port: 0, config: { dev: { proxy: { "/api": "nope" } } } })).toThrow(/dev\.proxy "\/api"/);
	});

	it("no proxy set: everything works as before", async () => {
		await start(undefined);
		expect((await fetch(`${base}/api/echo`)).status).toBe(404);
		expect(dev.proxyRoutes()).toEqual([]);
	});
});
