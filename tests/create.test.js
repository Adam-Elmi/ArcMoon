// ###################
// arcmoon create: the flags, every question with scripted answers, and the real command
// ###################

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, chmod, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseCreateArgs, createProject } from "../cli/commands/create.js";

const exec = promisify(execFile);
const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const strip = (t) => t.replace(/\x1b\[[0-9;]*m/g, "");

let dir;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-createcmd-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const exists = (p) => stat(p).then(() => true, () => false);

describe("parseCreateArgs", () => {
	const base = { dir: null, template: null, site: null, git: null, install: false, yes: false };
	it("reads every option, in both forms", () => {
		expect(parseCreateArgs([])).toEqual(base);
		expect(parseCreateArgs(["my-site"])).toEqual({ ...base, dir: "my-site" });
		expect(parseCreateArgs(["--template", "site", "my-site", "--site", "https://a.test", "--git", "--install", "-y"])).toEqual({ dir: "my-site", template: "site", site: "https://a.test", git: true, install: true, yes: true });
		expect(parseCreateArgs(["--template=starter", "--site=https://a.test", "--no-git", "--yes"])).toMatchObject({ template: "starter", site: "https://a.test", git: false, yes: true });
		expect(parseCreateArgs(["x", "--site", ""]).site).toBe("");
	});

	it.each([
		[["--template"], /missing value after --template/],
		[["--template", "--git"], /missing value after --template/],
		[["--site"], /missing value after --site/],
		[["--template", "blog"], /unknown template "blog"; choose starter or site/],
		[["--template=__proto__"], /unknown template/],
		[["--site", "example.com"], /site is not a full URL/],
		[["--site=ftp://x.test"], /must start with http/],
		[["--fast"], /unknown option for create: --fast/],
		[["a", "b"], /pass only one folder/]
	])("%j is an error", (args, message) => expect(() => parseCreateArgs(args)).toThrow(message));
});

// a scripted terminal: answers in order (null is Ctrl-D), every question and line of output recorded, commands recorded
const session = (answers, { commands: custom = {} } = {}) => {
	const commands = { "git rev-parse": "fail", ...custom }; // by default the folder is not inside a repository
	const queue = [...answers];
	const log = { asked: [], printed: [], ran: [] };
	const io = {
		ask: vi.fn(async (q) => {
			log.asked.push(strip(q));
			return queue.length ? queue.shift() : "";
		}),
		print: (t) => log.printed.push(strip(t)),
		command: vi.fn(async (file, args, cwd) => {
			log.ran.push([file, ...args].join(" "));
			const behave = commands[`${file} ${args[0]}`] ?? commands[file];
			if (behave === "fail") throw Object.assign(new Error(`${file} failed`), { stderr: `${file}: it broke\nmore` });
			return { stdout: "" };
		})
	};
	return { io, log };
};
const noAsk = () => {
	const s = session([]);
	delete s.io.ask;
	return s;
};
const opts = (o = {}) => ({ dir: null, template: null, site: null, git: null, install: false, yes: false, ...o });

describe("createProject: with flags, no questions", () => {
	it("creates the project, lists the files, and says what to do next", async () => {
		const { io, log } = noAsk();
		const result = await createProject(opts({ dir: "demo", template: "site", site: "https://demo.test" }), io, dir);
		expect(result).toMatchObject({ name: "demo", template: "site" });
		expect(result.files).toContain("pages/about.arcm");
		expect(JSON.parse(await readFile(join(dir, "demo/package.json"), "utf8")).name).toBe("demo");
		expect(await readFile(join(dir, "demo/arcmoon.config.js"), "utf8")).toContain(`site: "https://demo.test"`);
		const out = log.printed.join("\n").replaceAll("\\", "/"); // a Windows path has \
		expect(out).toContain("+ demo/pages/index.arcm");
		expect(out).toContain("✓ Created demo (site template, 8 files)");
		expect(out).toMatch(/Next:\n {2}cd demo\n {2}npm install {3}\(not needed if arcmoon is installed globally\)\n {2}npm run dev/);
		expect(log.ran).toEqual([]); // no git, no npm
	});

	it("defaults to the starter template", async () => {
		const { io } = noAsk();
		expect((await createProject(opts({ dir: "x" }), io, dir)).template).toBe("starter");
	});

	it("no folder and no terminal is an error; --yes uses the default folder", async () => {
		await expect(createProject(opts(), noAsk().io, dir)).rejects.toThrow(/missing folder: arcmoon create <folder>/);
		const { io } = noAsk();
		const r = await createProject(opts({ yes: true }), io, dir);
		expect(r.name).toBe("my-arcmoon-site");
		expect(await exists(join(dir, "my-arcmoon-site/package.json"))).toBe(true);
	});

	it("a folder that isn't empty stops it, and nothing is changed", async () => {
		await mkdir(join(dir, "taken"));
		await writeFile(join(dir, "taken/mine.txt"), "MINE");
		await expect(createProject(opts({ dir: "taken" }), noAsk().io, dir)).rejects.toThrow(/"taken" is not empty \(1 item, like mine\.txt\)/);
		expect(await readdir(join(dir, "taken"))).toEqual(["mine.txt"]);
	});

	it("the name comes from the folder, made safe", async () => {
		const { io } = noAsk();
		const r = await createProject(opts({ dir: "sub/My Cool Site!" }), io, dir);
		expect(r.name).toBe("my-cool-site");
		expect(await exists(join(dir, "sub/My Cool Site!/package.json"))).toBe(true);
	});

	it("'.' is the current folder, and no cd line is printed", async () => {
		await mkdir(join(dir, "empty-one"));
		const { io, log } = noAsk();
		const r = await createProject(opts({ dir: "." }), io, join(dir, "empty-one"));
		expect(r.name).toBe("empty-one");
		expect(log.printed.join("\n")).not.toContain("cd ");
		expect(await exists(join(dir, "empty-one/package.json"))).toBe(true);
	});
});

describe("createProject: the questions", () => {
	it("asks for the folder, the template and the address, and takes what is typed", async () => {
		const { io, log } = session(["shop", "2", "https://shop.test/", "n"]);
		const r = await createProject(opts(), io, dir);
		expect(r).toMatchObject({ name: "shop", template: "site" });
		expect(log.asked).toEqual([
			"Where should the project go? (my-arcmoon-site) ",
			"Which one? (1) ",
			"Public address, for sitemap.xml and robots.txt (Enter to skip) ",
			"Run git init? [Y/n] "
		]);
		expect(await readFile(join(dir, "shop/arcmoon.config.js"), "utf8")).toContain(`site: "https://shop.test"`);
		expect(log.printed.join("\n")).toMatch(/1\) starter {2}One page and one component[\s\S]*2\) site {2}A small multi-page site/);
	});

	it("Enter takes every default: my-arcmoon-site, starter, no address, and git init", async () => {
		const { io, log } = session(["", "", "", ""]);
		const r = await createProject(opts(), io, dir);
		expect(r).toMatchObject({ name: "my-arcmoon-site", template: "starter" });
		expect(await readFile(join(dir, "my-arcmoon-site/arcmoon.config.js"), "utf8")).not.toContain("site:");
		expect(log.ran).toEqual(["git --version", "git rev-parse --is-inside-work-tree", "git init -q"]);
	});

	it("the template can be a number or a name, in any case", async () => {
		for (const [typed, expected] of [["1", "starter"], ["2", "site"], ["SITE", "site"], [" Starter ", "starter"]]) {
			const { io } = session([`p-${expected}-${typed.trim().toLowerCase()}`, typed, "", "n"]);
			expect((await createProject(opts(), io, dir)).template).toBe(expected);
		}
	});

	it("asks again after a bad answer, and says why", async () => {
		await mkdir(join(dir, "taken"));
		await writeFile(join(dir, "taken/f"), "x");
		const { io, log } = session(["taken", "fresh", "7", "blog", "site", "nope", "ftp://x.test", "https://ok.test", "n"]);
		const r = await createProject(opts(), io, dir);
		expect(r).toMatchObject({ name: "fresh", template: "site" });
		const out = log.printed.join("\n");
		expect(out).toContain(`"taken" is not empty`);
		expect(out).toContain("type 1 to 2, or a name: starter, site");
		expect(out).toContain("site is not a full URL");
		expect(out).toContain("must start with http");
		expect(log.asked.filter((q) => q.startsWith("Where"))).toHaveLength(2);
		expect(log.asked.filter((q) => q.startsWith("Which"))).toHaveLength(3);
		expect(log.asked.filter((q) => q.startsWith("Public"))).toHaveLength(3);
	});

	it("only asks what it doesn't know", async () => {
		const { io, log } = session(["n"]);
		await createProject(opts({ dir: "a", template: "starter", site: "" }), io, dir);
		expect(log.asked).toEqual(["Run git init? [Y/n] "]);
		const second = session([]);
		await createProject(opts({ dir: "b", template: "site", site: "https://b.test", git: false }), second.io, dir);
		expect(second.io.ask).not.toHaveBeenCalled();
	});

	it("--yes asks nothing even at a terminal", async () => {
		const { io } = session([]);
		await createProject(opts({ yes: true, dir: "q" }), io, dir);
		expect(io.ask).not.toHaveBeenCalled();
	});

	it("a folder that can't be used stops before any other question", async () => {
		await mkdir(join(dir, "taken"));
		await writeFile(join(dir, "taken/f"), "x");
		const { io } = session([]);
		await expect(createProject(opts({ dir: "taken" }), io, dir)).rejects.toThrow(/not empty/);
		expect(io.ask).not.toHaveBeenCalled();
	});

	it("Ctrl-D at any question cancels, and nothing is created", async () => {
		for (const answers of [[null], ["gone", null], ["gone", "1", null], ["gone", "1", "", null]]) {
			const { io, log } = session(answers);
			expect(await createProject(opts(), io, dir)).toBeNull();
			expect(log.printed.at(-1)).toBe("Cancelled. Nothing was created.");
			expect(await exists(join(dir, "gone"))).toBe(false);
			expect(log.ran.filter((c) => c.startsWith("git init") || c.startsWith("npm"))).toEqual([]);
		}
	});
});

