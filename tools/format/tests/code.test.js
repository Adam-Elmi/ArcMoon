import { test } from "node:test";
import assert from "node:assert/strict";
import { format, formatLayout } from "../src/format.js";
import { literalLines } from "../src/js.js";
import { page } from "./helpers.js";
import { lexer } from "arcmoon/core";

const is = async (before, after, options) => assert.equal(await format(before, options), after);

test("rule 6: a multi-line block is formatted one level under ${", async () => {
	await is("[div]\n  ${\nconst a=1;\n   const b = {x:1}\n  }$\n[end]", "[div]\n  ${\n    const a = 1;\n    const b = { x: 1 };\n  }$\n[end]\n");
	await is("runtime ${\nconst c=signal(0)\n}$", "runtime ${\n  const c = signal(0);\n}$\n");
	await is("${\nconst a=1\n}$", "${\n\tconst a = 1;\n}$\n", { useTabs: true });
	await is("${\nconst a=1\n}$", "${\n    const a = 1;\n}$\n", { tabWidth: 4 });
});

test("rule 6: inline values are not touched", async () => {
	await is("[p]${ a+b }$ runtime ${ c(  1) }$[end]", "[p]${ a+b }$ runtime ${ c(  1) }$[end]\n");
	await is("[a = on: runtime ${\n  f( 1 )\n}$ !]", "[a = on: runtime ${\n  f( 1 )\n}$ !]\n");
});

test("rule 6: lines inside template literals are never indented", async () => {
	const out = await format("[div]\n${\nconst h = `<p>\n  keep\n</p>`;\nconst z = 1\n}$\n[end]");
	assert.equal(out, "[div]\n  ${\n    const h = `<p>\n  keep\n</p>`;\n    const z = 1;\n  }$\n[end]\n");
	assert.deepEqual([...literalLines("a = `x\ny ${ `n\nm` } z\nw`;\nb")], [1, 2, 3]);
	assert.deepEqual([...literalLines("a = 'x\\\ny';\nb")], [1]);
});

test("rule 6: an expression stays an expression", async () => {
	const out = await format("${\n  { raw: `a`,  y:1 }\n}$");
	assert.equal(out, "${\n  { raw: `a`, y: 1 }\n}$\n");
});

test("rule 6: code Prettier cannot read stays as written", async () => {
	const src = "[p]\n${\n  const broken = ;\n}$\n[end]\n";
	await is(src, "[p]\n  ${\n  const broken = ;\n}$\n[end]\n");
});

test("rule 6: js false leaves code alone", async () => {
	await is("${\nconst a=1\n}$", "${\nconst a=1\n}$\n", { js: false });
});

test("rule 8: [style] CSS with ${ } inside", async () => {
	await is(
		"[div]\n[style]\n.a{color:red;background:${ bg }$}\n.c { width: ${\n w + 1\n}$px }\n[end]\n[end]",
		"[div]\n  [style]\n    .a {\n      color: red;\n      background: ${ bg }$;\n    }\n    .c {\n      width: ${\n w + 1\n}$px;\n    }\n  [end]\n[end]\n"
	);
	await is("[style]\n.a{color:red}\n[end]", "[style]\n  .a {\n    color: red;\n  }\n[end]\n");
	await is("[style]\n.a{color:red}\n[end]", "[style]\n.a{color:red}\n[end]\n", { css: false });
	await is("[style]\n.a{color:\n[end]", "[style]\n.a{color:\n[end]\n");
});

test("rule 8: pre, textarea, script and arcm-raw stay as written", async () => {
	const src = "[div]\n[pre]\n${\nconst a=1\n}$\n[end]\n[script]\n  var a=1\n[end]\n[end]\n";
	assert.equal(await format(src), formatLayout(src).text);
});

