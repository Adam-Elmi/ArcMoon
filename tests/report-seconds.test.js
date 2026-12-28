// ###################
// Times in the CLI are in seconds, with "s"
// ###################

import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { seconds } from "../cli/helpers/report.js";

const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const run = (cwd, args) => new Promise((resolve) => {
	const c = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, NO_COLOR: "1" } });
	let out = ""; c.stdout.on("data", (d) => out += d); c.stderr.on("data", (d) => out += d);
	c.on("close", (code) => resolve({ code, out }));
});

describe("seconds()", () => {
	it("one decimal and always an s", () => {
		expect(seconds(7000)).toBe("7.0 s");
		expect(seconds(6996)).toBe("7.0 s");
		expect(seconds(221)).toBe("0.2 s");
		expect(seconds(1500)).toBe("1.5 s");
		expect(seconds(65000)).toBe("65.0 s");
	});
	it("anything shorter than 0.05 s is <0.1 s, never 0.0 s", () => {
		expect(seconds(0)).toBe("<0.1 s");
		expect(seconds(12)).toBe("<0.1 s");
		expect(seconds(49)).toBe("<0.1 s");
		expect(seconds(50)).toBe("0.1 s");
	});
});

describe("the commands print seconds", () => {
	let dir;
	afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
	it("build and check", async () => {
		dir = await mkdtemp(join(tmpdir(), "arcmoon-secs-"));
		await mkdir(join(dir, "pages"));
		await writeFile(join(dir, "pages", "index.arcm"), "[h1]Home[end]\n");
		const build = await run(dir, ["build", "pages"]);
		expect(build.code).toBe(0);
		expect(build.out).toMatch(/^ {2}(<0\.1|\d+\.\d) s$/m);
		expect(build.out).not.toMatch(/\d+ ms/);
		const check = await run(dir, ["check", "--source", "pages"]);
		expect(check.out).toMatch(/no problems {2}(<0\.1|\d+\.\d) s/);
		expect(check.out).not.toMatch(/\d+ ms/);
	});
});
