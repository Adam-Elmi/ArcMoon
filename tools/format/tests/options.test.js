import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { format, formatWithWarnings, FormatError, defaults } from "../src/index.js";
import { findConfig, resolveConfig } from "../src/node.js";
import { sameStructure } from "../src/verify.js";

test("defaults", () => {
	assert.deepEqual({ ...defaults }, { tabWidth: 2, useTabs: false, printWidth: 100, endTag: "keep", textLayout: "inline", textFill: false, blockTags: [], js: {}, css: {} });
});

test("rule 10: unknown keys and wrong types are errors that name the key", async () => {
	await assert.rejects(format("a", { tabwidth: 2 }), /unknown option "tabwidth"/);
	await assert.rejects(format("a", { tabWidth: "2" }), /tabWidth must be a whole number/);
	await assert.rejects(format("a", { tabWidth: 0 }), /tabWidth/);
	await assert.rejects(format("a", { useTabs: 1 }), /useTabs must be true or false/);
	await assert.rejects(format("a", { printWidth: 5 }), /printWidth/);
	await assert.rejects(format("a", { endTag: "all" }), /endTag must be "keep", "named" or "short"/);
	await assert.rejects(format("a", { textLayout: "inlin" }), /textLayout must be "inline" or "block"/);
	await assert.rejects(format("a", { textFill: "yes" }), /textFill must be true or false/);
	await assert.rejects(format("a", { blockTags: "Text" }), /blockTags must be a list/);
	await assert.rejects(format("a", { blockTags: ["a b"] }), /blockTags/);
	await assert.rejects(format("a", { js: true }), /js must be an object/);
	await assert.rejects(format("a", { css: [] }), /css must be an object/);
	await assert.rejects(format("a", { filepath: 3 }), /filepath/);
	await assert.doesNotReject(format("a", { filepath: "x.arcm", js: false, css: false, tabWidth: undefined }));
});

test("rule 10: js and css options reach Prettier", async () => {
	assert.equal(await format("${\nconst a = 'x'\n}$", { js: { semi: false, singleQuote: true } }), "${\n  const a = 'x'\n}$\n");
	assert.equal(await format("[style]\na{content:\"x\"}\n[end]", { css: { singleQuote: true } }), "[style]\n  a {\n    content: 'x';\n  }\n[end]\n");
});

