import { test } from "node:test";
import assert from "node:assert/strict";
import { format, formatLayout } from "../src/format.js";
import { page } from "./helpers.js";

const fill = { textFill: true };
const is = (before, after, options = {}) => assert.equal(formatLayout(before, { ...fill, ...options }).text, after);

test("textFill: lines of text are joined and wrapped again", () => {
	is("[p]\n  one\n  two\n  three\n[end]", "[p]\n  one two three\n[end]\n");
	is("[p]one\ntwo\nthree[end]", "[p]one two three[end]\n");
	is("[p]\naaaa\nbbbb\ncccc\ndddd\neeee\n[end]", "[p]\n  aaaa bbbb cccc\n  dddd eeee\n[end]\n", { printWidth: 20 });
	// off by default: lines stay
	assert.equal(formatLayout("[p]\n  one\n  two\n[end]").text, "[p]\n  one\n  two\n[end]\n");
});

test("textFill: a paragraph ends at a blank line, a comment, a block tag or an opening tag", () => {
	is("[div]\n  one\n  two\n\n  three\n  four\n[end]", "[div]\n  one two\n\n  three four\n[end]\n");
	is("[div]\n  one\n  # note\n  two\n[end]", "[div]\n  one\n  # note\n  two\n[end]\n");
	is("[div]\n  one\n  [p]x[end]\n  two\n[end]", "[div]\n  one\n  [p]x[end]\n  two\n[end]\n");
	is("[div]\n  one\n  [Card]x[end]\n  two\n[end]", "[div]\n  one\n  [Card]x[end]\n  two\n[end]\n");
	is("[p]\n  one # tail\n  two\n[end]", "[p]\n  one # tail\n  two\n[end]\n");
});

test("textFill: inline tags and self-closing tags are part of the text", () => {
	is("[p]\n  one\n  [b]two[end]\n  three\n  [hl = text: \"x\" !]\n  four\n[end]", "[p]\n  one [b]two[end] three [hl = text: \"x\" !] four\n[end]\n");
	is("[p]\n  ${ a }$\n  text\n[end]", "[p]\n  ${ a }$ text\n[end]\n");
});

test("textFill: raw bodies are not touched", () => {
	const src = "[pre]\n  one\n  two\n[end]\n";
	is(src, src);
});

test("textFill: repairs text split to one word per line", () => {
	const src = "[List]\n    [Item][hl = text: \"a b\" !]:\n        close\n        and\n        reopen\n        your\n        terminal.\n        [hl = text: \"PATH\" !].\n        Use\n        the\n        project.[end:Item]\n[end:List]\n";
	const out = formatLayout(src, { ...fill, tabWidth: 4 }).text;
	assert.equal(out, "[List]\n    [Item][hl = text: \"a b\" !]: close and reopen your terminal. [hl = text: \"PATH\" !]. Use the\n        project.[end:Item]\n[end:List]\n");
	assert.equal(formatLayout(out, { ...fill, tabWidth: 4 }).text, out);
});

test("textFill: idempotent, and the page is the same", async () => {
	const words = Array.from({ length: 60 }, (_, i) => `word${i}`);
	const src = `[div]\n  [p]\n${words.map((w) => `    ${w}`).join("\n")}\n  [end]\n[end]\n`;
	const once = await format(src, fill);
	assert.equal(await format(once, fill), once);
	assert.ok(once.split("\n").length < 15 && once.split("\n").every((l) => l.length <= 100));
	assert.equal(await page(src), await page(once));
	const block = { ...fill, textLayout: "block", printWidth: 40 };
	const b = await format(src, block);
	assert.equal(await format(b, block), b);
	assert.equal(await page(src), await page(b));
});

test("textFill: two tags or code blocks on neighbouring lines are not joined", () => {
	const tags = "[div]\n  [Code = lang: \"js\" !]\n  [Code = lang: \"css\" !]\n[end]\n";
	is(tags, tags);
	const code = "[div]\n  ${ a }$\n  ${ b }$\n[end]\n";
	is(code, code);
	const inlines = "[p]\n  [b]x[end]\n  [i]y[end]\n[end]\n";
	is(inlines, inlines);
	// text on one side is still joined
	is("[p]\n  [hl !]\n  text\n[end]", "[p]\n  [hl !] text\n[end]\n");
});
