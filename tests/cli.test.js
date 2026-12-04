// ###################
// CLI tests: run the real arcmoon command in a temp project
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import http from "node:http";
import { execFile, spawn } from "node:child_process";
import { PassThrough, Writable } from "node:stream";
import { promisify } from "node:util";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runRepl } from "../cli/commands/repl.js";
import pkg from "../package.json" with { type: "json" };

const CLI = fileURLToPath(new URL("../cli/cli.mjs", import.meta.url));
const exec = promisify(execFile);

let dir;
let site;

// ###################
// Run arcmoon; never throws, returns code and output. Plain text: no colors, even in CI
// (picocolors turns them on when a CI variable is set)
// ###################
const PLAIN = { ...process.env, NO_COLOR: "1" };
delete PLAIN.FORCE_COLOR;

const arcmoon = async (...args) => {
	try {
		const { stdout, stderr } = await exec("node", [CLI, ...args], { cwd: site, env: PLAIN });
		return { code: 0, stdout, stderr };
	} catch (err) {
		return { code: err.code, stdout: err.stdout, stderr: err.stderr };
	}
};

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-cli-"));
	site = join(dir, "site");
	await mkdir(join(site, "src/components"), { recursive: true });
	await mkdir(join(site, "pages"), { recursive: true });
	await mkdir(join(dir, "theme"), { recursive: true });
	await writeFile(join(site, "src/components/Card.arcm"), `\${ const { title } = ArcMoon.props(); }\$\n[div = class: "card"][h2]\${ title }\$[end][slot!][end]`);
	await writeFile(join(site, "pages/index.arcm"), `[import = Card: "@/components/Card.arcm" !]\n[main][Card = title: "Home"]Hi[end:Card][end:main]`);
	await writeFile(join(site, "pages/themed.arcm"), `[import = Hero: "../../theme/Hero.arcm" !]\n[Hero!]`);
	await writeFile(join(dir, "theme/Hero.arcm"), `\${ const key = process.env.SECRET_KEY; }\$\n[section]hero[end]`);
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("cli", () => {
	it("prints the header, version and help", async () => {
		expect((await arcmoon()).stdout).toContain(`ArcMoon-${pkg.version}`);
		expect((await arcmoon("-v")).stdout.trim()).toBe(pkg.version);
		expect((await arcmoon("--help")).stdout).toContain("Usage: arcmoon <command>");
	}, 20000); // three processes: a busy machine can pass the default 5 s

	it("rejects unknown commands", async () => {
		const r = await arcmoon("frobnicate");
		expect(r.code).toBe(1);
		expect(r.stdout).toContain("Unrecognized option 'frobnicate'");
	});

	it("init creates the config once", async () => {
		expect((await arcmoon("init")).stdout).toContain("✓ Created");
		expect((await arcmoon("init")).stdout).toContain("Config already exists");
		expect(await readFile(join(site, "arcmoon.config.js"), "utf8")).toContain(`outDir: "./dist"`);
	});

	it("show reads the config from the current folder only", async () => {
		expect((await arcmoon("show", "--path-config")).stdout).toContain("no arcmoon.config.js");
		await arcmoon("init");
		const r = await arcmoon("show", "config");
		expect(JSON.parse(r.stdout)).toMatchObject({ importAliases: { "@": "./src" }, outDir: "./dist" });
	});

	it("warns when the config exports nothing", async () => {
		await writeFile(join(site, "arcmoon.config.js"), "");
		const r = await arcmoon("show", "config");
		expect(r.stderr).toContain("arcmoon.config.js exports nothing; using the default settings");
		expect(JSON.parse(r.stdout)).toEqual({});
	});

	it("build -p prints HTML using the config aliases", async () => {
		await arcmoon("init");
		const r = await arcmoon("build", "pages/index.arcm", "-p");
		expect(r.stdout.replace(/\s*\n\s*/g, "")).toBe(`<main><div class="card"><h2>Home</h2>Hi</div></main>`);
	});

	it("build puts JS inside the HTML by default, or in separate files with externalScripts", async () => {
		await writeFile(join(site, "pages/live.arcm"), `runtime \${ const n = 1; }\$\n[p]runtime \${ n }\$[end]`);
		await arcmoon("build", "pages/live.arcm", "-o", "inline");
		expect(await readFile(join(site, "inline/live.html"), "utf8")).toContain(`<script type="module">`);
		expect(await readdir(join(site, "inline"))).toEqual(["live.html"]);

		await writeFile(join(site, "arcmoon.config.js"), `export default { externalScripts: true };`);
		const r = await arcmoon("build", "pages/live.arcm", "-o", "out");
		expect(r.stdout).toMatch(/js out[\\/]assets[\\/]live-[A-Z0-9]+\.js/);
		expect(await readFile(join(site, "out/live.html"), "utf8")).toMatch(/<script type="module" src="\.\/assets\/live-[A-Z0-9]+\.js"><\/script>/);
	});

	it("build bundles CSS: [link] files, npm @import, url() files; inline or externalStyles", async () => {
		await mkdir(join(site, "styles"), { recursive: true });
		await mkdir(join(site, "node_modules/reset-css"), { recursive: true });
		await writeFile(join(site, "node_modules/reset-css/package.json"), `{ "name": "reset-css", "style": "reset.css" }`);
		await writeFile(join(site, "node_modules/reset-css/reset.css"), `* { margin: 0 }`);
		await writeFile(join(site, "styles/base.css"), `@import "reset-css";\nbody { background: url("./logo.png"); }`);
		await writeFile(join(site, "styles/logo.png"), "png");
		await writeFile(join(site, "pages/styled.arcm"), `[html][head][link = rel: "stylesheet", href: "../styles/base.css" !][end][body][style]p { color: red }[end][p]x[end][end][end]`);

		const first = await arcmoon("build", "pages/styled.arcm", "-o", "inline");
		expect(first.stderr).toBe("");
		const html = await readFile(join(site, "inline/styled.html"), "utf8");
		expect(html).toMatch(/<head><style>\*\{margin:0\}body\{background:url\("\.\/assets\/logo-[A-Z0-9]+\.png"\)\}p\{color:red\}<\/style><\/head><body><p>x<\/p>/);
		expect((await readdir(join(site, "inline/assets"))).filter((f) => !f.startsWith("."))).toEqual([expect.stringMatching(/^logo-[A-Z0-9]+\.png$/)]);

		await writeFile(join(site, "arcmoon.config.js"), `export default { externalStyles: true };`);
		const r = await arcmoon("build", "pages/styled.arcm", "-o", "out");
		expect(r.stdout).toMatch(/css out[\\/]assets[\\/]styled-[A-Z0-9]+\.css/);
		const page = await readFile(join(site, "out/styled.html"), "utf8");
		const href = /<link rel="stylesheet" href="\.\/(assets\/styled-[A-Z0-9]+\.css)">/.exec(page)[1];
		expect(await readFile(join(site, "out", href), "utf8")).toMatch(/background:url\("\.\/logo-[A-Z0-9]+\.png"\)/);
	});

	it("build removes files older builds wrote, and only those", async () => {
		await writeFile(join(site, "arcmoon.config.js"), `export default { externalScripts: true, externalStyles: true };`);
		const page = (name, n) => writeFile(join(site, `pages/${name}.arcm`), `runtime \${ const n = ${n}; }\$\n[p]runtime \${ n }\$[end]\n[style]p { order: ${n} }[end]`);
		const assets = async () => (await readdir(join(site, "out/assets"))).filter((f) => !f.startsWith(".")).sort();
		await page("one", 1);
		await page("two", 2);
		await arcmoon("build", "pages/one.arcm", "-o", "out");
		await arcmoon("build", "pages/two.arcm", "-o", "out");
		await writeFile(join(site, "out/assets/mine-ABC123.js"), "mine");
		const before = await assets();
		expect(before).toHaveLength(5);

		await page("one", 3);
		const r = await arcmoon("build", "pages/one.arcm", "-o", "out");
		expect(r.stdout).toMatch(/removed 2 old files from out[\\/]assets/);
		const after = await assets();
		expect(after.filter((f) => f.startsWith("one-"))).toHaveLength(2);
		expect(after.filter((f) => !f.startsWith("one-"))).toEqual(before.filter((f) => !f.startsWith("one-")));

		const again = await arcmoon("build", "pages/one.arcm", "-o", "out");
		expect(again.stdout).not.toContain("removed");
		expect(await assets()).toEqual(after);
	}, 15000);

	it("build reports a missing stylesheet at the [link]", async () => {
		await writeFile(join(site, "pages/bad.arcm"), `[p]x[end]\n[link = rel: "stylesheet", href: "./nope.css" !]`);
		const r = await arcmoon("build", "pages/bad.arcm");
		expect(r.code).toBe(1);
		expect(r.stderr).toContain(`✗ can't find stylesheet "./nope.css"`);
		expect(r.stderr).toContain("bad.arcm:2:1");
	});

	it("build writes files to -o", async () => {
		await arcmoon("init");
		const r = await arcmoon("build", "pages/index.arcm", "-o", "out");
		expect(r.stdout).toMatch(/✓ pages\/index\.arcm → out[\\/]index\.html/);
		expect(await readdir(join(site, "out"))).toEqual(["index.html"]);
	});

	it("build stops at an untrusted template, then works after trust", async () => {
		await arcmoon("init");
		const blocked = await arcmoon("build", "pages");
		expect(blocked.code).toBe(1);
		expect(blocked.stderr).toMatch(/^⚠ Template "\.\.\/theme" \(.*theme\) is not trusted/);
		expect(blocked.stderr).toContain("SECRET_KEY");

		const audit = await arcmoon("audit", "pages/themed.arcm");
		expect(audit.stdout).toContain(`Template "../theme" (⚠ not trusted)`);

		expect((await arcmoon("trust", "pages/themed.arcm")).stdout).toContain(`✓ Trusted "../theme"`);
		expect((await arcmoon("trust", "--list")).stdout).toContain("../theme");
		expect((await arcmoon("audit", "pages/themed.arcm")).stdout).toContain(`Template "../theme" (✓ trusted)`);

		const built = await arcmoon("build", "pages");
		expect(built.code).toBe(0);
		expect((await readdir(join(site, "dist"))).sort()).toEqual(["index.html", "themed.html"]);

		expect((await arcmoon("untrust", "../theme")).stdout).toContain(`✓ Untrusted "../theme"`);
		expect((await arcmoon("build", "pages/themed.arcm")).code).toBe(1);
	}, 15000);

	it("trusts a whole package folder once, not once per file", async () => {
		await mkdir(join(site, "node_modules/ui"), { recursive: true });
		await writeFile(join(site, "node_modules/ui/package.json"), `{ "name": "ui", "arcmoon": true }`);
		for (const n of ["A", "B", "C"]) await writeFile(join(site, `node_modules/ui/${n}.arcm`), `[p]${n}[end]`);
		await writeFile(join(site, "page.arcm"), `[import = B: "ui/B.arcm" !][B!]`);

		const r = await arcmoon("trust", "node_modules/ui");
		expect(r.stdout.match(/✓ Trusted "ui"/g)).toHaveLength(1);
		expect((await arcmoon("build", "page.arcm")).code).toBe(0);
		// a file the page doesn't import is still part of the trusted package
		await writeFile(join(site, "node_modules/ui/C.arcm"), `[p]changed[end]`);
		expect((await arcmoon("build", "page.arcm")).code).toBe(1);
	}, 15000);

	it("reports missing files and arguments", async () => {
		expect((await arcmoon("build", "nope.arcm")).stderr).toContain(`✗ "nope.arcm" is not found`);
		expect((await arcmoon("build", "pages/index.arcm", "-o")).stderr).toContain("✗ missing folder after -o");
	});

	it("prints tokens and the AST", async () => {
		expect(JSON.parse((await arcmoon("--lex", "pages/index.arcm")).stdout)[0].type).toBe("OPEN_BRACKET");
		expect(JSON.parse((await arcmoon("--parse", "pages/index.arcm")).stdout)[0]).toMatchObject({ type: "Import", name: "Card" });
	});

	it("repl evaluates templates, multiline code, variables and dot commands", async () => {
		const arcmoonRepl = (input) =>
			new Promise((resolve) => {
				const child = spawn("node", [CLI, "repl"], { cwd: site, env: PLAIN });
				let stdout = "";
				let stderr = "";
				child.stdout.on("data", (d) => {
					stdout += d;
				});
				child.stderr.on("data", (d) => {
					stderr += d;
				});
				child.on("close", (code) => {
					resolve({ code, stdout, stderr });
				});
				child.stdin.write(input);
				child.stdin.end();
			});

		// 1. Single line evaluation
		const r1 = await arcmoonRepl("[h1]Hello REPL[end]\n.exit\n");
		expect(r1.code).toBe(0);
		expect(r1.stdout).toContain("<h1>Hello REPL</h1>");

		// 2. Multiline block evaluation (explicit line continuation with \)
		const r2 = await arcmoonRepl("[div] \\\n  [p]Multiline text[end] \\\n[end]\n.exit\n");
		expect(r2.code).toBe(0);
		expect(r2.stdout).toContain("Multiline text");

		// 3. Unclosed tag compiles and produces error immediately instead of hanging
		const rUnclosed = await arcmoonRepl("[span]Test\n.exit\n");
		expect(rUnclosed.code).toBe(0);
		expect(rUnclosed.stdout).toContain("[span] opened at 1:1 is missing [end]");

		// 4. Variable persistence across lines
		const r3 = await arcmoonRepl('${ const name = "ArcMoon"; }$\n[h1]Hello ${ name }$[end]\n.exit\n');
		expect(r3.code).toBe(0);
		expect(r3.stdout).toContain("<h1>Hello ArcMoon</h1>");

		// 5. Dot commands: .help, .ast, .lex, .show, .clear, .load
		const r4 = await arcmoonRepl(".help\n.exit\n");
		expect(r4.stdout).toContain(".ast");
		expect(r4.stdout).toContain(".lex");
		expect(r4.stdout).toContain(".load");
		expect(r4.stdout).toContain(".show");

		const r5 = await arcmoonRepl(".ast [p]Hi[end]\n.lex [p]Hi[end]\n.exit\n");
		expect(r5.stdout).toContain(`"type": "Block"`);
		expect(r5.stdout).toContain(`"type": "OPEN_BRACKET"`);

		await writeFile(join(site, "test-load.arcm"), "[section]Loaded section[end]");
		const r6 = await arcmoonRepl(".load test-load.arcm\n.exit\n");
		expect(r6.stdout).toContain("<section>Loaded section</section>");
		expect(r6.stdout).toContain("✓ Loaded test-load.arcm");

		// 5. Error recovery: syntax error does not crash the REPL session
		const r7 = await arcmoonRepl("[div][p][end:div]\n[p]Recovered[end]\n.exit\n");
		expect(r7.code).toBe(0);
		expect(r7.stdout).toContain("does not match");
		expect(r7.stdout).toContain("<p>Recovered</p>");
	}, 20000);

	it("editor mode allows navigating and editing previous lines", async () => {
		const inStream = new PassThrough();
		let out = "";
		const outStream = new Writable({
			write(c, enc, cb) {
				out += c.toString();
				cb();
			}
		});

		const server = await runRepl({
			input: inStream,
			output: outStream,
			terminal: true,
			banner: false
		});

		server.commands.editor.action.call(server);

		// Type line 1
		server._ttyWrite("[div]", { name: "undefined" });
		server._ttyWrite("\r", { name: "return" });
		// Type line 2
		server._ttyWrite("[end]", { name: "undefined" });
		// Navigate UP to line 1
		server._ttyWrite(undefined, { name: "up" });
		// Enter newline between [div] and [end]
		server._ttyWrite("\r", { name: "return" });
		// Type [p]In editor[end] on inserted line
		server._ttyWrite("[p]In editor[end]", { name: "undefined" });
		// Finish with Ctrl+D
		server._ttyWrite("\x04", { ctrl: true, name: "d" });

		await new Promise((resolve) => setTimeout(resolve, 800));
		server.close();

		expect(out).toContain("<div>\n<p>In editor</p>\n</div>");
	});
});