test("config file: found walking up, validated, API options win", async () => {
	const dir = mkdtempSync(join(tmpdir(), "arcm-format-"));
	try {
		mkdirSync(join(dir, "a/b"), { recursive: true });
		writeFileSync(join(dir, ".arcmoon-format.json"), JSON.stringify({ tabWidth: 4, printWidth: 50 }));
		const file = join(dir, "a/b/page.arcm");
		assert.equal(await findConfig(file), join(dir, ".arcmoon-format.json"));
		const { options, path } = await resolveConfig(file);
		assert.deepEqual(options, { tabWidth: 4, printWidth: 50 });
		assert.equal(path, join(dir, ".arcmoon-format.json"));
		assert.equal(await format("[p]\nx\n[end]", { ...options, tabWidth: 2 }), "[p]\n  x\n[end]\n");

		writeFileSync(join(dir, "a/.arcmoon-format.json"), "{ nope");
		await assert.rejects(resolveConfig(file), /not valid JSON/);
		writeFileSync(join(dir, "a/.arcmoon-format.json"), JSON.stringify({ tabSize: 2 }));
		await assert.rejects(resolveConfig(file), /\.arcmoon-format\.json: unknown option "tabSize"/);
		writeFileSync(join(dir, "a/.arcmoon-format.json"), JSON.stringify({ filepath: "x" }));
		await assert.rejects(resolveConfig(file), /unknown option "filepath"/);

		const other = join(dir, "other.json");
		writeFileSync(other, JSON.stringify({ useTabs: true }));
		assert.deepEqual((await resolveConfig(file, { config: other })).options, { useTabs: true });
		await assert.rejects(resolveConfig(file, { config: join(dir, "missing.json") }), /cannot be read/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("no config file means no options", async () => {
	const dir = mkdtempSync(join(tmpdir(), "arcm-format-"));
	try {
		const { options, path } = await resolveConfig(join(dir, "x.arcm"));
		assert.deepEqual(options, {});
		assert.equal(path, null);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("rule 11: a source that cannot be read throws with a position", async () => {
	await assert.rejects(format("[p]\n  [b]x[end]\n"), (e) => e instanceof FormatError && e.position.line === 0 && /missing \[end\]/.test(e.message));
	await assert.rejects(format("a\n${ x"), (e) => e instanceof FormatError && e.position.line === 1);
});

test("rule 11: the self-check", () => {
	const a = "[div = class: 'a']\n  Hello  # c\n  ${ x }$\n[end]\n";
	assert.ok(sameStructure(a, "[div = class: \"a\"]\nHello # c\n${ x }$\n[end]"));
	assert.ok(sameStructure("a b ", "a b\n\n"));
	assert.ok(!sameStructure(a, a.replace("Hello", "Hallo")));
	assert.ok(!sameStructure(a, a.replace("# c", "# d")));
	assert.ok(!sameStructure(a, a.replace("'a'", "'b'")));
	assert.ok(!sameStructure(a, a.replace("${ x }$", "${ y }$")));
	assert.ok(!sameStructure(a, a.replace("div", "span").replace("[end]", "[end]")));
	assert.ok(sameStructure(a, a.replace("[end]", "[end:div]")) === false);
	assert.ok(!sameStructure("[pre]\n a \n[end]", "[pre]\n a\n[end]"));
	assert.ok(!sameStructure("[a]x[end]", "[a]x"));
	assert.ok(!sameStructure("[a]x[end]", "[a]x[end][b !]"));
	assert.ok(!sameStructure("[style]\n.a{x:${ a }$}\n[end]", "[style]\n.a{x:${ b }$}\n[end]"));
});

test("warnings come with the result", async () => {
	const r = await formatWithWarnings("[div]\n# arcmoon-format-ignore\ntext\n[end]");
	assert.equal(r.warnings.length, 1);
	assert.equal(r.changed, true);
	const same = await formatWithWarnings("[p]x[end]\n");
	assert.equal(same.changed, false);
});

test("endTag: named, short, keep", async () => {
	const src = "[div]\n  [p]Hello World[end]\n  [Card = title: \"Hi\"]\n    [b]x[end:b]\n  [end]\n  [br !]\n[end]\n";
	assert.equal(
		await format(src, { endTag: "named" }),
		"[div]\n  [p]Hello World[end:p]\n  [Card = title: \"Hi\"]\n    [b]x[end:b]\n  [end:Card]\n  [br !]\n[end:div]\n"
	);
	assert.equal(await format(src, { endTag: "short" }), "[div]\n  [p]Hello World[end]\n  [Card = title: \"Hi\"]\n    [b]x[end]\n  [end]\n  [br !]\n[end]\n");
	assert.equal(await format(src), src.replace("  [br !]\n", "  [br !]\n"));
	const special = "[for-each = ${ [1] }$, as: \"i\"]\n[style]\na{b:c}\n[end]\n[pre]x[end]\n[end]\n";
	const named = await format(special, { endTag: "named" });
	assert.match(named, /\[end:for-each\]\n$/);
	assert.match(named, /\[end:style\]/);
	assert.match(named, /\[pre\]x\[end:pre\]/);
	assert.equal(await format(named, { endTag: "named" }), named);
	// the page is the same
	const { page } = await import("./helpers.js");
	assert.equal(await page(src), await page(await format(src, { endTag: "named" })));
});

test("endTag: an ignored element and a tag with a comment are left as written", async () => {
	assert.equal(await format("# arcmoon-format-ignore\n[p]x[end]\n", { endTag: "named" }), "# arcmoon-format-ignore\n[p]x[end]\n");
	assert.equal(await format("[p]x[end # c\n]\n", { endTag: "named" }), "[p]x[end # c\n]\n");
});
