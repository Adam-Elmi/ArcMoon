import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.js";

const bin = join(import.meta.dirname, "../bin/arcmoon-format.js");

async function cli(argv, { cwd, stdin = "" } = {}) {
	let stdout = "";
	let stderr = "";
	const code = await run(argv, { stdout: (s) => (stdout += s), stderr: (s) => (stderr += s), readStdin: async () => stdin, cwd });
	return { code, stdout, stderr };
}

function project(files) {
	const dir = mkdtempSync(join(tmpdir(), "arcm-format-cli-"));
	for (const [name, text] of Object.entries(files)) {
		const path = join(dir, name);
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, text);
	}
	return dir;
}
const read = (dir, name) => readFileSync(join(dir, name), "utf8");
const done = (dir) => rmSync(dir, { recursive: true, force: true });

const MESSY = "[div]\nx   \n[end]\n";
const CLEAN = "[div]\n  x\n[end]\n";

test("prints one file", async () => {
	const dir = project({ "a.arcm": MESSY });
	try {
		const r = await cli(["a.arcm"], { cwd: dir });
		assert.deepEqual([r.code, r.stdout, r.stderr], [0, CLEAN, ""]);
		assert.equal(read(dir, "a.arcm"), MESSY);
	} finally {
		done(dir);
	}
});

test("--write changes files and lists them", async () => {
	const dir = project({ "a.arcm": MESSY, "b.arcm": CLEAN, "sub/c.arcm": MESSY });
	try {
		const r = await cli(["--write", "."], { cwd: dir });
		assert.equal(r.code, 0);
		assert.match(r.stdout, /a\.arcm\n/);
		assert.match(r.stdout, /Formatted 2 of 3 files\./);
		assert.equal(read(dir, "a.arcm"), CLEAN);
		assert.equal(read(dir, "sub/c.arcm"), CLEAN);
		const again = await cli(["-w", "."], { cwd: dir });
		assert.match(again.stdout, /Formatted 0 of 3 files\./);
	} finally {
		done(dir);
	}
});

test("--check exits 1 and changes nothing", async () => {
	const dir = project({ "a.arcm": MESSY, "b.arcm": CLEAN });
	try {
		const r = await cli(["--check", "."], { cwd: dir });
		assert.equal(r.code, 1);
		assert.match(r.stderr, /^a\.arcm\n1 file needs formatting\. Run with --write to fix\.\n$/);
		assert.equal(read(dir, "a.arcm"), MESSY);
		const ok = await cli(["-c", "b.arcm"], { cwd: dir });
		assert.deepEqual([ok.code, ok.stdout], [0, "All files are formatted.\n"]);
	} finally {
		done(dir);
	}
});

test("folders skip node_modules, dist and dot-folders; only .arcm files", async () => {
	const dir = project({ "a.arcm": MESSY, "node_modules/x/n.arcm": MESSY, "dist/d.arcm": MESSY, ".hidden/h.arcm": MESSY, ".arcmoon/m.arcm": MESSY, "notes.txt": "x  " });
	try {
		const r = await cli(["--check", "."], { cwd: dir });
		assert.equal(r.code, 1);
		assert.match(r.stderr, /^a\.arcm\n1 file needs/);
		const explicit = await cli(["--check", "dist/d.arcm"], { cwd: dir });
		assert.equal(explicit.code, 1);
	} finally {
		done(dir);
	}
});

test("# arcmoon-format-ignore-file skips a file", async () => {
	const dir = project({ "a.arcm": `# arcmoon-format-ignore-file\n${MESSY}`, "b.arcm": MESSY });
	try {
		const r = await cli(["--write", "."], { cwd: dir });
		assert.match(r.stdout, /Formatted 1 of 1 files\./);
		assert.equal(read(dir, "a.arcm"), `# arcmoon-format-ignore-file\n${MESSY}`);
		const printed = await cli(["a.arcm"], { cwd: dir });
		assert.equal(printed.stdout, `# arcmoon-format-ignore-file\n${MESSY}`);
	} finally {
		done(dir);
	}
});

test("a file that cannot be read is reported and left alone; others still formatted", async () => {
	const dir = project({ "bad.arcm": "[div]\nx\n", "good.arcm": MESSY });
	try {
		const r = await cli(["--write", "."], { cwd: dir });
		assert.equal(r.code, 2);
		assert.match(r.stderr, /bad\.arcm:1:1  \[div\] is missing \[end\]/);
		assert.equal(read(dir, "bad.arcm"), "[div]\nx\n");
		assert.equal(read(dir, "good.arcm"), CLEAN);
	} finally {
		done(dir);
	}
});

