// ###################
// The build-time fetch cache: no network, a fake fetch and a temp folder
// ###################

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, readdir, readFile, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCachedFetch } from "../node/fetch-cache.js";

let dir;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-fetchcache-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

// a fake internet: url -> response (or a function); records what was asked
const internet = (routes = {}) => {
	const calls = [];
	const fake = vi.fn(async (input, init) => {
		const url = String(input instanceof URL ? input.href : input?.url ?? input);
		calls.push({ url, init });
		const route = routes[url];
		if (route === undefined) return new Response("not found", { status: 404 });
		if (route instanceof Error) throw route;
		const r = typeof route === "function" ? await route() : route;
		return r instanceof Response ? r.clone() : new Response(typeof r === "object" && "body" in r ? r.body : r, { status: r.status ?? 200, headers: r.headers });
	});
	fake.calls = calls;
	return fake;
};
const make = (fake, options = {}) => {
	const warnings = [];
	const c = createCachedFetch({ dir, fetch: fake, warn: (m) => warnings.push(m), ...options });
	return { ...c, warnings };
};
const entries = async () => (await readdir(join(dir, "fetch")).catch(() => [])).filter((f) => f.endsWith(".json"));
const BOOKS = "https://api.example.com/books";

describe("default mode: network first, and what it saves", () => {
	it("returns the real response and saves it; the next build can use it offline", async () => {
		const net = internet({ [BOOKS]: { body: JSON.stringify([{ id: 1 }]), headers: { "content-type": "application/json" } } });
		const online = make(net);
		const res = await online.fetch(BOOKS);
		expect(await res.json()).toEqual([{ id: 1 }]);
		expect(online.stats).toEqual({ network: 1, cache: 0 });
		expect(await entries()).toHaveLength(1);

		const offline = make(internet(), { mode: "offline" });
		const again = await offline.fetch(BOOKS);
		expect(again.status).toBe(200);
		expect(again.url).toBe(BOOKS);
		expect(again.headers.get("content-type")).toBe("application/json");
		expect(await again.json()).toEqual([{ id: 1 }]);
		expect(offline.stats).toEqual({ network: 0, cache: 1 });
	});

	it("the folder ignores itself, and an existing .gitignore there is left alone", async () => {
		await make(internet({ [BOOKS]: "x" })).fetch(BOOKS);
		expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe("*\n");
		await writeFile(join(dir, ".gitignore"), "mine\n");
		await make(internet({ [BOOKS]: "y" })).fetch(BOOKS);
		expect(await readFile(join(dir, ".gitignore"), "utf8")).toBe("mine\n");
	});

	it("saves only 2xx: errors and redirects' failures are not kept", async () => {
		const net = internet({ "https://a.test/404": { body: "no", status: 404 }, "https://a.test/500": { body: "no", status: 500 }, "https://a.test/301": { body: "", status: 301 } });
		const c = make(net);
		for (const u of ["404", "500", "301"]) await c.fetch(`https://a.test/${u}`);
		expect(await entries()).toHaveLength(0);
		expect((await c.fetch("https://a.test/404")).status).toBe(404); // the response is passed on as it is
	});

	it("does not save a body over 10 MB, and still returns it whole", async () => {
		const big = new Uint8Array(10 * 1024 * 1024 + 1).fill(97);
		const c = make(internet({ "https://a.test/big": { body: big } }));
		const res = await c.fetch("https://a.test/big");
		expect((await res.arrayBuffer()).byteLength).toBe(big.length);
		expect(await entries()).toHaveLength(0);
	});

	it("stores text as text and other bytes as base64, and replays both exactly", async () => {
		const bin = new Uint8Array([0, 255, 128, 1, 2, 250]);
		const net = internet({ "https://a.test/t": "héllo ✓", "https://a.test/b": { body: bin, headers: { "content-type": "image/png" } } });
		await make(net).fetch("https://a.test/t");
		await make(net).fetch("https://a.test/b");
		const stored = await Promise.all((await entries()).map(async (f) => JSON.parse(await readFile(join(dir, "fetch", f), "utf8"))));
		expect(stored.find((e) => e.url.endsWith("/t")).encoding).toBe("utf8");
		expect(stored.find((e) => e.url.endsWith("/b")).encoding).toBe("base64");
		const off = make(internet(), { mode: "offline" });
		expect(await (await off.fetch("https://a.test/t")).text()).toBe("héllo ✓");
		expect(new Uint8Array(await (await off.fetch("https://a.test/b")).arrayBuffer())).toEqual(bin);
	});

	it("keeps only safe response headers, never set-cookie", async () => {
		const net = internet({ [BOOKS]: { body: "x", headers: { "content-type": "text/plain", "set-cookie": "sid=secret", etag: '"1"', "x-private": "p" } } });
		await make(net).fetch(BOOKS);
		const file = join(dir, "fetch", (await entries())[0]);
		const raw = await readFile(file, "utf8");
		expect(raw).not.toContain("secret");
		expect(raw).not.toContain("x-private");
		expect(JSON.parse(raw).headers).toEqual([["content-type", "text/plain"], ["etag", '"1"']]);
	});

	it("an empty 204 replays as 204", async () => {
		await make(internet({ [BOOKS]: { body: null, status: 204 } })).fetch(BOOKS);
		const res = await make(internet(), { mode: "offline" }).fetch(BOOKS);
		expect(res.status).toBe(204);
		expect(await res.text()).toBe("");
	});
});

