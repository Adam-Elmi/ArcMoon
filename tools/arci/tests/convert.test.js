// ###################
// Arci: one SVG to one .arcm (arci convert and convertSvgFile)
// Run: node --test tests
// ###################

import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { convertSvgFile, svgToArcMoon } from "../index.js";

const run = promisify(execFile);
const cli = new URL("../cli.js", import.meta.url).pathname;
const arci = (cwd, ...args) => run("node", [cli, ...args], { cwd }).then(
	({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
	(error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr })
);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12"/></svg>';
const dir = async () => {
	const d = await mkdtemp(path.join(tmpdir(), "arci-"));
	await writeFile(path.join(d, "logo.svg"), SVG);
	return { d, done: () => rm(d, { recursive: true, force: true }) };
};

test("one file becomes a .arcm next to it, with width and height as props", async () => {
	const t = await dir();
	const result = await arci(t.d, "convert", "logo.svg");
	assert.equal(result.code, 0);
	assert.match(result.stdout, /Wrote logo\.arcm/);
	assert.match(result.stdout, /\[import = Logo: "\.\/logo\.arcm" !\]/);
	const text = await readFile(path.join(t.d, "logo.arcm"), "utf8");
	assert.equal(text, svgToArcMoon(SVG));
	assert.match(text, /width = "32", height = "32"/);
	await t.done();
});

test("it will not replace a file without --force", async () => {
	const t = await dir();
	await arci(t.d, "convert", "logo.svg");
	await writeFile(path.join(t.d, "logo.arcm"), "my edit");
	const again = await arci(t.d, "convert", "logo.svg");
	assert.equal(again.code, 1);
	assert.match(again.stderr, /already exists: logo\.arcm\. Use --force/);
	assert.equal(await readFile(path.join(t.d, "logo.arcm"), "utf8"), "my edit");
	assert.equal((await arci(t.d, "convert", "logo.svg", "--force")).code, 0);
	assert.notEqual(await readFile(path.join(t.d, "logo.arcm"), "utf8"), "my edit");
	await t.done();
});

test("--out chooses the file and makes its folder", async () => {
	const t = await dir();
	assert.equal((await arci(t.d, "convert", "logo.svg", "--out", "icons/mark.arcm")).code, 0);
	assert.ok(existsSync(path.join(t.d, "icons/mark.arcm")));
	assert.ok(!existsSync(path.join(t.d, "logo.arcm")));
	await t.done();
});

test("SVG from stdin is printed, and a bad SVG is an error", async () => {
	const t = await dir();
	const feed = (text) => new Promise((resolve) => {
		const child = spawn("node", [cli, "convert", "-"], { cwd: t.d });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (d) => (stdout += d));
		child.stderr.on("data", (d) => (stderr += d));
		child.on("close", (code) => resolve({ code, stdout, stderr }));
		child.stdin.end(text);
	});
	const good = await feed(SVG);
	assert.equal(good.code, 0);
	assert.equal(good.stdout, svgToArcMoon(SVG));
	const bad = await feed("<svg><g></svg>");
	assert.equal(bad.code, 1);
	assert.match(bad.stderr, /unexpected close tag/);
	await t.done();
});

test("mistakes are sentences, and usage mistakes exit with 2", async () => {
	const t = await dir();
	await mkdir(path.join(t.d, "sub"));
	assert.match((await arci(t.d, "convert", "nope.svg")).stderr, /File not found: nope\.svg/);
	assert.match((await arci(t.d, "convert", "sub")).stderr, /is a folder\. To convert a package of icons, use: arci build/);
	assert.match((await arci(t.d, "convert", "logo.svg", "--out", "logo.svg")).stderr, /would replace the SVG itself/);
	for (const args of [["convert"], ["convert", "a.svg", "b.svg"], ["convert", "logo.svg", "--bogus"], ["convert", "logo.svg", "--out"]]) {
		const r = await arci(t.d, ...args);
		assert.equal(r.code, 2, args.join(" "));
	}
	await t.done();
});

test("convertSvgFile gives the component name from the file name", async () => {
	const t = await dir();
	await writeFile(path.join(t.d, "arrow-left.svg"), SVG);
	const result = await convertSvgFile({ input: "arrow-left.svg", cwd: t.d });
	assert.equal(result.name, "ArrowLeft");
	assert.equal(path.basename(result.to), "arrow-left.arcm");
	await t.done();
});