describe("autoTrust: no-code", () => {
	const pack = async (name, body, extra = {}) => {
		await mkdir(join(site, `node_modules/${name}`), { recursive: true });
		await writeFile(join(site, `node_modules/${name}/package.json`), `{ "name": "${name}", "arcmoon": true }`);
		await writeFile(join(site, `node_modules/${name}/Item.arcm`), body);
		for (const [f, t] of Object.entries(extra)) await writeFile(join(site, `node_modules/${name}/${f}`), t);
	};
	const page = (name) => writeFile(join(site, "page.arcm"), `[import = Item: "${name}/Item.arcm" !][Item!]`);

	it("skips the question only for packages with an empty report", async () => {
		await arcmoon("init");
		await pack("plain", `[p]hi[end]`);
		await pack("fetchy", `\${ const r = await fetch("https://example.com"); }$[p]hi[end]`);
		await pack("broken", `\${ const = ; }$[p]hi[end]`);

		await page("plain");
		expect((await arcmoon("build", "page.arcm")).code).toBe(1); // off by default
		await writeFile(join(site, "arcmoon.config.js"), `export default { autoTrust: "no-code" };\n`);
		expect((await arcmoon("build", "page.arcm")).code).toBe(0);
		expect((await arcmoon("audit", "page.arcm")).stdout).toContain("trusted automatically");
		expect(await readFile(join(site, "arcmoon.trust.json"), "utf8").catch(() => "")).not.toContain("plain");

		await page("fetchy");
		expect((await arcmoon("build", "page.arcm")).code).toBe(1);
		await page("broken");
		expect((await arcmoon("build", "page.arcm")).code).toBe(1); // unreadable: a person decides
	}, 30000);

	it("never applies to files outside node_modules", async () => {
		await arcmoon("init");
		await writeFile(join(site, "arcmoon.config.js"), `export default { autoTrust: "no-code" };\n`);
		await mkdir(join(dir, "outside"), { recursive: true });
		await writeFile(join(dir, "outside/Item.arcm"), `[p]hi[end]`);
		await writeFile(join(site, "page.arcm"), `[import = Item: "../outside/Item.arcm" !][Item!]`);
		expect((await arcmoon("build", "page.arcm")).code).toBe(1);
	}, 15000);
});

