import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { format as formatFull, formatLayout } from "../src/format.js";
const format = (s, o) => formatLayout(s, o).text;
const formatWithWarnings = (s, o) => formatLayout(s, o);
import { findArcm, page } from "./helpers.js";

const is = (before, after, options) => assert.equal(format(before, options), after);

test("rule 1: indent follows nesting, [end] aligns", () => {
	is("[div]\n[ul]\n    [li]a[end]\n  [end]\n   [end]\n", "[div]\n  [ul]\n    [li]a[end]\n  [end]\n[end]\n");
	is("[div]\nx\n[end]", "[div]\n    x\n[end]\n", { tabWidth: 4 });
	is("[div]\nx\n[end]", "[div]\n\tx\n[end]\n", { useTabs: true });
});

test("rule 1: several elements opened on one line add one level", () => {
	is("[ul][li]\n x\n    [end][end]", "[ul][li]\n  x\n[end][end]\n");
});

test("rule 2: tag spacing", () => {
	is(
		"[div=class:\"card\",id:\"main\" ]\n[img  =  src :\"a.png\"  ,alt:\"Logo\"!]\n[Counter = start:5!]\n[br!]\n[p = class:${ cls }$,title:\"Hi\"]Text[end]\n[end]",
		"[div = class: \"card\", id: \"main\"]\n  [img = src: \"a.png\", alt: \"Logo\" !]\n  [Counter = start: 5 !]\n  [br !]\n  [p = class: ${ cls }$, title: \"Hi\"]Text[end]\n[end]\n"
	);
	is("[doctype!]", "[doctype !]\n");
	is("[b = x: runtime   ${ a }$ !]", "[b = x: runtime ${ a }$ !]\n");
	is("[a]\n[end ]", "[a]\n[end]\n");
	is("[a]\n[end:a ]", "[a]\n[end:a]\n");
});

test("rule 3: long tags", () => {
	is(
		"[a = href: \"https://example.com/docs/getting-started\", class: \"link link--primary\", target: \"_blank\", rel: \"noopener noreferrer\"]Read the docs[end]\n\n[div]\n  [Card = title: \"Hello\", subtitle: \"A long subtitle that goes on and on\", image: \"/img/hero.png\", href: \"/more\" !]\n[end]",
		"[a\n  = href: \"https://example.com/docs/getting-started\",\n    class: \"link link--primary\",\n    target: \"_blank\",\n    rel: \"noopener noreferrer\"]Read the docs[end]\n\n[div]\n  [Card\n    = title: \"Hello\",\n      subtitle: \"A long subtitle that goes on and on\",\n      image: \"/img/hero.png\",\n      href: \"/more\" !]\n[end]\n"
	);
	// fits: a split tag is joined
	is("[a\n  = href: \"x\",\n    id: \"y\"]t[end]", "[a = href: \"x\", id: \"y\"]t[end]\n");
	// one prop is never broken
	const long = `[a = href: "${"x".repeat(120)}"]t[end]\n`;
	is(long, long);
	is("[a = xxxx: 1, yyyy: 2]t[end]", "[a\n  = xxxx: 1,\n    yyyy: 2]t[end]\n", { printWidth: 20 });
});

test("rule 4 and 5: line breaks stay, blank lines and spaces", () => {
	is("[p]Hello[end]   \n[p]World[end]\n\n\n\n[p]Bye[end]   \n\n\n", "[p]Hello[end]\n[p]World[end]\n\n[p]Bye[end]\n");
	is("\n\n\n[p]a[end]", "\n\n\n[p]a[end]\n");
	is("a  b   c", "a  b   c\n");
	is("   \n", "   \n");
	is("[p]\r\n  a  \r\n[end]\r\n\r\n\r\n", "[p]\r\n  a\r\n[end]\r\n");
});

test("rule 7: comments", () => {
	is(
		"      # Page header\n[header = class: \"top\",   # main\n          id: \"h\"]\n    ### Nav:\n    links go here ###\n  [nav]Home[end]     # first\n[end]",
		"# Page header\n[header\n  = class: \"top\", # main\n    id: \"h\"]\n  ### Nav:\n    links go here ###\n  [nav]Home[end] # first\n[end]\n"
	);
	is("[a = x: 1 # c\n]t[end]", "[a\n  = x: 1 # c\n]t[end]\n");
	is("[a # c\n]t[end]", "[a # c\n]t[end]\n");
	is("[br # c\n!]", "[br # c\n!]\n");
	is("a \\# b # c", "a \\# b # c\n");
	is("[a = s: \"# not\" !]", "[a = s: \"# not\" !]\n");
});

