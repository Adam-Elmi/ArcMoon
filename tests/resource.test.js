// ###################
// resource(url, options?): data from the server with loading, error and reload
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { signal, resource } from "../runtime/reactive.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
let requests;
let realFetch;

// a fetch that waits until the test answers each request
beforeEach(() => {
	requests = [];
	realFetch = globalThis.fetch;
	globalThis.fetch = (url, init) =>
		new Promise((resolve, reject) => {
			const request = { url, init, aborted: false };
			init.signal?.addEventListener("abort", () => {
				request.aborted = true;
				reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
			});
			request.answer = (body, status = 200, statusText = "OK") => resolve({ ok: status >= 200 && status < 300, status, statusText, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
			request.fail = (err) => reject(err);
			requests.push(request);
		});
});
afterEach(() => {
	globalThis.fetch = realFetch;
});

describe("resource", () => {
	it("starts loading, then has the data", async () => {
		const books = resource("/api/books");
		expect([books.loading(), books.data(), books.error()]).toEqual([true, null, null]);
		expect(requests[0].url).toBe("/api/books");
		requests[0].answer([{ id: 1 }]);
		await tick();
		expect([books.loading(), books.data(), books.error()]).toEqual([false, [{ id: 1 }], null]);
	});

	it("fetches again when a signal the function reads changes, and clears data for the new address", async () => {
		const id = signal(1);
		const book = resource(() => `/api/book/${id()}`);
		requests[0].answer({ id: 1 });
		await tick();
		expect(book.data()).toEqual({ id: 1 });
		id(2);
		expect(requests[1].url).toBe("/api/book/2");
		expect([book.loading(), book.data()]).toEqual([true, null]);
		requests[1].answer({ id: 2 });
		await tick();
		expect(book.data()).toEqual({ id: 2 });
	});

	it("cancels the older request and ignores its late answer", async () => {
		const q = signal("a");
		const found = resource(() => `/s?q=${q()}`);
		q("ab");
		expect(requests[0].aborted).toBe(true);
		requests[1].answer(["second"]);
		await tick();
		requests[0].answer(["first, too late"]);
		await tick();
		expect(found.data()).toEqual(["second"]);
		expect(found.loading()).toBe(false);
	});

	it("a bad status is an error; the last good answer stays", async () => {
		const r = resource("/api/x");
		requests[0].answer({ ok: true });
		await tick();
		r.reload();
		requests[1].answer("nope", 404, "Not Found");
		await tick();
		expect(r.error().message).toBe("404 Not Found");
		expect(r.data()).toEqual({ ok: true });
		expect(r.loading()).toBe(false);
		r.reload();
		expect(r.error()).toBeNull();
		requests[2].answer("", 500, "");
		await tick();
		expect(r.error().message).toBe("500");
	});

	it("an answer that is not JSON, and a network failure, are errors", async () => {
		const r = resource("/api/x");
		requests[0].answer("<html>");
		await tick();
		expect(r.error().message).toMatch(/the answer is not JSON/);
		r.reload();
		requests[1].fail(new TypeError("Failed to fetch"));
		await tick();
		expect(r.error().message).toBe("Failed to fetch");
	});

	it("a false address means don't fetch, and cancels a request in progress", async () => {
		const query = signal("");
		const found = resource(() => (query() ? `/s?q=${query()}` : null));
		expect(requests).toHaveLength(0);
		expect([found.loading(), found.data(), found.error()]).toEqual([false, null, null]);
		query("x");
		expect(requests).toHaveLength(1);
		expect(found.loading()).toBe(true);
		query("");
		expect(requests[0].aborted).toBe(true);
		expect(found.loading()).toBe(false);
	});

	it("reload() keeps the data while the new request runs; a reload during a request restarts it", async () => {
		const r = resource("/api/x");
		requests[0].answer({ v: 1 });
		await tick();
		r.reload();
		expect([r.loading(), r.data()]).toEqual([true, { v: 1 }]);
		r.reload();
		expect(requests[1].aborted).toBe(true);
		requests[2].answer({ v: 2 });
		await tick();
		expect(r.data()).toEqual({ v: 2 });
	});

	it("204 and an empty body give null", async () => {
		const r = resource("/api/x");
		requests[0].answer("", 204, "No Content");
		await tick();
		expect([r.data(), r.error(), r.loading()]).toEqual([null, null, false]);
	});

	it("passes fetch options, always as GET", async () => {
		resource("/api/x", { headers: { authorization: "t" }, credentials: "include" });
		expect(requests[0].init.method).toBe("GET");
		expect(requests[0].init.headers).toEqual({ authorization: "t" });
		expect(requests[0].init.credentials).toBe("include");
	});

	it("a wrong call says what to give", () => {
		expect(() => resource(5)).toThrow(/URL text or a function/);
		expect(() => resource("/x", 5)).toThrow(/expected options/);
		expect(() => resource("/x", { method: "POST" })).toThrow(/only reads \(GET\)/);
	});

	it("what it gives is read only", () => {
		const r = resource("/x");
		expect(Object.isFrozen(r)).toBe(true);
		expect(Object.keys(r)).toEqual(["data", "loading", "error", "reload"]);
	});
});