describe("trust and audit on a whole folder", () => {
	const pack = async (name, files) => {
		await mkdir(join(site, `node_modules/${name}`), { recursive: true });
		await writeFile(join(site, `node_modules/${name}/package.json`), `{ "name": "${name}", "arcmoon": true }`);
		for (const [f, t] of Object.entries(files)) await writeFile(join(site, `node_modules/${name}/${f}`), t);
	};

	it("still reaches another package that one of the files imports", async () => {
		await pack("base", { "Icon.arcm": `[i]icon[end]` });
		await pack("ui", {
			"A.arcm": `[p]A[end]`,
			"B.arcm": `[import = Icon: "base/Icon.arcm" !][Icon!]`,
			"C.arcm": `[p]C[end]`
		});
		const audit = await arcmoon("audit", "node_modules/ui");
		expect(audit.stdout).toContain(`Template "ui"`);
		expect(audit.stdout).toContain(`Template "base"`);

		const r = await arcmoon("trust", "node_modules/ui");
		expect(r.stdout).toContain(`✓ Trusted "ui"`);
		expect(r.stdout).toContain(`✓ Trusted "base"`);
	}, 30000);

	it("audit shows a package once, not once per file", async () => {
		await pack("many", { "A.arcm": `[p]A[end]`, "B.arcm": `[p]B[end]`, "C.arcm": `[p]C[end]` });
		const audit = await arcmoon("audit", "node_modules/many");
		expect(audit.stdout.match(/Template "many"/g)).toHaveLength(1);
	}, 15000);
});