test("rule 9: quotes", () => {
	is("[a = href: 'x', title: 'it\"s', p: 'a\\\\b' !]", "[a = href: \"x\", title: 'it\"s', p: 'a\\\\b' !]\n");
	is("[a = 'data-x': 1 !]", "[a = \"data-x\": 1 !]\n");
	is("[a]\n[end:a]", "[a]\n[end:a]\n");
});

test("raw bodies are left alone", () => {
	const src = "[div]\n[pre]\n   keep   \n\n\n  me\n[end]\n[textarea]  a  \n[end]\n[end]\n";
	is(src, "[div]\n  [pre]\n   keep   \n\n\n  me\n  [end]\n  [textarea]  a  \n  [end]\n[end]\n".replace("\n  [end]\n  [textarea]", "\n[end]\n  [textarea]").replace("a  \n  [end]\n[end]", "a  \n[end]\n[end]"));
	is("[style]\n  .a{ x:1 }  \n[end]", "[style]\n  .a{ x:1 }  \n[end]\n");
	is("[div = arcm-raw: true]\n  [x]  \n[end]", "[div = arcm-raw: true]\n  [x]  \n[end]\n");
});

test("code blocks are copied", () => {
	is("[p]\n${\n    const a = 1;\n   }$\n[end]", "[p]\n  ${\n    const a = 1;\n   }$\n[end]\n");
});

test("rule 12: ignore", () => {
	is(
		"[div]\n      # arcmoon-format-ignore\n      [table = class:\"grid\"]\n        [tr][td]1[end]   [td]2[end][end]\n      [end]\n      [p = class:\"x\",id:\"y\"]Hi[end]\n[end]",
		"[div]\n  # arcmoon-format-ignore\n  [table = class:\"grid\"]\n        [tr][td]1[end]   [td]2[end][end]\n      [end]\n  [p = class: \"x\", id: \"y\"]Hi[end]\n[end]\n"
	);
	is("# arcmoon-format-ignore\n\n[br!]", "# arcmoon-format-ignore\n\n[br!]\n");
	is("### arcmoon-format-ignore ###\n[br!]", "### arcmoon-format-ignore ###\n[br!]\n");
	const r = formatWithWarnings("[div]\n# arcmoon-format-ignore\ntext\n[end]");
	assert.equal(r.warnings.length, 1);
	assert.match(r.warnings[0].message, /nothing to skip/);
	assert.equal(r.warnings[0].line, 1);
	assert.equal(formatWithWarnings("[div]\n# arcmoon-format-ignore\n[end]").warnings.length, 1);
});

test("a tag with a comment is never joined", () => {
	const out = format("[a = x: 1, # one\n  y: 2]t[end]");
	assert.equal(out, "[a\n  = x: 1, # one\n    y: 2]t[end]\n");
});

test("unusual comment places keep the tag as written", () => {
	const src = "[a = x: 1 # c\n  , y: 2]t[end]\n";
	is(src, src);
});

test("broken source throws", () => {
	assert.throws(() => format("[div]"), /missing \[end\]/);
});

const files = findArcm();

test("idempotent on every .arcm file in the repo", async () => {
	const bad = [];
	let done = 0;
	for (const file of files) {
		const once = await formatFull(readFileSync(file, "utf8"));
		if ((await formatFull(once)) !== once) bad.push(file);
		done++;
	}
	assert.deepEqual(bad, []);
	console.log(`idempotent: ${done} files`);
});

test("same page before and after, for repo files that build alone", async () => {
	const icon = (f) => f.replaceAll("\\", "/").includes("/icons/");
	const own = files.filter((f) => !icon(f));
	const sample = [...own, ...files.filter(icon).filter((_, i) => i % 40 === 0)];
	let checked = 0;
	const bad = [];
	for (const file of sample) {
		const src = readFileSync(file, "utf8");
		let before;
		try {
			before = await page(src);
		} catch {
			continue;
		}
		const after = await page(await formatFull(src));
		checked++;
		if (before !== after) bad.push(file);
	}
	assert.deepEqual(bad, []);
	assert.ok(checked > 20, `only ${checked} files could be built`);
	console.log(`same page: ${checked} of ${sample.length} files`);
});

