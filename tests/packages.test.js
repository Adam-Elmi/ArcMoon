// ###################
// Installed ArcMoon packages: find them, list their .arcm files, search
// ###################

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trustState } from "../cli/commands/search.js";
import { findPackages, listArcmFiles, aliasFor, importLine, searchFiles, arcmoonDir } from "../node/packages.js";

let dir;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "arcmoon-pkgs-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const put = async (path, text = "") => {
	await mkdir(join(dir, path, ".."), { recursive: true });
	await writeFile(join(dir, path), text);
};
const pkg = (where, name, field, extra = {}) => put(`${where}/node_modules/${name}/package.json`, JSON.stringify({ name, version: "1.0.0", ...(field === undefined ? {} : { arcmoon: field }), ...extra }));

describe("arcmoonDir", () => {
	it("reads the arcmoon field", async () => {
		await pkg(".", "a", true);
		await pkg(".", "b", { dir: "icons" });
		await pkg(".", "c", {});
		await pkg(".", "d");
		await pkg(".", "e", ["x"]);
		await pkg(".", "f", "yes");
		await put("node_modules/g/package.json", "{ not json");
		const at = (n) => arcmoonDir(join(dir, "node_modules", n));
		expect([at("a"), at("b"), at("c"), at("d"), at("e"), at("f"), at("g"), at("missing")]).toEqual(["", "icons", "", null, null, null, null, null]);
	});
});

describe("findPackages", () => {
	it("finds packages with an arcmoon field, scoped ones too, and nothing else", async () => {
		await pkg(".", "arci-icons", { dir: "icons" });
		await pkg(".", "@me/ui", true);
		await pkg(".", "lodash");
		await pkg(".", ".hidden", true);
		await put("node_modules/notapackage/readme.txt", "x");
		const found = await findPackages(dir);
		expect(found.map((p) => p.name)).toEqual(["@me/ui", "arci-icons"]);
		expect(found[1]).toMatchObject({ version: "1.0.0", root: join(dir, "node_modules/arci-icons/icons"), problem: null });
		expect(found[0].root).toBe(join(dir, "node_modules/@me/ui"));
	});

	it("looks in the folders above too, and the nearest copy wins", async () => {
		await pkg(".", "shared", true);
		await pkg(".", "outer-only", true);
		await pkg("app", "shared", { dir: "src" }, { version: "2.0.0" });
		const found = await findPackages(join(dir, "app"));
		const shared = found.find((p) => p.name === "shared");
		expect(shared.version).toBe("2.0.0");
		expect(shared.root).toBe(join(dir, "app/node_modules/shared/src"));
		expect(found.map((p) => p.name)).toContain("outer-only");
	});

	it("follows a linked package (npm link, workspaces)", async () => {
		await pkg("real", "linked", true);
		await mkdir(join(dir, "app/node_modules"), { recursive: true });
		await symlink(join(dir, "real/node_modules/linked"), join(dir, "app/node_modules/linked"), "dir");
		expect((await findPackages(join(dir, "app"))).map((p) => p.name)).toContain("linked");
	});

	it("a dir that leaves the package is a problem and lists nothing", async () => {
		await pkg(".", "sneaky", { dir: "../other" });
		await pkg(".", "abs", { dir: "/etc" });
		await put("node_modules/other/x.arcm", "[p]x[end]");
		const found = await findPackages(dir);
		expect(found.map((p) => [p.name, Boolean(p.problem)])).toEqual([["abs", true], ["sneaky", true]]);
		expect(found.find((p) => p.name === "sneaky").problem).toMatch(/leaves the package/);
		for (const p of found) expect(await listArcmFiles(p)).toEqual([]);
	});

	it("no node_modules at all is an empty list", async () => {
		expect(await findPackages(dir)).toEqual([]);
	});
});

describe("listArcmFiles", () => {
	it("walks folders at any depth, and lists paths as an import writes them", async () => {
		await pkg(".", "ui", { dir: "icons" });
		for (const f of ["icons/home.arcm", "icons/outline/copy.arcm", "icons/outline/deep/a/b.arcm", "icons/filled/copy.arcm"]) await put(`node_modules/ui/${f}`);
		const [p] = await findPackages(dir);
		expect(await listArcmFiles(p)).toEqual(["filled/copy.arcm", "home.arcm", "outline/copy.arcm", "outline/deep/a/b.arcm"]);
	});

	it("only .arcm files inside dir, and not node_modules, hidden folders, or other files", async () => {
		await pkg(".", "ui", { dir: "icons" });
		for (const f of ["icons/a.arcm", "icons/a.svg", "icons/readme.md", "icons/.secret/x.arcm", "icons/node_modules/y/z.arcm", "outside.arcm", "src/b.arcm", "icons/.hidden.arcm"]) await put(`node_modules/ui/${f}`);
		const [p] = await findPackages(dir);
		expect(await listArcmFiles(p)).toEqual(["a.arcm"]);
	});

	it("a package whose root is the folder lists everything under it", async () => {
		await pkg(".", "ui", true);
		await put("node_modules/ui/Button.arcm");
		await put("node_modules/ui/forms/Input.arcm");
		await put("node_modules/ui/node_modules/dep/Nope.arcm");
		expect(await listArcmFiles((await findPackages(dir))[0])).toEqual(["Button.arcm", "forms/Input.arcm"]);
	});

	it("does not follow a link to a folder (it could loop)", async () => {
		await pkg(".", "ui", true);
		await put("node_modules/ui/a.arcm");
		await symlink(join(dir, "node_modules/ui"), join(dir, "node_modules/ui/loop"), "dir");
		expect(await listArcmFiles((await findPackages(dir))[0])).toEqual(["a.arcm"]);
	});
});