describe("protector cache for big packages", () => {
	const CACHE = () => join(site, "node_modules/.cache/arcmoon/protector.txt");
	const setupPackage = async () => {
		await mkdir(join(site, "node_modules/icons"), { recursive: true });
		await writeFile(join(site, "node_modules/icons/package.json"), `{ "name": "icons", "arcmoon": true }`);
		for (let i = 0; i < 5; i++) await writeFile(join(site, `node_modules/icons/i${i}.arcm`), `[svg][path = d: "M${i}"!][end]`);
		await writeFile(join(site, "page.arcm"), `[import = I: "icons/i0.arcm" !][I!]`);
		expect((await arcmoon("trust", "page.arcm")).code).toBe(0);
	};

	it("remembers files that scan to nothing, and never hides an edit", async () => {
		await setupPackage();
		expect((await arcmoon("build", "page.arcm")).code).toBe(0);
		const cache = (await readFile(CACHE(), "utf8")).trim().split("\n");
		expect(cache.slice(1)).toHaveLength(4); // the 4 icons the page doesn't import (the page's own is parsed anyway)
		expect(cache.slice(1).every((l) => /^[0-9a-f]{64}$/.test(l))).toBe(true);

		// a cached file gains code: it is scanned again and the build stops
		await writeFile(join(site, "node_modules/icons/i3.arcm"), `[svg][end]\${ const k = process.env.SECRET; }$`);
		const blocked = await arcmoon("build", "page.arcm");
		expect(blocked.code).toBe(1);
		expect(blocked.stderr).toContain("SECRET");
	}, 30000);

	it("ignores a damaged or outdated cache", async () => {
		await setupPackage();
		await arcmoon("build", "page.arcm");
		await writeFile(CACHE(), "not a cache\nzzz\n");
		expect((await arcmoon("build", "page.arcm")).code).toBe(0);
		expect((await readFile(CACHE(), "utf8")).split("\n")[0]).toMatch(/^[0-9a-f]{16}$/);
	}, 30000);

	it("files with code are never cached", async () => {
		await setupPackage();
		await writeFile(join(site, "node_modules/icons/code.arcm"), `\${ const x = 1; }$[p]x[end]\${ eval("1") }$`);
		await arcmoon("trust", "page.arcm");
		const audit = await arcmoon("audit", "page.arcm");
		expect(audit.stdout).toContain("eval()");
		const lines = (await readFile(CACHE(), "utf8")).trim().split("\n").slice(1);
		const { createHash } = await import("node:crypto");
		const codeHash = createHash("sha256").update(await readFile(join(site, "node_modules/icons/code.arcm"), "utf8")).digest("hex");
		expect(lines).not.toContain(codeHash);
	}, 30000);
});

