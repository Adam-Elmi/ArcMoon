// ###################
// ArcMigrate: the conversion, and what the command does around it
// Run: node --test tests
// ###################

import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { htmlToArcMoon, migrateHtmlDirectory } from "../index.js";

const run = promisify(execFile);
const cli = new URL("../cli.js", import.meta.url).pathname;
const arcmigrate = (...args) => run("node", [cli, ...args]).then(
	({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
	(error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr })
);

const project = async (files) => {
	const dir = await mkdtemp(path.join(tmpdir(), "arcmigrate-"));
	for (const [name, text] of Object.entries(files)) {
		await mkdir(path.dirname(path.join(dir, "old", name)), { recursive: true });
		await writeFile(path.join(dir, "old", name), text);
	}
	return { dir, old: path.join(dir, "old"), out: path.join(dir, "new"), done: () => rm(dir, { recursive: true, force: true }) };
};

test("comments become ### comments, in the same place", () => {
	const out = htmlToArcMoon("<!doctype html><html><body><!-- the header --><p>Hi <!-- inline --> there</p></body></html>");
	assert.match(out, /### the header ###/);
	assert.match(out, /\[p\]Hi ### inline ### there\[end\]/);
});

test("conditional comments and comments that can't be written with ### stay raw HTML", () => {
	const out = htmlToArcMoon("<!doctype html><html><head><!--[if IE]><b>x</b><![endif]--></head><body><!-- has ### inside --><!--#start--></body></html>");
	assert.equal([...out.matchAll(/\{ raw: /g)].length, 3);
	assert.ok(!out.includes("###if"));
});

test("text that ArcMoon would read as code is escaped", () => {
	assert.match(htmlToArcMoon("<!doctype html><html><body><p>[USD] # one ${ two }</p></body></html>"), /\\\[USD] \\# one \\\$\{ two }/);
});

test("a missing doctype is named, not reported as a parse problem", async () => {
	const p = await project({ "index.html": "<p>a</p>" });
	const warnings = [];
	await migrateHtmlDirectory(p.old, p.out, { onWarning: (m) => warnings.push(m) });
	assert.deepEqual(warnings, ["index.html: no <!doctype html>, so <html>, <head> and <body> are added"]);
	await p.done();
});

test("node_modules and dot-folders are skipped; --include brings one back", async () => {
	const p = await project({ "index.html": "<!doctype html><html><body>x</body></html>", "node_modules/a/i.js": "1", ".git/HEAD": "ref", ".htaccess": "x", "css/s.css": "a{}" });
	const result = await migrateHtmlDirectory(p.old, p.out);
	assert.deepEqual(result.skipped.sort(), [".git", "node_modules"]);
	assert.ok(existsSync(path.join(p.out, ".htaccess")), "dot files are copied");
	assert.ok(!existsSync(path.join(p.out, "node_modules")));
	await rm(p.out, { recursive: true });
	await migrateHtmlDirectory(p.old, p.out, { include: ["node_modules"] });
	assert.ok(existsSync(path.join(p.out, "node_modules/a/i.js")));
	assert.ok(!existsSync(path.join(p.out, ".git")));
	await p.done();
});

test("a folder that already has files is refused without force", async () => {
	const p = await project({ "index.html": "<!doctype html><html><body>x</body></html>" });
	await migrateHtmlDirectory(p.old, p.out);
	await writeFile(path.join(p.out, "index.arcm"), "my edit");
	await assert.rejects(migrateHtmlDirectory(p.old, p.out), /not empty/);
	assert.equal(await readFile(path.join(p.out, "index.arcm"), "utf8"), "my edit");
	await migrateHtmlDirectory(p.old, p.out, { force: true });
	assert.notEqual(await readFile(path.join(p.out, "index.arcm"), "utf8"), "my edit");
	await p.done();
});

test("--dry-run lists the work and writes nothing", async () => {
	const p = await project({ "index.html": "<!doctype html><html><body>x</body></html>", "a.css": "a{}" });
	const { code, stdout } = await arcmigrate(p.old, p.out, "--dry-run");
	assert.equal(code, 0);
	assert.match(stdout, /convert {2}index\.html -> index\.arcm/);
	assert.match(stdout, /copy {5}a\.css/);
	assert.match(stdout, /Would convert 1 HTML file and copy 1 other file/);
	assert.ok(!existsSync(p.out));
	await p.done();
});

test("a dry run fails the same way a real run would", async () => {
	const p = await project({ "index.html": "<!doctype html><html><body>x</body></html>" });
	await mkdir(p.out);
	await writeFile(path.join(p.out, "x"), "1");
	assert.equal((await arcmigrate(p.old, p.out, "--dry-run")).code, 1);
	await p.done();
});

test("--version, --help, and usage mistakes", async () => {
	const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
	assert.equal((await arcmigrate("--version")).stdout.trim(), version);
	assert.equal((await arcmigrate("-v")).stdout.trim(), version);
	assert.match((await arcmigrate("--help")).stdout, /--dry-run/);
	for (const args of [[], ["one"], ["a", "b", "c"], ["a", "b", "--bogus"], ["a", "b", "--include"]]) {
		const r = await arcmigrate(...args);
		assert.equal(r.code, 2, args.join(" "));
		assert.match(r.stderr, /Usage: arcmigrate/);
	}
});

test("errors are sentences, not system errors", async () => {
	const p = await project({ "index.html": "<p>x</p>", "a.html": "<p>1</p>", "a.htm": "<p>2</p>" });
	assert.match((await arcmigrate(path.join(p.dir, "nope"), p.out)).stderr, /Folder not found/);
	assert.match((await arcmigrate(path.join(p.old, "index.html"), p.out)).stderr, /Input is not a folder/);
	assert.match((await arcmigrate(p.old, path.join(p.old, "inside"))).stderr, /outside the input folder/);
	assert.match((await arcmigrate(p.old, p.out)).stderr, /Multiple HTML files map to the same ArcMoon file: a\.arcm/);
	assert.deepEqual((await readdir(p.dir)).sort(), ["new", "old"]);
	await p.done();
});