test("printWidth is used by the code, less the indent", async () => {
	const call = "${\nfoo(aaaaaaaaaa, bbbbbbbbbb, cccccccccc)\n}$";
	assert.equal(await format(call, { printWidth: 100 }), "${\n  foo(aaaaaaaaaa, bbbbbbbbbb, cccccccccc)\n}$\n");
	assert.match(await format(call, { printWidth: 30 }), /foo\(\n/);
});

test("code stays the same page", async () => {
	const src = "${ const n = 3; }$\n[ul]\n${\n[1,2,3].map(i=>i*2)\n}$\n[end]\n[style]\n.a{color:red}\n[end]\n";
	assert.equal(await page(src), await page(await format(src)));
});

test("idempotent on code", async () => {
	const src = "[div]\n${\nconst a=1;const h=`x\n y`\n}$\n[style]\n.a{color:${ c }$}\n[end]\n[end]\n";
	const once = await format(src);
	assert.equal(await format(once), once);
});

test("comments are never re-indented line by line, so a second run changes nothing", async () => {
	const css = "[div]\n[style]\n/* one\n   two */\n.a{color:red}\n[end]\n[end]\n";
	const a = await format(css);
	assert.equal(a, "[div]\n  [style]\n    /* one\n       two */\n    .a {\n      color: red;\n    }\n  [end]\n[end]\n");
	assert.equal(await format(a), a);
	// JS: a plain block comment stays, a JSDoc-style one is aligned by Prettier
	const js = "[div]\n${\n/* one\n   two */\nconst a = 1;\n/**\n * doc\n */\nconst b = 2;\n}$\n[end]\n";
	const b = await format(js);
	assert.equal(b, "[div]\n  ${\n    /* one\n       two */\n    const a = 1;\n    /**\n     * doc\n     */\n    const b = 2;\n  }$\n[end]\n");
	assert.equal(await format(b), b);
});

test("a comment pushed far to the right by an old run is lined up again", async () => {
	const far = " ".repeat(77);
	const src = `[div]\n[style]\n/* ###################\n${far}CDN tabs on the rose\n${far}(only there)\n${far}################### */\n.a{color:red}\n[end]\n[end]\n`;
	const out = await format(src);
	assert.equal(out, "[div]\n  [style]\n    /* ###################\n       CDN tabs on the rose\n       (only there)\n       ################### */\n    .a {\n      color: red;\n    }\n  [end]\n[end]\n");
	assert.equal(await format(out), out);
	// " * " comments line up under the star; the closing */ under the opening /*
	const star = await format("[style]\n   /*\n          * one\n          * two\n          */\n.a{color:red}\n[end]");
	assert.equal(star, "[style]\n  /*\n   * one\n   * two\n   */\n  .a {\n    color: red;\n  }\n[end]\n");
	assert.equal(await format(star), star);
});

// needs the arcmoon that knows the short names (@raw); with an older one installed the test is skipped
const knowsShortNames = lexer("[p = @raw: true]x[end]").some((t) => t.type === "KEY" && t.value === "arcm-raw");
test("@raw is arcm-raw: its body is copied as written", { skip: !knowsShortNames && "installed arcmoon has no @raw yet" }, async () => {
	const src = "[pre = @raw: true]\n  [b]   keep   <this>   as is\n[end]\n[p   =  class: \"a\"]x[end]\n";
	assert.equal(await format(src), "[pre = @raw: true]\n  [b]   keep   <this>   as is\n[end]\n[p = class: \"a\"]x[end]\n");
});

test("@raw without a value is raw too, and so is arcm-raw without a value", { skip: !knowsShortNames && "installed arcmoon has no @raw yet" }, async () => {
	for (const word of ["@raw", "arcm-raw"]) {
		const src = `[pre = ${word}]\n  [b]   keep   <this>   as is\n[end]\n[p   =  class: "a"]x[end]\n`;
		assert.equal(await format(src), `[pre = ${word}]\n  [b]   keep   <this>   as is\n[end]\n[p = class: "a"]x[end]\n`);
	}
});

test("@autosize and @bind.trim: written without a value, or with a dotted name, they are kept as written", async () => {
	for (const word of ["@autosize", "arcm-autosize"]) {
		await is(`[textarea   =  rows: 2,   ${word}][end]\n`, `[textarea = rows: 2, ${word}][end]\n`);
	}
	for (const word of ["@print", "arcm-print"]) await is(`[button   =  ${word}]P[end]\n`, `[button = ${word}]P[end]\n`);
	await is(`[button   =  @print:   "#invoice"]P[end]\n`, `[button = @print: "#invoice"]P[end]\n`);
	await is("[input   =  @bind.trim.lazy:   runtime ${ name }$ !]\n", "[input = @bind.trim.lazy: runtime ${ name }$ !]\n");
});
