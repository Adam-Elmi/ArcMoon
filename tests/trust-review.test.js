// ###################
// arcmoon trust --pending: the review step, with scripted answers
// ###################

import { describe, it, expect, vi } from "vitest";
import { reviewPending, describePending } from "../cli/commands/trust.js";

const template = (key, extra = {}) => ({
	key,
	dir: `/somewhere/${key}`,
	changed: false,
	report: { imports: new Set(["node:fs (read)"]), risky: new Set(), localScripts: new Set(), fetch: new Set(), env: new Set(), remote: new Set(), dynamic: [], runtimeBlocks: 0, scriptTags: 0, runtimeImports: new Set(), runtimeRemote: new Set(), exports: [] },
	...extra
});
const item = (key, extra) => ({ template: template(key, extra), graph: { key } });

// answers in order; null means the input was closed
const run = async (keys, answers, extra = {}) => {
	const asked = [];
	const trustOne = vi.fn(async () => {});
	const queue = [...answers];
	const result = await reviewPending(keys.map((k) => item(k)), {
		ask: async (q) => {
			asked.push(q);
			return queue.shift() ?? null;
		},
		trustOne,
		print: () => {},
		...extra
	});
	return { ...result, asked, trustOne };
};

describe("reviewPending", () => {
	it("only y or yes trusts a template, in any case", async () => {
		const r = await run(["a", "b", "c"], ["y", "YES", " Yes "]);
		expect(r.trusted).toEqual(["a", "b", "c"]);
		expect(r.left).toEqual([]);
		expect(r.trustOne).toHaveBeenCalledTimes(3);
	});

	it("Enter, n, and anything else leave it untrusted", async () => {
		const r = await run(["a", "b", "c", "d", "e"], ["", "n", "no", "maybe", "yep"]);
		expect(r.trusted).toEqual([]);
		expect(r.left).toEqual(["a", "b", "c", "d", "e"]);
		expect(r.trustOne).not.toHaveBeenCalled();
	});

	it("asks about each template by name, with the default shown as no", async () => {
		const r = await run(["fancy-ui", "../theme"], ["", ""]);
		expect(r.asked).toEqual([`Trust "fancy-ui"? [y/N] `, `Trust "../theme"? [y/N] `]);
	});

	it("trusts exactly the ones answered yes", async () => {
		const r = await run(["a", "b", "c"], ["y", "n", "y"]);
		expect(r.trusted).toEqual(["a", "c"]);
		expect(r.left).toEqual(["b"]);
		expect(r.trustOne.mock.calls.map(([x]) => x.template.key)).toEqual(["a", "c"]);
	});

	it("a closed input (Ctrl-D) stops, and the rest are left untrusted", async () => {
		const r = await run(["a", "b", "c"], ["y", null]);
		expect(r.trusted).toEqual(["a"]);
		expect(r.left).toEqual(["b", "c"]);
		expect(r.asked).toHaveLength(2);
	});

	it("shows each report before asking about it", async () => {
		const printed = [];
		const events = [];
		await reviewPending([item("a"), item("b", { changed: true })], {
			ask: async (q) => (events.push(q), ""),
			trustOne: async () => {},
			print: (text) => (printed.push(text), events.push("print"))
		});
		expect(events).toEqual(["print", `Trust "a"? [y/N] `, "print", `Trust "b"? [y/N] `]);
		expect(printed[0]).toContain(`Template "a" is not trusted`);
		expect(printed[1]).toContain(`Template "b" has changed since it was trusted`);
	});

	it("nothing to review gives nothing", async () => {
		const r = await run([], []);
		expect(r).toMatchObject({ trusted: [], left: [] });
	});
});

describe("describePending", () => {
	it("shows the report rows, says changed when it changed, and where a template outside the project is", () => {
		const plain = describePending(template("fancy-ui")).replace(/\x1b\[[0-9;]*m/g, "");
		expect(plain).toContain(`⚠ Template "fancy-ui" is not trusted. It would:`);
		expect(plain).toContain("import     node:fs (read)");
		expect(plain).not.toContain("/somewhere"); // a package: the key says enough
		const outside = describePending(template("../theme", { changed: true })).replace(/\x1b\[[0-9;]*m/g, "");
		expect(outside).toContain(`Template "../theme" (/somewhere/../theme) has changed since it was trusted`);
	});
});