describe("arcmoon check", () => {
	const page = (body, head = `<title>t</title>`) => `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;
	const put = async (name, text) => {
		await mkdir(join(site, name, ".."), { recursive: true });
		await writeFile(join(site, name), text);
	};

	it("a clean site: says so and exits 0", async () => {
		await put("dist/index.html", page(`<a href="/about">About</a>`));
		await put("dist/about.html", page(`<a href="/">Home</a>`));
		const r = await arcmoon("check");
		expect(r.code).toBe(0);
		expect(r.stdout).toMatch(/✓ 2 pages, 2 files in dist: no problems/);
	});

	it("errors exit 1 and show the place, the message and the rule", async () => {
		await put("dist/index.html", page(`<p>x</p>\n<a href="/team">Team</a>`));
		const r = await arcmoon("check", "dist");
		expect(r.code).toBe(1);
		expect(r.stdout).toContain(`✗ dist/index.html:2:1  <a href="/team"> points to a page or file that isn't in the site  [broken-link]`);
		expect(r.stdout).toMatch(/✗ 1 error {2}\(1 page, 1 file in dist\)/);
	});

	it("warnings alone exit 0, and 1 with --strict", async () => {
		await put("dist/index.html", page(`<img src="/a.png">`));
		await put("dist/a.png", "x");
		const warn = await arcmoon("check", "dist");
		expect(warn.code).toBe(0);
		expect(warn.stdout).toContain("[img-alt]");
		expect(warn.stdout).toMatch(/⚠ 1 warning/);
		expect((await arcmoon("check", "dist", "--strict")).code).toBe(1);
	});

	it("--ignore skips rules, repeated or with commas, and rejects unknown ones", async () => {
		await put("dist/index.html", page(`<a href="/x">x</a><img src="/y.png">`, ""));
		const all = await arcmoon("check", "dist");
		expect(all.stdout).toMatch(/broken-link[\s\S]*title|title[\s\S]*broken-link/);
		const some = await arcmoon("check", "dist", "--ignore", "broken-link,missing-file", "--ignore=title");
		expect(some.code).toBe(0);
		expect(some.stdout).toContain("[img-alt]");
		expect(some.stdout).not.toContain("[broken-link]");
		const bad = await arcmoon("check", "dist", "--ignore", "nope");
		expect(bad.code).toBe(1);
		expect(bad.stderr).toMatch(/unknown rule "nope"/);
	});

	it("uses outDir from the config when no folder is given", async () => {
		await writeFile(join(site, "arcmoon.config.js"), `export default { outDir: "./public" };\n`);
		await put("public/index.html", page(`<a href="/nope">x</a>`));
		const r = await arcmoon("check");
		expect(r.code).toBe(1);
		expect(r.stdout).toContain("public/index.html");
	});

	it("says what to do when there is nothing to check", async () => {
		const missing = await arcmoon("check");
		expect(missing.code).toBe(1);
		expect(missing.stderr).toMatch(/"\.\/dist" is not found\. Run "arcmoon build" first/);
		await mkdir(join(site, "empty"));
		expect((await arcmoon("check", "empty")).stderr).toMatch(/no \.html files in "empty"/);
		expect((await arcmoon("check", "nope")).stderr).toMatch(/"nope" is not found or is not a folder/);
	});

	it("rejects unknown options and more than one folder", async () => {
		await mkdir(join(site, "dist"));
		expect((await arcmoon("check", "--wat")).stderr).toMatch(/unknown option for check: --wat/);
		expect((await arcmoon("check", "a", "b")).stderr).toMatch(/pass only one folder/);
		expect((await arcmoon("check", "--ignore")).stderr).toMatch(/missing rule after --ignore/);
	});

	it("--source checks the .arcm files, and can be combined with a built folder", async () => {
		await put("mine/bad.arcm", `[div]\n[p]x`);
		await put("mine/tags.arcm", `[frobnicate]x[end]`);
		await put("mine/ok.arcm", `[p]ok[end]`);
		const src = await arcmoon("check", "--source", "mine");
		expect(src.code).toBe(1);
		expect(src.stdout).toContain("✗ mine/bad.arcm:2:5  [p] opened at 2:1 is missing [end]  [syntax]");
		expect(src.stdout).toContain("⚠ mine/tags.arcm:1:1  [frobnicate] is not an HTML element or an imported component  [markup]");
		expect(src.stdout).toMatch(/\(3 source files\)/);
		expect(src.stdout).not.toContain("dist"); // no built folder was asked for

		await put("dist/index.html", page(`<a href="/gone">x</a>`));
		const both = await arcmoon("check", "dist", "--source=mine");
		expect(both.stdout).toContain("[broken-link]");
		expect(both.stdout).toMatch(/\(1 page, 1 file in dist; 3 source files\)/);

		const ok = await arcmoon("check", "--source", "mine/ok.arcm");
		expect(ok.code).toBe(0);
		expect(ok.stdout).toMatch(/✓ 1 source file: no problems/);
		expect((await arcmoon("check", "--source")).stderr).toMatch(/missing file or folder after --source/);
		expect((await arcmoon("check", "--source", "nope")).stderr).toMatch(/"nope" is not found/);
	});

	it("is in the help", async () => {
		expect((await arcmoon("--help")).stdout).toMatch(/check \[dir\]\s+Find broken links/);
		expect((await arcmoon("--help")).stdout).toMatch(/check --source <file\|dir>/);
	});
}, 60000);

describe("arcmoon trust --pending", () => {
	const setup = async () => {
		await mkdir(join(site, "node_modules/fancy"), { recursive: true });
		await writeFile(join(site, "node_modules/fancy/package.json"), `{ "name": "fancy", "arcmoon": true }`);
		await writeFile(join(site, "node_modules/fancy/B.arcm"), `\${ import { readFile } from "node:fs/promises"; }$[button]ok[end]`);
		await mkdir(join(dir, "outside"), { recursive: true });
		await writeFile(join(dir, "outside/O.arcm"), `\${ const k = process.env.API_KEY; }$[p]out[end]`);
		await mkdir(join(site, "mine"), { recursive: true });
		await writeFile(join(site, "mine/page.arcm"), `[import = B: "fancy/B.arcm" !][import = O: "../../outside/O.arcm" !][B!][O!]`);
	};

	it("without a terminal it shows every report and the commands, trusts nothing, and exits 1", async () => {
		await setup();
		const r = await arcmoon("trust", "--pending", "mine");
		expect(r.code).toBe(1);
		expect(r.stdout).toContain(`Template "fancy" is not trusted`);
		expect(r.stdout).toContain("import     node:fs (read)");
		expect(r.stdout).toContain(`Template "../outside" (`);
		expect(r.stdout).toContain("env        API_KEY");
		expect(r.stdout).toMatch(/Not a terminal, so nothing was asked and nothing was trusted/);
		expect(r.stdout).toContain("  arcmoon trust fancy");
		expect(r.stdout).toContain("  arcmoon trust ../outside");
		expect(await readFile(join(site, "arcmoon.trust.json"), "utf8").catch(() => "")).toBe("");
	}, 30000);

	it("says so when nothing blocks the files", async () => {
		await setup();
		await arcmoon("trust", "mine/page.arcm");
		const r = await arcmoon("trust", "--pending", "mine");
		expect(r.code).toBe(0);
		expect(r.stdout).toContain("Nothing to trust: no template blocks these files.");
	}, 30000);

	it("rejects unknown options and more than one folder", async () => {
		expect((await arcmoon("trust", "--pending", "--yes")).stderr).toMatch(/unknown option for trust --pending: --yes/);
		expect((await arcmoon("trust", "--pending", "a", "b")).stderr).toMatch(/pass only one file or folder/);
	});

	it("is in the help", async () => {
		expect((await arcmoon("--help")).stdout).toMatch(/trust --pending \[file\|dir\]\s+Review blocked templates/);
	});

	it("plain trust, --list and untrust still work", async () => {
		await setup();
		expect((await arcmoon("trust", "mine/page.arcm")).stdout).toContain(`✓ Trusted "fancy"`);
		expect((await arcmoon("trust", "--list")).stdout).toContain("fancy");
		expect((await arcmoon("untrust", "fancy")).stdout).toContain(`✓ Untrusted "fancy"`);
	}, 30000);
});

