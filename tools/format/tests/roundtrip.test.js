import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { scan, FormatError } from "../src/scan.js";
import { parse, print } from "../src/tree.js";
import lexer from "../../../core/lexer.js";
import parser from "../../../core/parser.js";

const root = join(import.meta.dirname, "../../..");
const SKIP = new Set(["node_modules", "dist", ".git"]);

function find(dir, out = []) {
	for (const name of readdirSync(dir)) {
		if (SKIP.has(name)) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) find(path, out);
		else if (name.endsWith(".arcm")) out.push(path);
	}
	return out;
}

const files = find(root);

test("every .arcm file in the repo prints back exactly", () => {
	assert.ok(files.length > 100);
	const bad = [];
	let skipped = 0;
	for (const file of files) {
		const source = readFileSync(file, "utf8");
		// files ArcMoon itself refuses are not our concern
		try {
			parser(lexer(source, file));
		} catch {
			skipped++;
			continue;
		}
		const tokens = scan(source);
		if (tokens.map((t) => t.raw).join("") !== source) bad.push(`${file}: tokens`);
		else if (print(parse(source)) !== source) bad.push(`${file}: tree`);
	}
	assert.deepEqual(bad, []);
	console.log(`checked ${files.length - skipped} files, skipped ${skipped}`);
});

const same = (source) => assert.equal(print(parse(source)), source);

test("small samples", () => {
	same("");
	same("\n");
	same("[div = class: 'a' ,  id : \"b\"  ]\n  hi # c\n[end:div]");
	same("[img = src: \"a.png\" !]");
	same("[p]a \\# b \\[ c[end]\n\n\n");
	same("[style]\n  .a { color: red } #id { x: ${ y }$ }\n[end]");
	same("[pre = arcm-raw: true]\n  [div] ${ not code }$ \\[end]\n[end]");
	same("[a = ### c ### href: \"x\" # d\n]t[end]");
	same("${ const s = `a ${ `b ${ 1 }` }`; /* c */ }$ runtime ${ x / 2 }$");
	same("\r\n[p]\r\nx\r\n[end]\r\n");
});

test("broken source throws with a position", () => {
	const cases = {
		"[div]": "missing [end]",
		"[end]": "no open block",
		"[a][end:b]": "does not match",
		"[a = href: \"x]": "not closed",
		"${ x": "not closed",
		"### x": "not closed",
		"[a = x: y]t[end]": "unquoted",
		"[a = x: 1,]t[end]": "before ]"
	};
	for (const [source, text] of Object.entries(cases)) {
		assert.throws(() => parse(source), (e) => e instanceof FormatError && e.message.includes(text) && e.position.line >= 0, source);
	}
});

test("header props are read", () => {
	const { children } = parse("[a = 1, href: \"x\", on: ${ f }$ !]");
	const h = children[0].header;
	assert.equal(h.name, "a");
	assert.equal(h.selfClosing, true);
	assert.deepEqual(h.props.map((p) => [p.key?.raw ?? null, p.value.type]), [[null, "number"], ["href", "string"], ["on", "logic"]]);
});