describe("what is saved: the key", () => {
	it("is by URL, ignoring the #fragment; another query is another entry", async () => {
		const net = internet({ [BOOKS]: "a", [`${BOOKS}?page=2`]: "b" });
		const c = make(net);
		await c.fetch(BOOKS);
		await c.fetch(`${BOOKS}#top`);
		await c.fetch(`${BOOKS}?page=2`);
		expect(await entries()).toHaveLength(2);
		const off = make(internet(), { mode: "offline" });
		expect(await (await off.fetch(`${BOOKS}#other`)).text()).toBe("a");
		expect(await (await off.fetch(`${BOOKS}?page=2`)).text()).toBe("b");
	});

	it("includes Accept and Accept-Language", async () => {
		const net = internet({ [BOOKS]: (() => ({ body: "x" })) });
		const c = make(net);
		await c.fetch(BOOKS, { headers: { Accept: "application/json" } });
		await c.fetch(BOOKS, { headers: { accept: "text/html" } });
		await c.fetch(BOOKS, { headers: { Accept: "application/json", "Accept-Language": "so" } });
		await c.fetch(BOOKS);
		expect(await entries()).toHaveLength(4);
		const off = make(internet(), { mode: "offline" });
		await expect(off.fetch(BOOKS, { headers: { accept: "image/png" } })).rejects.toThrow(/not in the cache/);
	});

	it("takes a URL object and a Request", async () => {
		const net = internet({ [BOOKS]: "x" });
		const c = make(net);
		await c.fetch(new URL(BOOKS));
		await c.fetch(new Request(BOOKS));
		expect(await entries()).toHaveLength(1);
		expect(net).toHaveBeenCalledTimes(2);
	});
});