describe("arcmoon build: sitemap.xml and robots.txt from `site`", () => {
	const write = async (name, text) => {
		await mkdir(join(site, name, ".."), { recursive: true });
		await writeFile(join(site, name), text);
	};
	const config = (site_) => write("arcmoon.config.js", `export default { ${site_ === undefined ? "" : `site: ${JSON.stringify(site_)}, `}outDir: "./out" };`);
	const read = (name) => readFile(join(site, "out", name), "utf8").catch(() => null);
	const locs = (xml) => [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
	const pages = async () => {
		await write("web/index.arcm", `[p]home[end]`);
		await write("web/about.arcm", `[p]about[end]`);
		await write("web/contact.arcm", `[p]contact[end]`);
		await write("web/secret.arcm", `[head][meta = name: "robots", content: "noindex" !][end][p]secret[end]`);
	};

	it("writes both files for a multi-page site, and leaves a noindex page out", async () => {
		await pages();
		await config("https://example.com");
		const r = await arcmoon("build", "web");
		expect(r.code).toBe(0);
		expect(locs(await read("sitemap.xml"))).toEqual(["https://example.com/", "https://example.com/about.html", "https://example.com/contact.html"]);
		expect(await read("robots.txt")).toBe("# generated by ArcMoon\nUser-agent: *\nAllow: /\n\nSitemap: https://example.com/sitemap.xml\n");
		expect(await read("secret.html")).toContain('name="robots"'); // the page itself is still built
		expect(r.stdout).toMatch(/site out[\\/]sitemap\.xml\s+\(3 of 4 pages\)/); // out\ on Windows
		expect(r.stdout).toMatch(/site out[\\/]robots\.txt/);
		expect(r.stdout).toMatch(/left out of sitemap\.xml \(noindex\): secret/);
	}, 30000);

	it("without `site`, nothing is written", async () => {
		await pages();
		await config(undefined);
		const r = await arcmoon("build", "web");
		expect(r.code).toBe(0);
		expect(await read("sitemap.xml")).toBeNull();
		expect(await read("robots.txt")).toBeNull();
		expect(r.stdout).not.toContain("site out/");
	}, 30000);

	it("a hand-written file is kept, and one ArcMoon wrote is replaced when the pages change", async () => {
		await pages();
		await config("https://example.com");
		await write("out/robots.txt", "User-agent: *\nDisallow: /private\n");
		const first = await arcmoon("build", "web");
		expect(await read("robots.txt")).toBe("User-agent: *\nDisallow: /private\n");
		expect(first.stdout).toMatch(/site out[\\/]robots\.txt kept: it isn't generated by ArcMoon/);
		expect(first.stdout).not.toMatch(/site out[\\/]robots\.txt\s*$/m);
		expect(locs(await read("sitemap.xml"))).toHaveLength(3);

		await rm(join(site, "web/about.arcm"));
		await arcmoon("build", "web");
		expect(locs(await read("sitemap.xml"))).toEqual(["https://example.com/", "https://example.com/contact.html"]);
		expect(await read("robots.txt")).toBe("User-agent: *\nDisallow: /private\n"); // still yours
	}, 40000);

	it("a bad `site` stops before anything is built", async () => {
		await pages();
		await config("example.com");
		const r = await arcmoon("build", "web");
		expect(r.code).toBe(1);
		expect(r.stderr).toMatch(/site is not a full URL: use the public address/);
		expect(await read("index.html")).toBeNull();
	}, 30000);

	it("building one file leaves the sitemap alone, and says why", async () => {
		await pages();
		await config("https://example.com");
		await arcmoon("build", "web");
		const before = await read("sitemap.xml");
		const r = await arcmoon("build", "web/about.arcm");
		expect(r.code).toBe(0);
		expect(await read("sitemap.xml")).toBe(before);
		expect(r.stdout).toContain("site is set, but one file was built");
	}, 40000);

	it("-p prints the page and writes no site files", async () => {
		await pages();
		await config("https://example.com");
		const r = await arcmoon("build", "web/about.arcm", "-p");
		expect(r.stdout).toContain("<p>about</p>");
		expect(await read("sitemap.xml")).toBeNull();
	}, 30000);
});

describe("arcmoon build: the build-time fetch cache", () => {
	// a real local server the build fetches from: "ok" answers, "drop" cuts the connection, "503" is an error
	let api;
	let state;
	let origin;
	beforeEach(async () => {
		state = { mode: "ok", hits: 0, n: 0, seen: [] };
		api = http.createServer((req, res) => {
			state.hits++;
			state.seen.push({ url: req.url, auth: req.headers.authorization ?? null, key: req.headers["x-api-key"] ?? null });
			if (state.mode === "drop") return req.socket.destroy();
			if (state.mode === "503") {
				res.writeHead(503);
				return res.end("down");
			}
			state.n++;
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ n: state.n }));
		});
		await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
		origin = `http://127.0.0.1:${api.address().port}`;
	});
	afterEach(() => new Promise((resolve) => api.close(resolve)));

	const write = async (name, text) => {
		await mkdir(join(site, name, ".."), { recursive: true });
		await writeFile(join(site, name), text);
	};
	const page = (headers = "") => write("data/page.arcm", `\${ const r = await fetch("${origin}/books"${headers ? `, { headers: ${headers} }` : ""}); const d = r.ok ? await r.json() : { n: "status " + r.status }; }$\n[p]n=\${ d.n }$[end]`);
	const out = async () => (await readFile(join(site, "out/page.html"), "utf8")).match(/n=([^<]*)/)?.[1];
	const cached = () => readdir(join(site, ".arcmoon/cache/fetch")).catch(() => []);
	const build = (...flags) => arcmoon("build", "data", "-o", "out", ...flags);

	it("a build works offline after one online build, and offline never touches the network", async () => {
		await page();
		const first = await build();
		expect(first.code).toBe(0);
		expect(first.stdout).toContain("fetch  1 from the network, 0 from the cache");
		expect(await out()).toBe("1");
		expect(await cached()).toHaveLength(1);
		expect(await readFile(join(site, ".arcmoon/cache/.gitignore"), "utf8")).toBe("*\n");

		const hits = state.hits;
		state.mode = "drop";
		const offline = await build("--offline");
		expect(offline.code).toBe(0);
		expect(offline.stdout).toContain("fetch  0 from the network, 1 from the cache");
		expect(await out()).toBe("1");
		expect(state.hits).toBe(hits);
	}, 40000);

	it("--offline with nothing saved stops with the message, and writes no page", async () => {
		await page();
		const r = await build("--offline");
		expect(r.code).toBe(1);
		expect(r.stderr).toContain(`fetch ${origin}/books is not in the cache (--offline)`);
		expect(state.hits).toBe(0);
		await expect(readFile(join(site, "out/page.html"), "utf8")).rejects.toThrow();
	}, 30000);

	it("--refresh goes to the network and replaces the saved copy", async () => {
		await page();
		await build();
		const refreshed = await build("--refresh");
		expect(refreshed.stdout).toContain("fetch  1 from the network, 0 from the cache");
		expect(await out()).toBe("2");
		state.mode = "drop";
		await build("--offline");
		expect(await out()).toBe("2");
	}, 40000);

	it("--refresh with the server down fails and keeps the old copy", async () => {
		await page();
		await build();
		state.mode = "drop";
		const r = await build("--refresh");
		expect(r.code).toBe(1);
		await build("--offline");
		expect(await out()).toBe("1");
	}, 40000);

	it("when the network fails, a normal build uses the saved copy and warns; a 503 too", async () => {
		await page();
		await build();
		state.mode = "drop";
		const dropped = await build();
		expect(dropped.code).toBe(0);
		expect(dropped.stderr).toMatch(/fetch http:\/\/127\.0\.0\.1:\d+\/books failed \(.+\); using the copy from \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
		expect(dropped.stdout).toContain("fetch  0 from the network, 1 from the cache");
		expect(await out()).toBe("1");
		state.mode = "503";
		const down = await build();
		expect(down.stderr).toContain("failed (HTTP 503); using the copy from");
		expect(await out()).toBe("1");
	}, 40000);

	it("a 503 with nothing saved is what the page sees, and nothing is saved", async () => {
		await page();
		state.mode = "503";
		const r = await build();
		expect(r.code).toBe(0);
		expect(await out()).toBe("status 503");
		expect(await cached()).toHaveLength(0);
	}, 30000);

	it("an Authorization request is sent but never saved", async () => {
		await page(`{ Authorization: "Bearer secret-token" }`);
		const r = await build();
		expect(r.code).toBe(0);
		expect(state.seen[0].auth).toBe("Bearer secret-token");
		expect(await cached()).toHaveLength(0);
		const off = await build("--offline");
		expect(off.code).toBe(1);
		expect(off.stderr).toMatch(/can't be cached \(the "authorization" header isn't allowed/);
	}, 40000);

	it("fetchCache.headers in the config lets a header be saved, without its value on disk", async () => {
		await write("arcmoon.config.js", `export default { fetchCache: { headers: ["x-api-key"] } };`);
		await page(`{ "X-Api-Key": "SECRET-KEY-1" }`);
		await build();
		expect(state.seen[0].key).toBe("SECRET-KEY-1");
		const files = await cached();
		expect(files).toHaveLength(1);
		expect(await readFile(join(site, ".arcmoon/cache/fetch", files[0]), "utf8")).not.toMatch(/SECRET-KEY-1|x-api-key/i);
		state.mode = "drop";
		expect((await build("--offline")).code).toBe(0);
	}, 40000);

	it("both flags together, and a bad fetchCache setting, stop before anything is built", async () => {
		await page();
		const both = await build("--offline", "--refresh");
		expect(both.code).toBe(1);
		expect(both.stderr).toMatch(/--offline and --refresh can't be used together/);
		await write("arcmoon.config.js", `export default { fetchCache: { headers: "x-api-key" } };`);
		const bad = await build();
		expect(bad.code).toBe(1);
		expect(bad.stderr).toMatch(/list of header names/);
		expect(state.hits).toBe(0);
	}, 40000);

	it("-p uses the cache too, and a page without fetch prints no fetch line", async () => {
		await page();
		await build();
		state.mode = "drop";
		const printed = await arcmoon("build", "data/page.arcm", "-p", "--offline");
		expect(printed.stdout).toContain("n=1");
		const plain = await arcmoon("build", "pages/index.arcm", "-o", "out");
		expect(plain.stdout).not.toContain("fetch  ");
	}, 40000);

	it("is in the help", async () => {
		const help = (await arcmoon("--help")).stdout;
		expect(help).toMatch(/--offline\s+Use saved fetch results only/);
		expect(help).toMatch(/--refresh\s+Fetch again and replace saved results/);
	}, 20000);
});

describe("arcmoon search and packages", () => {
	const pkg = async (name, field, files) => {
		await mkdir(join(site, "node_modules", name), { recursive: true });
		await writeFile(join(site, "node_modules", name, "package.json"), JSON.stringify({ name, version: "2.1.0", ...(field === undefined ? {} : { arcmoon: field }) }));
		for (const f of files) {
			await mkdir(join(site, "node_modules", name, f, ".."), { recursive: true });
			await writeFile(join(site, "node_modules", name, f), "[p]x[end]");
		}
	};
	const setup = async () => {
		await pkg("icons-a", { dir: "icons" }, ["icons/copy.arcm", "icons/copyright.arcm", "icons/home.arcm"]);
		await pkg("icons-b", { dir: "icons" }, ["icons/outline/copy.arcm", "icons/outline/copy-off.arcm", "icons/filled/copy.arcm"]);
		await pkg("lodash", undefined, ["x.arcm"]);
	};

	it("packages lists the ArcMoon packages with their file counts, and skips the rest", async () => {
		await setup();
		const r = await arcmoon("packages");
		expect(r.code).toBe(0);
		expect(r.stdout).toMatch(/icons-a\s+2\.1\.0\s+3 \.arcm files\s+in icons\//);
		expect(r.stdout).toMatch(/icons-b\s+2\.1\.0\s+3 \.arcm files/);
		expect(r.stdout).not.toContain("lodash");
	}, 20000);

	it("search shows each match with the line to paste, nested folders included", async () => {
		await setup();
		const r = await arcmoon("search", "copy");
		expect(r.code).toBe(0);
		expect(r.stdout).toMatch(/icons-a\s+2\.1\.0\s+2 matches/);
		expect(r.stdout).toContain(`[import = Copy: "icons-a/copy.arcm" !]`);
		expect(r.stdout).toContain(`[import = OutlineCopy: "icons-b/outline/copy.arcm" !]`);
		expect(r.stdout).toContain(`[import = FilledCopy: "icons-b/filled/copy.arcm" !]`);
		expect(r.stdout).not.toContain("home");
		expect(r.stdout).not.toContain("lodash");
	}, 20000);

	it("narrows to a package (last word, or --in) and by folder", async () => {
		await setup();
		const byWord = await arcmoon("search", "copy", "icons-b");
		expect(byWord.stdout).toContain("icons-b");
		expect(byWord.stdout).not.toContain("icons-a");
		const byFlag = await arcmoon("search", "copy", "--in", "icons-a");
		expect(byFlag.stdout).not.toContain("icons-b");
		const folder = await arcmoon("search", "outline", "copy");
		expect(folder.stdout).toContain("outline/copy");
		expect(folder.stdout).not.toContain("filled/copy");
		expect(folder.stdout).not.toContain("icons-a");
		expect((await arcmoon("search", "copy", "--in=icons-a")).stdout).not.toContain("icons-b");
	}, 30000);

	it("shows 20 matches per package and says how many more; --all shows them", async () => {
		await pkg("big", { dir: "i" }, Array.from({ length: 25 }, (_, n) => `i/copy-${String(n).padStart(2, "0")}.arcm`));
		const r = await arcmoon("search", "copy");
		expect(r.stdout).toMatch(/big\s+2\.1\.0\s+25 matches, first 20/);
		expect(r.stdout).toContain("+5 more (--all shows every match");
		expect(r.stdout.match(/\[import = /g)).toHaveLength(20);
		const all = await arcmoon("search", "copy", "--all");
		expect(all.stdout.match(/\[import = /g)).toHaveLength(25);
		expect(all.stdout).not.toContain("more (--all");
	}, 30000);

	it("no match exits 1 and names where it looked", async () => {
		await setup();
		const r = await arcmoon("search", "zzz");
		expect(r.code).toBe(1);
		expect(r.stdout).toContain(`No file matches "zzz" in 2 packages (icons-a, icons-b).`);
		expect((await arcmoon("search", "zzz", "icons-a")).stdout).toContain(`in icons-a.`);
	}, 30000);

	it("clear errors: no text, no packages, unknown package, unknown option", async () => {
		expect((await arcmoon("search")).stderr).toMatch(/missing text to search for/);
		expect((await arcmoon("search", "copy")).stderr).toMatch(/no ArcMoon packages in node_modules/);
		await setup();
		const unknown = await arcmoon("search", "copy", "--in", "nope");
		expect(unknown.code).toBe(1);
		expect(unknown.stderr).toMatch(/"nope" is not an installed ArcMoon package\. Installed: icons-a, icons-b/);
		expect((await arcmoon("search", "copy", "--in")).stderr).toMatch(/missing package name after --in/);
		expect((await arcmoon("search", "copy", "--fast")).stderr).toMatch(/unknown option for search: --fast/);
		expect((await arcmoon("packages", "x")).stderr).toMatch(/takes no arguments/);
		expect((await arcmoon("packages", "--x")).stderr).toMatch(/unknown option for packages/);
	}, 40000);

	it("packages with none installed says so, and a package whose dir leaves it is a warning, not a crash", async () => {
		expect((await arcmoon("packages")).stdout).toMatch(/No ArcMoon packages in node_modules/);
		await pkg("sneaky", { dir: "../other" }, []);
		const r = await arcmoon("packages");
		expect(r.code).toBe(0);
		expect(r.stdout).toMatch(/⚠ sneaky\s+"arcmoon": \{ "dir": "\.\.\/other" \} leaves the package/);
	}, 30000);

	it("shows whether each package is trusted, and the command when it isn't", async () => {
		await setup();
		const before = await arcmoon("search", "copy");
		expect(before.stdout).toMatch(/icons-a\s+2\.1\.0\s+2 matches\s+not trusted/);
		expect(before.stdout).toContain("run arcmoon trust icons-a before building with it");
		expect((await arcmoon("packages")).stdout).toMatch(/icons-a.*not trusted/);

		expect((await arcmoon("trust", "icons-a")).code).toBe(0);
		const after = await arcmoon("search", "copy");
		expect(after.stdout).toMatch(/icons-a\s+2\.1\.0\s+2 matches\s+trusted/);
		expect(after.stdout).not.toContain("arcmoon trust icons-a");
		expect(after.stdout).toMatch(/icons-b\s+2\.1\.0\s+3 matches\s+not trusted/);
		const list = (await arcmoon("packages")).stdout;
		expect(list).toMatch(/icons-a.*\btrusted$/m);
		expect(list).toMatch(/icons-b.*not trusted$/m);
	}, 40000);

	it("--trusted keeps only trusted packages, and says so when there are none", async () => {
		await setup();
		const none = await arcmoon("search", "copy", "--trusted");
		expect(none.code).toBe(1);
		expect(none.stdout).toMatch(/No trusted ArcMoon packages\. Trust one with: arcmoon trust <package>/);

		await arcmoon("trust", "icons-b");
		const some = await arcmoon("search", "copy", "--trusted");
		expect(some.code).toBe(0);
		expect(some.stdout).toContain("icons-b");
		expect(some.stdout).not.toContain("icons-a");
		const named = await arcmoon("search", "copy", "--trusted", "--in", "icons-a");
		expect(named.code).toBe(1);
		expect(named.stdout).toContain(`No trusted ArcMoon package named "icons-a"`);
	}, 40000);

	it("autoTrust: no-code is shown for packages not listed, and --trusted keeps them", async () => {
		await setup();
		await writeFile(join(site, "arcmoon.config.js"), `export default { autoTrust: "no-code" };`);
		const r = await arcmoon("search", "copy");
		expect(r.stdout).toMatch(/icons-a.*auto-trust: no-code/);
		expect(r.stdout).toContain(`builds if it has no code (autoTrust: "no-code"); otherwise run arcmoon trust icons-a`);
		expect((await arcmoon("search", "copy", "--trusted")).stdout).toContain("icons-a");
		expect((await arcmoon("packages")).stdout).toMatch(/icons-b.*auto-trust: no-code/);
	}, 40000);

	it("is in the help", async () => {
		const help = (await arcmoon("--help")).stdout;
		expect(help).toMatch(/packages\s+List installed ArcMoon packages/);
		expect(help).toMatch(/search <text> \[package\]\s+Find \.arcm files by name/);
	}, 20000);
});