describe("createProject: git and npm", () => {
	it("git init is asked only when git exists and the folder isn't already in a repository", async () => {
		const noGit = session([""], { commands: { "git --version": "fail" } });
		await createProject(opts({ dir: "a", template: "starter", site: "" }), noGit.io, dir);
		expect(noGit.log.asked).toEqual([]);
		expect(noGit.log.ran).toEqual(["git --version"]);

		const insideRepo = session([""]);
		insideRepo.io.command = vi.fn(async (file, args) => {
			insideRepo.log.ran.push([file, ...args].join(" "));
			return { stdout: "true" }; // rev-parse succeeds: already inside a repository
		});
		await createProject(opts({ dir: "b", template: "starter", site: "" }), insideRepo.io, dir);
		expect(insideRepo.log.asked).toEqual([]);
		expect(insideRepo.log.ran).not.toContain("git init -q");
	});

	it("--git runs git init in the new folder, --no-git never asks or runs it", async () => {
		const yes = noAsk();
		await createProject(opts({ dir: "g1", git: true }), yes.io, dir);
		expect(yes.log.ran).toEqual(["git init -q"]);
		expect(yes.io.command).toHaveBeenCalledWith("git", ["init", "-q"], join(dir, "g1"));
		expect(yes.log.printed.join("\n")).toContain("✓ git init");

		const no = session([]);
		await createProject(opts({ dir: "g2", template: "starter", site: "", git: false }), no.io, dir);
		expect(no.log.ran).toEqual([]);
	});

	it("answering n skips git init", async () => {
		const { io, log } = session(["g3", "1", "", "n"]);
		await createProject(opts(), io, dir);
		expect(log.ran).not.toContain("git init -q");
	});

	it("a git failure is a warning, and the project is still created", async () => {
		const { io, log } = session([], { commands: { "git init": "fail" } });
		delete io.ask;
		const r = await createProject(opts({ dir: "g4", git: true }), io, dir);
		expect(r).not.toBeNull();
		expect(log.printed.join("\n")).toContain("⚠ git init failed: git: it broke");
		expect(await exists(join(dir, "g4/package.json"))).toBe(true);
	});

	it("npm install runs only with --install, in the new folder, and the next steps leave it out", async () => {
		const plain = noAsk();
		await createProject(opts({ dir: "n1" }), plain.io, dir);
		expect(plain.log.ran).toEqual([]);

		const { io, log } = noAsk();
		await createProject(opts({ dir: "n2", install: true }), io, dir);
		expect(io.command).toHaveBeenCalledWith("npm", ["install"], join(dir, "n2"));
		const out = log.printed.join("\n");
		expect(out).toContain("✓ npm install");
		expect(out).toMatch(/Next:\n {2}cd n2\n {2}npm run dev/);
		expect(out).not.toMatch(/\n {2}npm install {3}/);
	});

	it("an npm failure is a warning: the project stays, and npm install is still listed", async () => {
		const { io, log } = session([], { commands: { npm: "fail" } });
		delete io.ask;
		const r = await createProject(opts({ dir: "n3", install: true }), io, dir);
		expect(r).not.toBeNull();
		const out = log.printed.join("\n");
		expect(out).toContain("⚠ npm install failed: npm: it broke. The project is created; run npm install yourself");
		expect(out).toMatch(/\n {2}npm install {3}\(not needed/);
	});

	it("a folder name with a space is quoted in the cd line", async () => {
		const { io, log } = noAsk();
		await createProject(opts({ dir: "my site" }), io, dir);
		expect(log.printed.join("\n")).toContain(`cd "my site"`);
	});
});

// ###################
// The real command, as a script or CI runs it: not a terminal, so no questions
// ###################
describe("arcmoon create (the real command)", () => {
	const run = async (cwd, args, env = {}) => {
		try {
			const { stdout, stderr } = await exec("node", [CLI, "create", ...args], { cwd, env: { ...process.env, NO_COLOR: "1", ...env } });
			return { code: 0, stdout, stderr };
		} catch (err) {
			return { code: err.code, stdout: err.stdout, stderr: err.stderr };
		}
	};

	it("creates a project from flags", async () => {
		const r = await run(dir, ["demo", "--template", "site", "--site", "https://demo.test"]);
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("✓ Created demo (site template, 8 files)");
		expect(await exists(join(dir, "demo/pages/about.arcm"))).toBe(true);
		expect(await exists(join(dir, "demo/node_modules"))).toBe(false);
		expect(await exists(join(dir, "demo/.git"))).toBe(false);
	}, 30000);

	it("--yes needs no folder, and no folder without --yes is an error that asks nothing", async () => {
		const bare = await run(dir, []);
		expect(bare.code).toBe(1);
		expect(bare.stderr).toMatch(/missing folder: arcmoon create <folder>/);
		expect(await readdir(dir)).toEqual([]);
		expect((await run(dir, ["--yes"])).code).toBe(0);
		expect(await exists(join(dir, "my-arcmoon-site/package.json"))).toBe(true);
	}, 30000);

	it("errors are clear, and exit 1", async () => {
		await mkdir(join(dir, "taken"));
		await writeFile(join(dir, "taken/f"), "x");
		const cases = [
			[["taken"], /"taken" is not empty/],
			[["x", "--template", "blog"], /unknown template "blog"/],
			[["x", "--site", "nope"], /site is not a full URL/],
			[["x", "--fast"], /unknown option for create: --fast/],
			[["a", "b"], /pass only one folder/]
		];
		for (const [args, message] of cases) {
			const r = await run(dir, args);
			expect(r.code, args.join(" ")).toBe(1);
			expect(r.stderr).toMatch(message);
		}
		expect(await readdir(dir)).toEqual(["taken"]);
	}, 60000);

	it.skipIf(process.platform === "win32")("--install runs npm in the new folder; nothing runs without it", async () => {
		const bin = join(dir, "bin");
		await mkdir(bin);
		await writeFile(join(bin, "npm"), `#!/bin/sh\necho "$@ in $(pwd)" > "${join(dir, "npm-called.txt")}"\n`);
		await chmod(join(bin, "npm"), 0o755);
		const env = { PATH: `${bin}:${process.env.PATH}` };

		await run(dir, ["a"], env);
		expect(await exists(join(dir, "npm-called.txt"))).toBe(false);

		const r = await run(dir, ["b", "--install"], env);
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("✓ npm install");
		expect((await readFile(join(dir, "npm-called.txt"), "utf8")).trim()).toMatch(/^install in .*\/b$/);
	}, 30000);

	it("--git makes a repository, when git is installed", async () => {
		const hasGit = await exec("git", ["--version"]).then(() => true, () => false);
		if (!hasGit) return;
		const r = await run(dir, ["repo", "--git"]);
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("✓ git init");
		expect(await exists(join(dir, "repo/.git"))).toBe(true);
		expect(await readFile(join(dir, "repo/.gitignore"), "utf8")).toContain("node_modules");
	}, 30000);

	it("is in the help", async () => {
		const { stdout } = await exec("node", [CLI, "--help"], { env: { ...process.env, NO_COLOR: "1" } });
		expect(stdout).toMatch(/create \[folder\]\s+Start a new project/);
		expect(stdout).toContain("--template <name>");
		expect(stdout).toMatch(/--install\s+Run npm install/);
	});
});