test("rule 15: long text lines are broken at printWidth, never joined", () => {
	const long = "ArcMoon is a template language that compiles to web pages. It has components, signals and a very small runtime, so pages stay fast and easy to read for everyone who uses them.";
	is(`[p]\n  ${long}\n[end]`, "[p]\n  ArcMoon is a template language that compiles to web pages. It has components, signals and a very\n  small runtime, so pages stay fast and easy to read for everyone who uses them.\n[end]\n");
	// short lines are not joined
	is("[p]\n  Short\n  line\n[end]", "[p]\n  Short\n  line\n[end]\n");
	// continuation uses the line's indent (also with tabs)
	is("[p]\naaaa bbbb cccc dddd\n[end]", "[p]\n  aaaa bbbb cccc\n  dddd\n[end]\n", { printWidth: 20 });
	is("[p]\naaaa bbbb cccc dddd\n[end]", "[p]\n\taaaa bbbb cccc\n\tdddd\n[end]\n", { printWidth: 20, useTabs: true, tabWidth: 4 });
	// a long word stays whole
	is(`[p]\n${"x".repeat(40)} yy\n[end]`, `[p]\n  ${"x".repeat(40)}\n  yy\n[end]\n`, { printWidth: 20 });
	// text on a tag's line is wrapped too (rule 16)
	const tagLine = `[p]${"word ".repeat(30)}[end]\n`;
	assert.ok(format(tagLine).split("\n").length > 2);
});

test("rule 15: inline tags, code, escapes and comments stay whole", () => {
	is("[p]\naaaa [b]bb cc dd[end] eeee ffff\n[end]", "[p]\n  aaaa\n  [b]bb cc dd[end]\n  eeee ffff\n[end]\n".replace("  aaaa\n  [b]bb cc dd[end]\n  eeee ffff", "  aaaa [b]bb cc dd[end]\n  eeee ffff"), { printWidth: 24 });
	is("[p]\naaaa ${ a + b }$ cccc dddd\n[end]", "[p]\n  aaaa ${ a + b }$\n  cccc dddd\n[end]\n", { printWidth: 20 });
	is("[p]\naaaa bbbb cccc dddd # keep this\n[end]", "[p]\n  aaaa bbbb cccc dddd # keep this\n[end]\n", { printWidth: 20 });
	is("[p]\naaaa bbbb\\#cccc dddd\n[end]", "[p]\n  aaaa bbbb\\#cccc\n  dddd\n[end]\n", { printWidth: 20 });
	// no space, no break
	is("[p]\naaaa[b]bbbbbbbb[end]cccc\n[end]", "[p]\n  aaaa[b]bbbbbbbb[end]cccc\n[end]\n", { printWidth: 20 });
});

test("rule 15: raw bodies are not wrapped", () => {
	const src = "[pre]\naaaa bbbb cccc dddd eeee\n[end]\n";
	is(src, src, { printWidth: 20 });
});

test("rule 15: idempotent", () => {
	const once = format("[div]\n  [p]\n    aaaa bbbb cccc dddd eeee ffff gggg\n  [end]\n[end]", { printWidth: 24 });
	assert.equal(format(once, { printWidth: 24 }), once);
});

test("rule 16: text on a tag's line is broken, nothing else moves", () => {
	const text = "ArcMoon is a template language that compiles to web pages. It has components, signals and a very small runtime.";
	const want = "[div]\n  [p]ArcMoon is a template language that compiles to web pages. It has components, signals and a\n    very small runtime.[end]\n[end]\n";
	is(`[div]\n  [p]${text}[end]\n[end]`, want);
	// components and inline tags too
	is(`[div]\n  [Card]${text}[end]\n[end]`, want.replace("[p]", "[Card]"));
	// inline tags inside stay whole
	is("[p]aaaa [b]bb cc dd ee ff gg[end] hh ii jj[end]", "[p]aaaa\n  [b]bb cc dd ee ff gg[end] hh\n  ii jj[end]\n", { printWidth: 30 });
	// a tag that is first on the line, nested
	is("[div][p]aaaa bbbb cccc dddd eeee[end][end]", "[div][p]aaaa bbbb cccc\n  dddd eeee[end][end]\n", { printWidth: 22 });
	// the tag itself is never broken by this rule
	const head = `[a = href: "${"x".repeat(60)}"]t[end]\n`;
	is(head, head, { printWidth: 20 });
});

test("rule 16: idempotent", () => {
	const src = "[div]\n  [p]aaaa bbbb cccc dddd eeee ffff gggg hhhh[end] iiii jjjj kkkk llll\n[end]\n";
	const once = format(src, { printWidth: 24 });
	assert.equal(format(once, { printWidth: 24 }), once);
});

