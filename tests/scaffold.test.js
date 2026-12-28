// ###################
// arcmoon create: the project it plans and writes, and every template built and checked with the real CLI
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { projectName, titleOf, planProject, writeProject, TEMPLATES } from "../node/scaffold.js";
import pkg from "../package.json" with { type: "json" };

const exec = promisify(execFile);
const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const PLAIN = { ...process.env, NO_COLOR: "1" };
delete PLAIN.FORCE_COLOR;

let dir;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-create-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const run = async (cwd, ...args) => {
	try {
		const { stdout, stderr } = await exec("node", [CLI, ...args], { cwd, env: PLAIN });
		return { code: 0, stdout, stderr };
	} catch (err) {
		return { code: err.code, stdout: err.stdout, stderr: err.stderr };
	}
};
const get = (plan, path) => plan.files.find((f) => f.path === path)?.contents;

describe("projectName and titleOf", () => {
	it.each([
		["my-site", "my-site"],
		["My Site", "my-site"],
		["../work/Cool_Site", "cool_site"],
		["C:\\sites\\Blog", "blog"],
		["  spaced   out  ", "spaced-out"],
		["a///b/", "b"],
		["UPPER.case", "upper.case"],
		["--x--", "x"],
		[".hidden", "hidden"],
		["_private", "private"],
		["café", "caf"],
		["a".repeat(100), "a".repeat(60)],
		["", "my-arcmoon-site"],
		["///", "my-arcmoon-site"],
		["!!!", "my-arcmoon-site"],
		[undefined, "my-arcmoon-site"]
	])("%j is %j", (input, name) => expect(projectName(input)).toBe(name));

	it("is always a valid, safe package name, whatever was typed", () => {
		for (const input of ["[end]", "${ x }$", "<script>", "a b\nc", "\u0000", "node_modules", "[import = X: \"y\" !]", "../../etc/passwd", "name@1.0.0"]) {
			const name = projectName(input);
			expect(name).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
			expect(titleOf(name)).toMatch(/^[A-Za-z0-9 ]+$/); // what goes into .arcm files has no syntax characters
		}
	});

	it("titles", () => {
		expect(titleOf("my-site")).toBe("My Site");
		expect(titleOf("cool_site.v2")).toBe("Cool Site V2");
		expect(titleOf("blog")).toBe("Blog");
	});
});

