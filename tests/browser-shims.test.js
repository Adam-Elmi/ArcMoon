// ###################
// B31: the browser build's stand-ins for Node modules answer like Node, or say they can't
// Each case runs the same build-time code in Node and in the browser build
// ###################

import { describe, it, expect } from "vitest";
import ArcMoon from "../node/compiler.js";
import { compileInWorker } from "../browser/compile.js";

// a new URL for every module, as a browser makes (Node would reuse a module with the same URL, and the fs of the first test)
let counter = 0;
const toModuleURL = (code) => `data:text/javascript;base64,${Buffer.from(`${code}\n// ${counter++}`).toString("base64")}`;
const text = (node) => (node.type === "text" || node.type === "raw" ? node.value : (node.children ?? []).map(text).join(""));

// the page's text from each build, or the error message
const inNode = async (src, files) => new ArcMoon({ src: `${src}`, cwd: process.cwd() }).compile().then((h) => h.replace(/<\/?p>/g, ""), (e) => `ERROR ${e.message}`);
const inBrowser = async (src, files = {}) => compileInWorker({ src, files }, { toModuleURL }).then((r) => text(r.tree), (e) => `ERROR ${e.message}`);
const both = async (code, files) => {
	const src = `\${ ${code} }$`.replace(/\$\{ ([\s\S]*?) \}\$$/, (_, c) => `\${ ${c.replace(/;\s*$/, "")}; }$[p]\${ out }$[end]`);
	return { node: await inNode(src), browser: await inBrowser(src, files) };
};

const onWindows = process.platform === "win32";

// The browser build always has posix paths. Node's own `path` is win32 on Windows, so there it is only
// compared through path.posix; the rest is checked against the fixed answer.
const same = async (code, expected) => {
	const { node, browser } = await both(code);
	if (expected !== undefined) expect(browser).toBe(expected);
	if (!onWindows || expected === undefined) expect(browser).toBe(node);
};

describe("path", () => {
	it("the module is the posix path", () => same(`import path from "path"; const out = [path.posix === path, path.posix.posix === path.posix, typeof path.win32].join();`, "true,true,object"));
	it("separators", () => same(`import path from "node:path"; const out = [path.sep, path.delimiter, path.posix.sep, path.win32.sep, path.win32.delimiter].join(" ");`, "/ : / \\ ;"));
	it("named functions, through path.posix: the same in Node and in the browser build", () =>
		same(`import { posix } from "node:path"; const { join, resolve, basename, extname, dirname, relative, normalize, isAbsolute, parse, format } = posix; const out = [join("/a", "../b", "c.txt"), basename("/x/y.md", ".md"), extname("a/b.js"), dirname("/a/b/c"), relative("/a/b", "/a/c"), normalize("/a//b/./c/.."), isAbsolute("/x"), JSON.stringify(parse("/h/u/f.txt")), format({ dir: "/d", base: "f.x" })].join("|");`));
	it("an object that points to itself can't be turned into JSON, in both", async () => {
		const { node, browser } = await both(`import path from "path"; const out = JSON.stringify(path).length;`);
		expect(node).toMatch(/circular/i);
		expect(browser).toMatch(/circular/i);
	});

	it("path.win32 has the Windows separators; its functions say they aren't available", async () => {
		const { browser } = await both(`import path from "path"; let out; try { out = path.win32.join("a", "b"); } catch (e) { out = e.message; }`);
		expect(browser).toBe("path.win32.join is not available in the browser (use path.posix)");
	});

	it("the pathe extras that Node doesn't have are not exported", async () => {
		const { browser } = await both(`import path from "path"; const out = String("normalizeString" in path);`);
		expect(browser).toBe("false");
	});
});

describe("fs", () => {
	it("every fs function exists; the ones that can't work say so when called", async () => {
		const { browser } = await both(
			`import fs, { writeFileSync, readdirSync } from "fs"; import { writeFile, readdir } from "fs/promises"; let out = [typeof fs.mkdirSync, typeof writeFileSync, typeof writeFile, typeof fs.promises.rm].join(); for (const f of [() => writeFileSync("x", "y"), () => fs.statSync("x"), () => readdir("/")]) { try { await f(); } catch (e) { out += "|" + e.message; } }`
		);
		expect(browser.startsWith("function,function,function,function")).toBe(true);
		const messages = browser.split("|").slice(1);
		expect(messages).toHaveLength(3);
		for (const m of messages) expect(m).toMatch(/^fs(\.promises)?\.\w+ is not available in the browser \(only readFileSync, existsSync, and promises\.readFile and promises\.access exist, reading the virtual files\)$/);
		expect(messages[0]).toContain("fs.writeFileSync");
	});

	it("what exists still reads the virtual files", async () => {
		const { browser } = await both(`import fs from "fs"; import { readFile, access } from "fs/promises"; await access("/a.txt"); const out = [fs.existsSync("/a.txt"), fs.readFileSync("/a.txt", "utf8"), await readFile("/a.txt", "utf8")].join();`, { "a.txt": "hi" });
		expect(browser).toBe("true,hi,hi");
	});

	it("the callback form of readFile isn't pretended", async () => {
		const { browser } = await both(`import fs from "fs"; let out; try { fs.readFile("/a.txt", () => {}); } catch (e) { out = e.message.slice(0, 43); }`, { "a.txt": "hi" });
		expect(browser).toBe("fs.readFile is not available in the browser");
	});
});

describe("url", () => {
	// Node on Windows wants a drive letter in a file URL, so there only the browser answer is checked
	it("fileURLToPath decodes", () => same(`import { fileURLToPath } from "url"; const out = fileURLToPath("file:///a%20b/c%23d");`, "/a b/c#d"));
	it("pathToFileURL encodes", () => same(`import { pathToFileURL } from "url"; const out = pathToFileURL("/a b/c#d?e").href;`, "file:///a%20b/c%23d%3Fe"));
	it("URL and URLSearchParams: the same in Node and in the browser build", () =>
		same(`import { URL as U, URLSearchParams as S } from "node:url"; const out = [new U("https://x.test/p?q=1").searchParams.get("q"), new S({ a: "1" }).toString()].join();`, "1,a=1"));

	it("a URL that isn't a file URL is refused, as in Node", async () => {
		const { node, browser } = await both(`import { fileURLToPath } from "url"; let out; try { fileURLToPath("https://example.com/x"); } catch (e) { out = e.constructor.name + ": " + e.message; }`);
		expect(browser).toBe(node);
	});

	it("the old url functions say they aren't available", async () => {
		const { browser } = await both(`import url from "url"; let out; try { url.parse("http://x.test"); } catch (e) { out = e.message; }`);
		expect(browser).toBe("url.parse is not available in the browser (use new URL())");
	});
});