describe("secrets: what is never saved", () => {
	it.each([["Authorization", "Bearer abc"], ["Cookie", "sid=1"], ["X-Api-Key", "k"], ["X-Custom", "1"], ["Proxy-Authorization", "x"]])("a %s header means no caching, and the request still goes out", async (name, value) => {
		const net = internet({ [BOOKS]: "private" });
		const c = make(net);
		const res = await c.fetch(BOOKS, { headers: { [name]: value } });
		expect(await res.text()).toBe("private");
		expect(net.calls[0].init.headers[name]).toBe(value); // sent as it was
		expect(await entries()).toHaveLength(0);
		await expect(readFile(join(dir, "fetch", "x"), "utf8")).rejects.toThrow();
	});

	it("also for a Request that carries the header", async () => {
		const c = make(internet({ [BOOKS]: "p" }));
		await c.fetch(new Request(BOOKS, { headers: { authorization: "Bearer abc" } }));
		expect(await entries()).toHaveLength(0);
	});

	it("only GET without a body: POST, PUT and a GET with a body are not cached", async () => {
		const net = internet({ [BOOKS]: "x" });
		const c = make(net);
		await c.fetch(BOOKS, { method: "POST", body: "a" });
		await c.fetch(BOOKS, { method: "post" });
		await c.fetch(BOOKS, { method: "PUT" });
		expect(await entries()).toHaveLength(0);
		expect(net).toHaveBeenCalledTimes(3);
	});

	it("only http and https", async () => {
		const net = internet({ "data:text/plain,hi": "hi" });
		const c = make(net);
		await c.fetch("data:text/plain,hi");
		expect(await entries()).toHaveLength(0);
	});

	it("a header you allow is cached, its value is in the key as a hash, and never written to disk", async () => {
		const net = internet({ [BOOKS]: "x" });
		const c = make(net, { headers: ["X-Api-Key"] });
		await c.fetch(BOOKS, { headers: { "x-api-key": "key-one-SECRET" } });
		await c.fetch(BOOKS, { headers: { "x-api-key": "key-two-SECRET" } });
		expect(await entries()).toHaveLength(2);
		for (const f of await entries()) expect(await readFile(join(dir, "fetch", f), "utf8")).not.toMatch(/SECRET|x-api-key/i);
		const off = make(internet(), { mode: "offline", headers: ["x-api-key"] });
		expect(await (await off.fetch(BOOKS, { headers: { "x-api-key": "key-one-SECRET" } })).text()).toBe("x");
		await expect(off.fetch(BOOKS, { headers: { "x-api-key": "key-three" } })).rejects.toThrow(/not in the cache/);
		await expect(off.fetch(BOOKS, { headers: { authorization: "x" } })).rejects.toThrow(/can't be cached/);
	});

	it("bad options are rejected", () => {
		expect(() => createCachedFetch({ dir, mode: "fast" })).toThrow(/unknown fetch cache mode "fast"/);
		expect(() => createCachedFetch({ mode: "default" })).toThrow(/needs a folder/);
		expect(() => createCachedFetch({ dir, headers: "x-api-key" })).toThrow(/list of header names/);
		expect(() => createCachedFetch({ dir, headers: [""] })).toThrow(/list of header names/);
	});
});

describe("--offline", () => {
	it("a miss stops with the message from the docs, and nothing touches the network", async () => {
		const net = internet({ [BOOKS]: "x" });
		const c = make(net, { mode: "offline" });
		const err = await c.fetch(BOOKS).catch((e) => e);
		expect(err).toBeInstanceOf(TypeError);
		expect(err.message).toBe("fetch https://api.example.com/books is not in the cache (--offline)");
		expect(net).not.toHaveBeenCalled();
	});

	it("a request that can't be cached says why", async () => {
		const c = make(internet(), { mode: "offline" });
		await expect(c.fetch(BOOKS, { method: "POST" })).rejects.toThrow(/can't be cached \(POST isn't GET\), so it can't be used with --offline/);
		await expect(c.fetch(BOOKS, { headers: { authorization: "x" } })).rejects.toThrow(/"authorization" header isn't allowed/);
		await expect(c.fetch("ftp://x.test/a")).rejects.toThrow(/ftp: isn't http or https/);
		await expect(c.fetch("/relative")).rejects.toThrow(/isn't a full URL/);
	});

	it("a damaged entry, another URL's file, and a wrong version are all misses", async () => {
		await make(internet({ [BOOKS]: "x" })).fetch(BOOKS);
		const [name] = await entries();
		const file = join(dir, "fetch", name);
		const good = JSON.parse(await readFile(file, "utf8"));
		const off = make(internet(), { mode: "offline" });
		for (const bad of [
			"{ not json", "", "null", "[]",
			JSON.stringify({ ...good, url: "https://evil.test/other" }),
			JSON.stringify({ ...good, v: 2 }),
			JSON.stringify({ ...good, status: 500 }),
			JSON.stringify({ ...good, encoding: "hex" }),
			JSON.stringify({ ...good, body: 5 }),
			JSON.stringify({ ...good, headers: [["a"]] }),
			JSON.stringify({ ...good, method: "POST" })
		]) {
			await writeFile(file, bad);
			await expect(off.fetch(BOOKS)).rejects.toThrow(/not in the cache/);
		}
		await writeFile(file, JSON.stringify(good));
		expect(await (await off.fetch(BOOKS)).text()).toBe("x");
	});
});

describe("--refresh", () => {
	it("goes to the network and replaces the entry", async () => {
		await make(internet({ [BOOKS]: "old" })).fetch(BOOKS);
		const net = internet({ [BOOKS]: "new" });
		const c = make(net, { mode: "refresh" });
		expect(await (await c.fetch(BOOKS)).text()).toBe("new");
		expect(await (await make(internet(), { mode: "offline" }).fetch(BOOKS)).text()).toBe("new");
	});

	it("a failure is a failure: no saved copy is used", async () => {
		await make(internet({ [BOOKS]: "old" })).fetch(BOOKS);
		const c = make(internet({ [BOOKS]: new TypeError("fetch failed") }), { mode: "refresh" });
		await expect(c.fetch(BOOKS)).rejects.toThrow("fetch failed");
		const c5 = make(internet({ [BOOKS]: { body: "down", status: 503 } }), { mode: "refresh" });
		expect((await c5.fetch(BOOKS)).status).toBe(503);
		expect(await (await make(internet(), { mode: "offline" }).fetch(BOOKS)).text()).toBe("old"); // and it didn't replace the entry
	});
});

describe("default mode when the network fails", () => {
	it("uses the saved copy and warns with the reason and the date", async () => {
		await make(internet({ [BOOKS]: "saved" })).fetch(BOOKS);
		const err = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
		const c = make(internet({ [BOOKS]: err }));
		expect(await (await c.fetch(BOOKS)).text()).toBe("saved");
		expect(c.warnings).toHaveLength(1);
		expect(c.warnings[0]).toMatch(/^fetch https:\/\/api\.example\.com\/books failed \(ENOTFOUND\); using the copy from \d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
		expect(c.stats).toEqual({ network: 0, cache: 1 });
	});

	it("a 5xx uses the saved copy too, and says HTTP 503", async () => {
		await make(internet({ [BOOKS]: "saved" })).fetch(BOOKS);
		const c = make(internet({ [BOOKS]: { body: "down", status: 503 } }));
		expect(await (await c.fetch(BOOKS)).text()).toBe("saved");
		expect(c.warnings[0]).toContain("failed (HTTP 503)");
		expect(c.stats).toEqual({ network: 0, cache: 1 });
	});

	it("with no saved copy, your code sees the original failure or the 5xx", async () => {
		const c = make(internet({ [BOOKS]: new TypeError("fetch failed") }));
		await expect(c.fetch(BOOKS)).rejects.toThrow("fetch failed");
		const c5 = make(internet({ [BOOKS]: { body: "down", status: 503 } }));
		expect((await c5.fetch(BOOKS)).status).toBe(503);
		expect(c.warnings).toEqual([]);
	});

	it("a 404 is a real answer: it is returned, and the saved copy is not used", async () => {
		await make(internet({ [BOOKS]: "saved" })).fetch(BOOKS);
		const c = make(internet({ [BOOKS]: { body: "gone", status: 404 } }));
		expect((await c.fetch(BOOKS)).status).toBe(404);
		expect(c.warnings).toEqual([]);
	});

	it("a success replaces an older entry", async () => {
		await make(internet({ [BOOKS]: "v1" })).fetch(BOOKS);
		await make(internet({ [BOOKS]: "v2" })).fetch(BOOKS);
		expect(await (await make(internet(), { mode: "offline" }).fetch(BOOKS)).text()).toBe("v2");
		expect(await entries()).toHaveLength(1);
	});
});

describe("a cache that can't be written never breaks the build", () => {
	it("returns the response when the folder is not writable", async () => {
		await writeFile(join(dir, "blocked"), "a file, not a folder");
		const c = createCachedFetch({ dir: join(dir, "blocked", "cache"), fetch: internet({ [BOOKS]: "x" }) });
		expect(await (await c.fetch(BOOKS)).text()).toBe("x");
	});

	it("leaves no temp files, and two writes at once leave a whole entry", async () => {
		const net = internet({ [BOOKS]: "x".repeat(50000) });
		const a = make(net);
		const b = make(net);
		await Promise.all([a.fetch(BOOKS), b.fetch(BOOKS), a.fetch(BOOKS)]);
		expect((await readdir(join(dir, "fetch"))).filter((f) => f.endsWith(".tmp"))).toEqual([]);
		expect((await (await make(internet(), { mode: "offline" }).fetch(BOOKS)).text()).length).toBe(50000);
	});
});

describe("passes through what it doesn't cache", () => {
	it("keeps the request as written, and the signal", async () => {
		const net = internet({ [BOOKS]: "x" });
		const controller = new AbortController();
		await make(net).fetch(BOOKS, { headers: { accept: "a/b" }, signal: controller.signal });
		expect(net.calls[0].init.signal).toBe(controller.signal);
	});
});