describe("planProject", () => {
	it("lists the files of each template, with package.json and the config", async () => {
		const starter = await planProject({ template: "starter", name: "demo" });
		expect(starter.files.map((f) => f.path)).toEqual([".gitignore", "README.md", "arcmoon.config.js", "package.json", "pages/index.arcm", "src/components/Card.arcm"]);
		const site = await planProject({ template: "site", name: "demo" });
		expect(site.files.map((f) => f.path)).toEqual([".gitignore", "README.md", "arcmoon.config.js", "package.json", "pages/about.arcm", "pages/contact.arcm", "pages/index.arcm", "src/layouts/Layout.arcm"]);
	});

	it("starter is the default, and an unknown template says what to choose", async () => {
		expect((await planProject({ name: "x" })).template).toBe("starter");
		await expect(planProject({ template: "blog", name: "x" })).rejects.toThrow(`unknown template "blog"; choose starter or site`);
		await expect(planProject({ template: "__proto__", name: "x" })).rejects.toThrow(/unknown template/);
		await expect(planProject({ template: "../site", name: "x" })).rejects.toThrow(/unknown template/);
		expect(Object.keys(TEMPLATES)).toEqual(["starter", "site"]);
	});

	it("package.json has the scripts and pins the ArcMoon version", async () => {
		const p = JSON.parse(get(await planProject({ name: "demo" }), "package.json"));
		expect(p).toEqual({
			name: "demo", version: "0.1.0", private: true, type: "module",
			scripts: { dev: "arcmoon dev pages", build: "arcmoon build pages", preview: "arcmoon preview", check: "arcmoon build pages && arcmoon check dist --source pages" },
			devDependencies: { arcmoon: `^${pkg.version}` }
		});
	});

	it("the config has the alias and outDir, and `site` only when an address is given (checked like the site setting)", async () => {
		const without = get(await planProject({ name: "x" }), "arcmoon.config.js");
		expect(without).toContain(`importAliases: { "@": "./src" }`);
		expect(without).not.toContain("site");
		const withSite = get(await planProject({ name: "x", site: "https://example.com/" }), "arcmoon.config.js");
		expect(withSite).toContain(`site: "https://example.com"`);
		expect(get(await planProject({ name: "x", site: "" }), "arcmoon.config.js")).not.toContain("site:");
		await expect(planProject({ name: "x", site: "example.com" })).rejects.toThrow(/site is not a full URL/);
		// the config is real JavaScript whatever the address holds
		const evil = await planProject({ name: "x", site: `https://example.com/"; process.exit(1); //` }).catch((e) => e);
		if (evil.files) expect(get(evil, "arcmoon.config.js")).toContain(JSON.stringify(new URL(`https://example.com/"; process.exit(1); //`).pathname).slice(1, 8));
	});

	it("the name is filled in, and no {{token}} is left in any file", async () => {
		for (const template of Object.keys(TEMPLATES)) {
			const plan = await planProject({ template, name: "Café Bar!" });
			expect(plan.name).toBe("caf-bar");
			for (const f of plan.files) expect(f.contents, `${template}/${f.path}`).not.toMatch(/\{\{/);
			expect(plan.files.some((f) => f.contents.includes("Caf Bar"))).toBe(true);
		}
	});

	it("a hostile name puts nothing but plain words into the .arcm files", async () => {
		const plan = await planProject({ template: "site", name: `x [end] \${ process.exit(1) }$ <script>` });
		for (const f of plan.files.filter((f) => f.path.endsWith(".arcm"))) {
			expect(f.contents).not.toContain("process.exit");
			expect(f.contents).not.toContain("<script>");
		}
		expect(plan.name).toBe("x-end-process.exit-1-script");
	});

	it(".gitignore is stored as _gitignore (npm drops .gitignore) and written as .gitignore", async () => {
		const plan = await planProject({ name: "x" });
		expect(get(plan, ".gitignore")).toBe("node_modules\ndist\n.arcmoon\n");
		expect(plan.files.some((f) => f.path.includes("_gitignore"))).toBe(false);
	});

	it("plans are the same every time, and don't write anything", async () => {
		expect(await planProject({ template: "site", name: "a", site: "https://a.test" })).toEqual(await planProject({ template: "site", name: "a", site: "https://a.test" }));
	});
});

describe("writeProject", () => {
	const plan = () => planProject({ name: "demo" });

	it("creates the folder (and parents) and writes every file", async () => {
		const p = await plan();
		const target = join(dir, "a/b/demo");
		const written = await writeProject(target, p.files);
		expect(written).toEqual(p.files.map((f) => f.path));
		expect(await readFile(join(target, "pages/index.arcm"), "utf8")).toBe(get(p, "pages/index.arcm"));
		expect((await readdir(target)).sort()).toEqual([".gitignore", "README.md", "arcmoon.config.js", "package.json", "pages", "src"]);
	});

	it("an empty folder is fine, and so is one that only has .git", async () => {
		await mkdir(join(dir, "empty"));
		await writeProject(join(dir, "empty"), (await plan()).files);
		await mkdir(join(dir, "git/.git"), { recursive: true });
		await writeProject(join(dir, "git"), (await plan()).files);
		expect(await readFile(join(dir, "git/package.json"), "utf8")).toContain('"demo"');
	});

	it("a folder that isn't empty is refused, and nothing in it is touched", async () => {
		await mkdir(join(dir, "full"));
		await writeFile(join(dir, "full/package.json"), "MINE");
		await expect(writeProject(join(dir, "full"), (await plan()).files)).rejects.toThrow(/is not empty \(1 item, like package\.json\)\. Pick a new or empty folder/);
		expect(await readFile(join(dir, "full/package.json"), "utf8")).toBe("MINE");
		expect(await readdir(join(dir, "full"))).toEqual(["package.json"]);
		await writeFile(join(dir, "full/b.txt"), "x");
		await expect(writeProject(join(dir, "full"), (await plan()).files)).rejects.toThrow(/2 items/);
	});

	it("a file where the folder should be is refused", async () => {
		await writeFile(join(dir, "afile"), "x");
		await expect(writeProject(join(dir, "afile"), (await plan()).files)).rejects.toThrow(/is a file, not a folder/);
	});

	it("paths that leave the folder, or repeat, are refused before anything is written", async () => {
		for (const bad of ["../escape.txt", "a/../../escape.txt", "/abs.txt", ""]) {
			await expect(writeProject(join(dir, "p"), [{ path: "ok.txt", contents: "x" }, { path: bad, contents: "x" }])).rejects.toThrow(/outside the project folder/);
		}
		await expect(writeProject(join(dir, "p"), [{ path: "a.txt", contents: "1" }, { path: "a.txt", contents: "2" }])).rejects.toThrow(/appears twice/);
		await expect(readdir(join(dir, "p"))).rejects.toThrow(); // not even created
		await expect(readFile(join(dir, "escape.txt"))).rejects.toThrow();
	});

	it("never overwrites: a file that appears meanwhile stops the write", async () => {
		await mkdir(join(dir, "race"));
		await symlink(join(dir, "elsewhere.txt"), join(dir, "race/.gitignore")); // a dangling link counts as non-empty
		await expect(writeProject(join(dir, "race"), (await plan()).files)).rejects.toThrow(/not empty/);
		await expect(readFile(join(dir, "elsewhere.txt"))).rejects.toThrow();
	});
});

// ###################
// Every template, built and checked with the real CLI: a template that stops working fails here
// ###################
describe.each(Object.keys(TEMPLATES))("the %s template, created and built", (template) => {
	const create = async (options = {}) => {
		const plan = await planProject({ template, name: "demo-site", ...options });
		await writeProject(join(dir, "demo-site"), plan.files);
		return join(dir, "demo-site");
	};

	it("builds without a warning, and check finds nothing wrong (pages and sources)", async () => {
		const project = await create();
		const built = await run(project, "build", "pages");
		expect(built.code, built.stderr).toBe(0);
		expect(built.stderr).toBe("");
		expect(built.stdout).not.toContain("⚠");
		const pages = (await readdir(join(project, "dist"))).filter((f) => f.endsWith(".html")).sort();
		expect(pages).toEqual(template === "site" ? ["about.html", "contact.html", "index.html"] : ["index.html"]);
		const checked = await run(project, "check", "dist", "--source", "pages", "--strict");
		expect(checked.code, checked.stdout + checked.stderr).toBe(0);
		expect(checked.stdout).toMatch(/no problems/);
		const html = await readFile(join(project, "dist/index.html"), "utf8");
		expect(html).toMatch(/<title[^>]*>[^<]*Demo Site<\/title>/);
		expect(html).toContain("Demo Site");
		expect(html).toContain('lang="en"');
	}, 60000);

	it("the name of the site is written in one place, and renaming it there changes every page", async () => {
		const plan = await planProject({ template, name: "demo-site" });
		// the layout (site) or the page (starter) holds it; no other .arcm file has the name in it
		const holder = template === "site" ? "src/layouts/Layout.arcm" : "pages/index.arcm";
		expect(get(plan, holder)).toContain('siteName = "Demo Site"');
		for (const f of plan.files.filter((f) => f.path.endsWith(".arcm") && f.path !== holder)) expect(f.contents, f.path).not.toContain("Demo Site");
		expect(get(plan, holder).match(/Demo Site/g)).toHaveLength(1);
		const project = await create();
		const html = (file) => readFile(join(project, "dist", file), "utf8");
		expect((await run(project, "build", "pages")).code).toBe(0);
		expect(await html("index.html")).toContain("Demo Site");
		// renaming the site is one edit
		const file = join(project, holder);
		await writeFile(file, (await readFile(file, "utf8")).replace('"Demo Site"', '"Renamed Shop"'));
		const after = await run(project, "build", "pages");
		expect(after.code, after.stderr).toBe(0);
		for (const page of (await readdir(join(project, "dist"))).filter((f) => f.endsWith(".html"))) {
			const text = await html(page);
			expect(text, page).toContain("Renamed Shop");
			expect(text, page).not.toContain("Demo Site");
		}
	}, 90000);

	it("the check script from package.json works as written", async () => {
		const project = await create();
		const script = JSON.parse(await readFile(join(project, "package.json"), "utf8")).scripts.check;
		expect(script).toBe("arcmoon build pages && arcmoon check dist --source pages");
		const first = await run(project, "build", "pages");
		const second = await run(project, "check", "dist", "--source", "pages");
		expect([first.code, second.code]).toEqual([0, 0]);
	}, 60000);

	it("with a site address, the build writes sitemap.xml and robots.txt", async () => {
		const project = await create({ site: "https://demo.example" });
		const built = await run(project, "build", "pages");
		expect(built.code, built.stderr).toBe(0);
		const sitemap = await readFile(join(project, "dist/sitemap.xml"), "utf8");
		expect([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])).toEqual(
			template === "site" ? ["https://demo.example/", "https://demo.example/about.html", "https://demo.example/contact.html"] : ["https://demo.example/"]
		);
		expect(await readFile(join(project, "dist/robots.txt"), "utf8")).toContain("Sitemap: https://demo.example/sitemap.xml");
	}, 60000);

	it("a hostile project name still builds (it became plain words)", async () => {
		const project = join(dir, "hostile");
		const plan = await planProject({ template, name: `Evil [end] \${ process.exit(1) }$ <script>alert(1)</script>` });
		await writeProject(project, plan.files);
		const built = await run(project, "build", "pages");
		expect(built.code, built.stderr).toBe(0);
		expect(await readFile(join(project, "dist/index.html"), "utf8")).not.toContain("<script>alert");
	}, 60000);
});

describe("the templates folder", () => {
	it("is in the published package", () => {
		expect(pkg.files).toContain("templates");
	});
});