test("config file is found per folder; --config overrides", async () => {
	const dir = project({ ".arcmoon-format.json": JSON.stringify({ tabWidth: 4 }), "a.arcm": MESSY, "sub/.arcmoon-format.json": JSON.stringify({ useTabs: true }), "sub/b.arcm": MESSY, "other.json": JSON.stringify({ tabWidth: 3 }) });
	try {
		assert.equal((await cli(["a.arcm"], { cwd: dir })).stdout, "[div]\n    x\n[end]\n");
		assert.equal((await cli(["sub/b.arcm"], { cwd: dir })).stdout, "[div]\n\tx\n[end]\n");
		assert.equal((await cli(["--config", "other.json", "a.arcm"], { cwd: dir })).stdout, "[div]\n   x\n[end]\n");
		assert.equal((await cli(["--config=other.json", "a.arcm"], { cwd: dir })).stdout, "[div]\n   x\n[end]\n");
	} finally {
		done(dir);
	}
});

test("a bad config is an error (exit 2)", async () => {
	const dir = project({ ".arcmoon-format.json": JSON.stringify({ tabwidth: 4 }), "a.arcm": MESSY });
	try {
		const r = await cli(["a.arcm"], { cwd: dir });
		assert.equal(r.code, 2);
		assert.match(r.stderr, /unknown option "tabwidth"/);
		assert.equal(r.stdout, "");
	} finally {
		done(dir);
	}
});

test("--stdin and --stdin-filepath", async () => {
	const dir = project({ ".arcmoon-format.json": JSON.stringify({ tabWidth: 4 }) });
	try {
		// without a file name, the config of the current folder is used
		assert.equal((await cli(["--stdin"], { cwd: dir, stdin: MESSY })).stdout, "[div]\n    x\n[end]\n");
		assert.equal((await cli(["--stdin", "--stdin-filepath", "x.arcm"], { cwd: dir, stdin: MESSY })).stdout, "[div]\n    x\n[end]\n");
		assert.equal((await cli(["--stdin", "--check"], { cwd: dir, stdin: MESSY })).code, 1);
		assert.equal((await cli(["--stdin", "--check"], { cwd: dir, stdin: "[div]\n    x\n[end]\n" })).code, 0);
		const bad = await cli(["--stdin", "--stdin-filepath", "x.arcm"], { cwd: dir, stdin: "[div]" });
		assert.equal(bad.code, 2);
		assert.match(bad.stderr, /^x\.arcm:1:1/);
	} finally {
		done(dir);
	}
});

test("warnings go to stderr and do not fail", async () => {
	const dir = project({ "a.arcm": "[div]\n# arcmoon-format-ignore\ntext\n[end]\n" });
	try {
		const r = await cli(["a.arcm"], { cwd: dir });
		assert.equal(r.code, 0);
		assert.match(r.stderr, /a\.arcm:2:1  warning: arcmoon-format-ignore has nothing to skip/);
		assert.match(r.stdout, /\[div\]/);
	} finally {
		done(dir);
	}
});

test("bad usage exits 2", async () => {
	const cases = [
		[[], /no files given/],
		[["--nope", "a"], /unknown option --nope/],
		[["-w", "-c", "a"], /not both/],
		[["--stdin", "a.arcm"], /takes no file paths/],
		[["--stdin", "-w"], /cannot be used/],
		[["--stdin-filepath", "x"], /needs --stdin/],
		[["--config"], /needs a value/],
		[["missing.arcm"], /no such file or folder/],
		[["--write=1", "a"], /takes no value/]
	];
	const dir = project({ "a.arcm": MESSY, "b.arcm": MESSY });
	try {
		for (const [argv, pattern] of cases) {
			const r = await cli(argv, { cwd: dir });
			assert.equal(r.code, 2, argv.join(" "));
			assert.match(r.stderr, pattern, argv.join(" "));
		}
		const two = await cli(["a.arcm", "b.arcm"], { cwd: dir });
		assert.equal(two.code, 2);
		assert.match(two.stderr, /give one file to print/);
		const empty = project({});
		try {
			assert.match((await cli(["--check", "."], { cwd: empty })).stderr, /no \.arcm files found/);
		} finally {
			done(empty);
		}
	} finally {
		done(dir);
	}
});

test("help and version", async () => {
	const help = await cli(["-h"], {});
	assert.equal(help.code, 0);
	assert.match(help.stdout, /^Usage: arcmoon-format/);
	assert.ok(help.stdout.split("\n").length < 25);
	assert.match((await cli(["--version"], {})).stdout, /^\d+\.\d+\.\d+\n$/);
});

test("the program itself: stdin, exit codes", () => {
	// an empty folder of its own: a .arcmoon-format.json in a folder above the repo must not change the result
	const cwd = mkdtempSync(join(tmpdir(), "arcmoon-format-cli-"));
	try {
		const ok = spawnSync("node", [bin, "--stdin"], { input: MESSY, encoding: "utf8", cwd });
		assert.deepEqual([ok.status, ok.stdout], [0, CLEAN]);
		const check = spawnSync("node", [bin, "--stdin", "--check"], { input: MESSY, encoding: "utf8", cwd });
		assert.equal(check.status, 1);
		const bad = spawnSync("node", [bin, "--bogus"], { encoding: "utf8", cwd });
		assert.equal(bad.status, 2);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});
