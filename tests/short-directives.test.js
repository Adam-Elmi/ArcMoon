// ###################
// @ref, @shared-ref and @raw: the short way to write arcm-ref, arcm-shared-ref and arcm-raw
// ###################

import { describe, it, expect } from "vitest";
import lexer, { TOKEN_TYPES as T } from "../core/lexer.js";
import ArcMoon from "../node/compiler.js";

const keys = (src) => lexer(src).filter((t) => t.type === T.KEY).map((t) => t.value);

describe("lexer", () => {
	it("the short names are the long names, and the range covers what was typed", () => {
		expect(keys('[p = @ref: "a", @shared-ref: "b", @raw: true]x[end]')).toEqual(["arcm-ref", "arcm-shared-ref", "arcm-raw"]);
		const key = lexer("[p = @shared-ref: 1]x[end]").find((t) => t.type === T.KEY);
		expect(key.range.end.character - key.range.start.character).toBe("@shared-ref".length);
	});
	it("a quoted key works too, and the long names still work", () => {
		expect(keys('[p = "@ref": "a"]x[end]')).toEqual(["arcm-ref"]);
		expect(keys('[p = arcm-ref: "a"]x[end]')).toEqual(["arcm-ref"]);
	});
	it("other @ names stay ordinary properties", () => {
		expect(keys('[button = @click: "go", @reference: 1, @refs: 2]x[end]')).toEqual(["@click", "@reference", "@refs"]);
	});
	it("@raw makes the body raw, like arcm-raw", () => {
		const types = (src) => lexer(src).filter((t) => t.type !== T.WHITESPACE && t.type !== T.EOF).map((t) => `${t.type}`);
		expect(types("[pre = @raw: true][b] <i> [end]")).toEqual(types("[pre = arcm-raw: true][b] <i> [end]"));
	});
});

describe("compiler", () => {
	it("gives the same page with the short and the long names", async () => {
		const short = '[pre = @raw: true]<b> stays[end]\n[button = @ref: "go"]Go[end]\n[li = @shared-ref: "row"]a[end]\n[li = @shared-ref: "row"]b[end]\n';
		const long = short.replace("@raw", "arcm-raw").replace("@ref", "arcm-ref").replaceAll("@shared-ref", "arcm-shared-ref");
		const a = await new ArcMoon({ src: short }).compile();
		const b = await new ArcMoon({ src: long }).compile();
		expect(a).toEqual(b);
		expect(String(a.html ?? a)).toMatch(/<pre>.{1,8}b> stays<\/pre>/);
	});
	it("both spellings of one directive are a duplicate property", async () => {
		await expect(new ArcMoon({ src: '[p = @ref: "a", arcm-ref: "b"]x[end]' }).compile()).rejects.toThrow(/arcm-ref/);
	});
});

// ###################
// A directive that is true or false can be written without a value: [pre = @raw]
// ###################
const warned = async (src) => {
	const warnings = [];
	await new ArcMoon({ src, onWarning: (w) => warnings.push(w.message) }).compile();
	return warnings.filter((m) => !m.includes("is never used by runtime code"));
};

describe("a directive without a value", () => {
	it("@raw and arcm-raw alone are true: the body stays unparsed", async () => {
		const withValue = await new ArcMoon({ src: "[pre = arcm-raw: true]<b> [x\n[end]\n" }).compile();
		for (const word of ["@raw", "arcm-raw"]) expect(await new ArcMoon({ src: `[pre = ${word}]<b> [x\n[end]\n` }).compile()).toEqual(withValue);
	});
	it("it can be next to other props, before or after", async () => {
		const html = async (header) => String(await new ArcMoon({ src: `[pre = ${header}]<b> [x\n[end]\n` }).compile());
		expect(await html('@raw, class: "a"')).toContain('<pre class="a">');
		expect(await html('class: "a", @raw')).toContain('<pre class="a">');
	});
	it("writing it twice is the usual error", async () => {
		await expect(new ArcMoon({ src: "[pre = @raw, arcm-raw: true]x[end]" }).compile()).rejects.toThrow('prop "arcm-raw" is written twice');
		await expect(new ArcMoon({ src: "[pre = @raw, @raw]x[end]" }).compile()).rejects.toThrow('prop "arcm-raw" is written twice');
	});
	it("only arcm-raw has this form: another name alone is still an error", async () => {
		await expect(new ArcMoon({ src: "[button = @ref]x[end]" }).compile()).rejects.toThrow(/@ref needs a value/);
	});
	it('a quoted "@raw" alone is an ordinary value (a position), not the directive', async () => {
		expect(await warned('[p = "@raw"]x[end]')).toEqual(['positional value "@raw" on [p] is not used; HTML elements only take named props (key: value)']);
	});
});

describe("the type of a directive's value", () => {
	it("a good value gives no warning", async () => {
		expect(await warned('[pre = @raw: true]x[end]\n[pre = @raw: false]x[end]\n[pre = @raw]x[end]\n[b = @ref: "a"]x[end]\n[i = @shared-ref: "b"]x[end]\n[i = @shared-ref: "b"]x[end]')).toEqual([]);
	});
	it("arcm-raw takes true or false", async () => {
		expect(await warned('[pre = @raw: "yes"]x[end]')).toEqual(['arcm-raw takes true or false, not "yes"; the body is only left unparsed for true. Write arcm-raw: true (or just @raw)']);
		expect(await warned("[pre = @raw: 1]x[end]")).toHaveLength(1);
	});
	it("a ref that is not a quoted name is an error from the compiler, as before", async () => {
		for (const value of ["5", "true", '""']) await expect(new ArcMoon({ src: `[i = @shared-ref: ${value}]x[end]` }).compile()).rejects.toThrow("arcm-ref on [i] must be a quoted name");
	});
	it("arcm-syntax was removed: it warns, and @syntax is an ordinary prop", async () => {
		expect(await warned('[p = arcm-syntax: "css"]x[end]')).toEqual(["arcm-syntax was removed: nothing used it. Delete it"]);
		expect(await warned('[p = @syntax: "css"]x[end]')).toEqual([]);
	});
	it("a value from ${ }$ is not checked (it is worked out later)", async () => {
		expect(await warned('[pre = @raw: ${ "t" + "rue" }$]x[end]')).toEqual([]);
	});
});

describe("a directive that needs a value, written without one", () => {
	it("says what is missing, not 'unquoted value'", async () => {
		const err = (src) => new ArcMoon({ src }).compile().then(() => "no error", (e) => e.message);
		expect(await err("[code = @ref]x[end]")).toContain('@ref needs a value: a quoted name, like @ref: "name". Only arcm-raw (@raw) can be written without one');
		expect(await err("[b = @ref]x[end]")).toContain('@ref needs a value: a quoted name, like @ref: "name"');
		expect(await err("[b = @shared-ref]x[end]")).toContain("@shared-ref needs a value");
		expect(await err("[b = arcm-ref]x[end]")).toContain('arcm-ref needs a value: a quoted name, like arcm-ref: "name"');
	});
	it("other words alone keep the old message", async () => {
		const err = (src) => new ArcMoon({ src }).compile().then(() => "no error", (e) => e.message);
		expect(await err("[b = hello]x[end]")).toContain('unquoted value hello; write "hello"');
		expect(await err("[b = @click]x[end]")).toContain('unquoted value @click; write "@click"');
	});
});