describe("aliasFor and importLine", () => {
	it.each([
		["copy.arcm", "Copy"],
		["outline/copy.arcm", "OutlineCopy"],
		["lucide/file-volume-2.arcm", "LucideFileVolume2"],
		["0.arcm", "Icon0"],
		["outline/2fa.arcm", "Outline2fa"],
		["a_b.c-d.arcm", "ABCD"],
		["Button.arcm", "Button"]
	])("%s is %s", (path, alias) => expect(aliasFor(path)).toBe(alias));

	it("is a valid component name for every file name", () => {
		for (const p of ["1.arcm", "-x.arcm", "é/ü.arcm", "9/9.arcm", "a b.arcm"]) expect(aliasFor(p)).toMatch(/^[A-Za-z][A-Za-z0-9]*$/);
	});

	it("the import line is what you paste", () => {
		expect(importLine("arci-icons-tabler", "outline/copy.arcm")).toBe(`[import = OutlineCopy: "arci-icons-tabler/outline/copy.arcm" !]`);
		expect(importLine("@me/ui", "Button.arcm")).toBe(`[import = Button: "@me/ui/Button.arcm" !]`);
	});
});

describe("searchFiles", () => {
	const files = ["copy.arcm", "copyright.arcm", "file-copy.arcm", "outline/copy.arcm", "outline/copy-off.arcm", "outline/clipboard.arcm", "filled/copy.arcm", "Button.arcm"];

	it("an exact name first, then names starting with it, then names containing it", () => {
		expect(searchFiles(files, "copy")).toEqual(["copy.arcm", "filled/copy.arcm", "outline/copy.arcm", "copyright.arcm", "outline/copy-off.arcm", "file-copy.arcm"]);
	});

	it("ignores case and the .arcm ending", () => {
		expect(searchFiles(files, "COPY.ARCM")).toEqual([]);
		expect(searchFiles(files, "button")).toEqual(["Button.arcm"]);
		expect(searchFiles(files, "  BUTTON  ")).toEqual(["Button.arcm"]);
	});

	it("every word must match: a folder and a name together", () => {
		expect(searchFiles(files, "outline copy")).toEqual(["outline/copy.arcm", "outline/copy-off.arcm"]);
		expect(searchFiles(files, "outline/copy")).toEqual(["outline/copy.arcm", "outline/copy-off.arcm"]);
		expect(searchFiles(files, "filled copy")).toEqual(["filled/copy.arcm"]);
		expect(searchFiles(files, "copy off")).toEqual(["outline/copy-off.arcm"]);
	});

	it("a folder name alone lists that folder's files, shorter paths first", () => {
		expect(searchFiles(files, "outline")).toEqual(["outline/copy.arcm", "outline/copy-off.arcm", "outline/clipboard.arcm"]);
		expect(searchFiles([...files, "outline.arcm"], "outline")[0]).toBe("outline.arcm"); // a file named like it comes first
	});

	it("nothing to search for, or nothing found, is empty", () => {
		expect(searchFiles(files, "")).toEqual([]);
		expect(searchFiles(files, " / ")).toEqual([]);
		expect(searchFiles(files, "zzz")).toEqual([]);
		expect(searchFiles([], "copy")).toEqual([]);
	});

	it("special characters are just text", () => {
		expect(searchFiles(files, "co.*")).toEqual([]);
		expect(searchFiles(files, "(")).toEqual([]);
	});
});

// the icon packages live in the ArcMoon-Tools repo, next to this one; the test is skipped when it is not there
const tools = join(import.meta.dirname, "../../ArcMoon-Tools");
describe.skipIf(!existsSync(join(tools, "arci-icons-tabler/icons")) || !existsSync(join(tools, "arci-icons-fontawesome-free/icons")))("the real icon packages", () => {
	it("copy finds the icons in both, nested folders included, and each import resolves to a real file", async () => {
		await mkdir(join(dir, "node_modules"), { recursive: true });
		for (const name of ["arci-icons-tabler", "arci-icons-fontawesome-free"]) await symlink(join(tools, name), join(dir, "node_modules", name), "dir");
		const found = await findPackages(dir);
		expect(found.map((p) => p.name)).toEqual(["arci-icons-fontawesome-free", "arci-icons-tabler"]);
		const result = {};
		for (const p of found) result[p.name] = searchFiles(await listArcmFiles(p), "copy");
		expect(result["arci-icons-fontawesome-free"].slice(0, 2)).toEqual(["copy.arcm", "copyright.arcm"]);
		expect(result["arci-icons-tabler"]).toEqual(expect.arrayContaining(["outline/copy.arcm", "outline/copy-off.arcm", "outline/copy-plus.arcm"]));
		expect(result["arci-icons-tabler"].some((p) => p.includes("/"))).toBe(true);
		// what the import line says is a file the compiler can load
		for (const [name, paths] of Object.entries(result)) {
			const p = found.find((x) => x.name === name);
			for (const path of paths.slice(0, 5)) expect(existsSync(join(p.root, path))).toBe(true);
		}
	});
});

describe("trustState", () => {
	it("trusted when listed, auto when autoTrust is no-code, otherwise not", () => {
		const listed = { "icons-a": { hash: "sha256-x" }, "@me/ui": {} };
		expect(trustState("icons-a", listed, undefined)).toBe("trusted");
		expect(trustState("@me/ui", listed, "no-code")).toBe("trusted"); // listed wins
		expect(trustState("other", listed, "no-code")).toBe("auto");
		expect(trustState("other", listed, undefined)).toBe("not");
		expect(trustState("other", listed, "everything")).toBe("not"); // only "no-code" counts
		expect(trustState("toString", {}, undefined)).toBe("not"); // not a property of Object.prototype
		expect(trustState("constructor", Object.create(null), undefined)).toBe("not");
	});
});
