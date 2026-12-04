// ###################
// A cache for the `fetch` that ${ } $ code calls at build time. It wraps a fetch function and is given the real one,
// so it never needs the network itself. Modes: "default" (network first, saved copy if the network fails),
// "refresh" (network only, replaces entries), "offline" (saved copies only).
// ###################

import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";

export const MODES = ["default", "refresh", "offline"];
const MAX_BYTES = 10 * 1024 * 1024;
// request headers that can't hold a secret; any other header means "don't cache this request"
const SAFE_HEADERS = new Set(["accept", "accept-language", "user-agent", "cache-control"]);
const KEPT_HEADERS = ["content-type", "content-language", "etag", "last-modified"];

const sha = (text) => createHash("sha256").update(text).digest("hex");

// ###################
// createCachedFetch({ mode, dir, headers, fetch, warn }) -> { fetch, stats: { network, cache } }
// dir: the cache folder (.arcmoon/cache). headers: extra request headers that may be cached (their values become part of the key).
// ###################
export function createCachedFetch({ mode = "default", dir, headers = [], fetch: realFetch = globalThis.fetch, warn = () => {} } = {}) {
	if (!MODES.includes(mode)) throw new Error(`unknown fetch cache mode "${mode}"; use ${MODES.join(", ")}`);
	if (typeof dir !== "string" || !dir) throw new Error("the fetch cache needs a folder (dir)");
	if (!Array.isArray(headers) || headers.some((h) => typeof h !== "string" || !h.trim())) throw new Error("fetchCache headers must be a list of header names");
	const allowed = new Set([...SAFE_HEADERS, ...headers.map((h) => h.trim().toLowerCase())]);
	const folder = join(dir, "fetch");
	const stats = { network: 0, cache: 0 };

	// ###################
	// What the request is, and whether it can be cached (and if not, why)
	// ###################
	const describe = (input, init = {}) => {
		const isRequest = typeof Request !== "undefined" && input instanceof Request;
		const raw = isRequest ? input.url : String(input instanceof URL ? input.href : input);
		let url;
		try {
			url = new URL(raw);
		} catch {
			return { reason: "the address isn't a full URL", url: raw };
		}
		const method = String(init.method ?? (isRequest ? input.method : "GET")).toUpperCase();
		url.hash = "";
		const shown = url.href;
		if (url.protocol !== "http:" && url.protocol !== "https:") return { reason: `${url.protocol} isn't http or https`, url: shown };
		if (method !== "GET") return { reason: `${method} isn't GET`, url: shown };
		if (init.body != null) return { reason: "it has a body", url: shown };
		const sent = new Headers(init.headers ?? (isRequest ? input.headers : undefined));
		for (const [name] of sent) {
			if (!allowed.has(name)) return { reason: `the "${name}" header isn't allowed (it could hold a secret; see fetchCache.headers)`, url: shown };
		}
		const extra = [...sent].filter(([name]) => !SAFE_HEADERS.has(name)).map(([name, value]) => [name, sha(value)]).sort();
		const key = JSON.stringify(["GET", shown, sent.get("accept"), sent.get("accept-language"), extra]);
		return { url: shown, file: join(folder, `${sha(key)}.json`) };
	};

	// ###################
	// Entries
	// ###################
	const read = async (what) => {
		try {
			const e = JSON.parse(await readFile(what.file, "utf8"));
			const ok =
				e && e.v === 1 && e.method === "GET" && e.url === what.url && Number.isInteger(e.status) && e.status >= 200 && e.status <= 299 &&
				typeof e.statusText === "string" && (e.encoding === "utf8" || e.encoding === "base64") && typeof e.body === "string" &&
				typeof e.fetchedAt === "string" && Array.isArray(e.headers) && e.headers.every((h) => Array.isArray(h) && h.length === 2 && typeof h[0] === "string" && typeof h[1] === "string");
			return ok ? e : null; // anything else (damaged, someone else's file, another URL) is a miss
		} catch {
			return null;
		}
	};

	const save = async (what, res) => {
		try {
			const bytes = Buffer.from(await res.clone().arrayBuffer());
			if (bytes.length > MAX_BYTES) return;
			let body = bytes.toString("base64");
			let encoding = "base64";
			try {
				const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
				if (Buffer.from(text, "utf8").equals(bytes)) [body, encoding] = [text, "utf8"];
			} catch {}
			const entry = {
				v: 1, method: "GET", url: what.url, fetchedAt: new Date().toISOString(), status: res.status, statusText: res.statusText,
				headers: KEPT_HEADERS.filter((h) => res.headers.has(h)).map((h) => [h, res.headers.get(h)]), encoding, body
			};
			await mkdir(folder, { recursive: true });
			const ignore = join(dir, ".gitignore");
			await writeFile(ignore, "*\n", { flag: "wx" }).catch(() => {}); // the cache folder ignores itself; an existing file stays
			const tmp = `${what.file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
			await writeFile(tmp, JSON.stringify(entry));
			await rename(tmp, what.file).catch(async (err) => {
				await rm(tmp, { force: true });
				throw err;
			});
		} catch {
			// a cache that can't be written never breaks the build
		}
	};

	const replay = (what, entry) => {
		stats.cache++;
		const body = entry.status === 204 || entry.status === 205 ? null : Buffer.from(entry.body, entry.encoding === "base64" ? "base64" : "utf8");
		const res = new Response(body, { status: entry.status, statusText: entry.statusText, headers: entry.headers });
		Object.defineProperty(res, "url", { value: what.url });
		return res;
	};

	const when = (entry) => `${entry.fetchedAt.slice(0, 16).replace("T", " ")} UTC`;
	const network = async (input, init) => {
		const res = await realFetch(input, init);
		stats.network++; // counted when a response came back, not for a failed attempt
		return res;
	};

	// ###################
	// The fetch itself
	// ###################
	const cachedFetch = async (input, init) => {
		const what = describe(input, init ?? {});

		if (mode === "offline") {
			if (what.reason && !what.file) throw new TypeError(`fetch ${what.url} can't be cached (${what.reason}), so it can't be used with --offline`);
			const entry = await read(what);
			if (!entry) throw new TypeError(`fetch ${what.url} is not in the cache (--offline)`);
			return replay(what, entry);
		}

		if (!what.file) return network(input, init); // not cacheable: goes through as it is

		if (mode === "refresh") {
			const res = await network(input, init);
			if (res.ok) await save(what, res);
			return res;
		}

		let res;
		try {
			res = await network(input, init);
		} catch (err) {
			const entry = await read(what);
			if (!entry) throw err;
			warn(`fetch ${what.url} failed (${err?.cause?.code ?? err?.message ?? err}); using the copy from ${when(entry)}`);
			return replay(what, entry);
		}
		if (res.ok) await save(what, res);
		else if (res.status >= 500) {
			const entry = await read(what);
			if (entry) {
				stats.network--; // a 5xx isn't a result we used
				warn(`fetch ${what.url} failed (HTTP ${res.status}); using the copy from ${when(entry)}`);
				return replay(what, entry);
			}
		}
		return res;
	};

	return { fetch: cachedFetch, stats };
}