test('rule 16 B: textLayout "block" moves text of block tags onto its own lines', () => {
	const block = { textLayout: "block", printWidth: 30 };
	is("[div]\n  [p]aaaa bbbb cccc dddd eeee ffff[end]\n[end]", "[div]\n  [p]\n    aaaa bbbb cccc dddd eeee\n    ffff\n  [end]\n[end]\n", block);
	// fits: stays
	is("[p]aaaa bbbb[end]", "[p]aaaa bbbb[end]\n", block);
	// inline tags and components are not block tags
	is("[b]aaaa bbbb cccc dddd eeee ffff[end]", "[b]aaaa bbbb cccc dddd eeee\n  ffff[end]\n", block);
	is("[Card]aaaa bbbb cccc dddd eeee ffff[end]", "[Card]aaaa bbbb cccc dddd eeee\n  ffff[end]\n", block);
	// the default does not move anything
	is("[p]aaaa bbbb cccc dddd eeee ffff[end]", "[p]aaaa bbbb cccc dddd eeee\n  ffff[end]\n", { printWidth: 30 });
	// text already on its own lines, and comments, stay as they are
	is("[p]\n  aaaa\n[end]", "[p]\n  aaaa\n[end]\n", block);
	is("[p]# a long comment that is long enough to pass the width\n[end]", "[p] # a long comment that is long enough to pass the width\n[end]\n", block);
	// nested block tags, [end] named, a [pre] is never moved
	is("[ul][li]aaaa bbbb cccc dddd eeee ffff[end][end]", "[ul]\n  [li]\n    aaaa bbbb cccc dddd eeee\n    ffff\n  [end]\n[end]\n", block);
	is("[pre]aaaa bbbb cccc dddd eeee ffff[end]", "[pre]aaaa bbbb cccc dddd eeee ffff[end]\n", block);
	const named = format("[p]aaaa bbbb cccc dddd eeee ffff[end]", { ...block, endTag: "named" });
	assert.equal(named, "[p]\n  aaaa bbbb cccc dddd eeee\n  ffff\n[end:p]\n");
	assert.equal(format(named, { ...block, endTag: "named" }), named);
});

test('rule 16 B: the page stays the same', async () => {
	const src = "[div]\n  [p]Hello [b]bold[end] text that is long enough to need moving onto lines of its own, yes it is.[end]\n[end]\n";
	const out = await formatFull(src, { textLayout: "block", printWidth: 40 });
	assert.notEqual(out, src);
	assert.equal(await page(out), await page(src));
});

test("wrapping continues after a tag that stays on several lines", () => {
	const src = `[Text]Open [Link\n  = text: "http://localhost:3000",\n    href: "http://localhost:3000" !] in your browser. ArcMoon compiles each page when you open it, and every open page reloads.[end]`;
	const out = format(src, { printWidth: 60 });
	assert.equal(out, `[Text]Open [Link\n  = text: "http://localhost:3000",\n    href: "http://localhost:3000" !] in your browser.\n  ArcMoon compiles each page when you open it, and every\n  open page reloads.[end]\n`);
	assert.equal(format(out, { printWidth: 60 }), out);
});

test("blockTags: your own components count as block tags for textLayout block", () => {
	const src = "[Text]aaaa bbbb cccc dddd eeee ffff[end]";
	is(src, "[Text]aaaa bbbb cccc dddd eeee\n  ffff[end]\n", { textLayout: "block", printWidth: 30 });
	is(src, "[Text]\n  aaaa bbbb cccc dddd eeee\n  ffff\n[end]\n", { textLayout: "block", printWidth: 30, blockTags: ["Text"] });
	is("[Text]\n  one\n  [Item]x[end]\n  two\n[end]", "[Text]\n  one\n  [Item]x[end]\n  two\n[end]\n", { textFill: true, blockTags: ["Item"] });
});

test("the line before a tag that continues below is wrapped too", () => {
	const src = `[Text]Open the page and read the docs. See [Link\n  = text: "Installation",\n    href: "installation.html" !].[end]`;
	const out = format(src, { printWidth: 20 });
	assert.ok(out.split("\n").every((l) => l.length <= 20 || /^ *(= |href|text)/.test(l) || l.includes("[Link") && l.length <= 25), out);
	assert.match(out, /^\[Text\]Open the page\n/);
	assert.equal(format(out, { printWidth: 20 }), out);
});
