// ###################
// search / packages: find .arcm files in the ArcMoon packages installed in node_modules.
// Reads folder and file names only: no file is read and nothing runs.
// ###################

import path from "node:path";
import pc from "picocolors";
import { cliError } from "../helpers/errors.js";
import { loadConfig } from "../helpers/config.js";
import { dim } from "../helpers/report.js";
import { findPackages, listArcmFiles, searchFiles, importLine } from "../../node/packages.js";
import { readTrust } from "../../node/protector.js";

const LIMIT = 20;
const plural = (n, word) => `${n.toLocaleString("en-US")} ${n === 1 ? word : /(ch|sh|s|x)$/.test(word) ? `${word}es` : `${word}s`}`;

// ###################
// Is a package trusted? Looked up by name in arcmoon.trust.json: hashing every file of a 2,000-icon package would make
// a search slow. The hash is still checked at build time, so a package that changed since is caught there.
//   "trusted"  listed in arcmoon.trust.json
//   "auto"     not listed, but autoTrust: "no-code" trusts it at build if it has no code
//   "not"      not trusted: the build stops until `arcmoon trust <name>`
// ###################
export const trustState = (name, trusted, autoTrust) => (Object.hasOwn(trusted, name) ? "trusted" : autoTrust === "no-code" ? "auto" : "not");

const badge = (state) => (state === "trusted" ? pc.green("trusted") : state === "auto" ? pc.yellow(`auto-trust: no-code`) : pc.yellow("not trusted"));
const hint = (state, name) =>
	state === "not" ? `  ${dim("run")} ${pc.green(`arcmoon trust ${name}`)} ${dim("before building with it")}` : state === "auto" ? `  ${dim(`builds if it has no code (autoTrust: "no-code"); otherwise run arcmoon trust ${name}`)}` : null;

const trustInfo = async () => ({ trusted: (await readTrust(process.cwd())).templates ?? {}, autoTrust: (await loadConfig()).autoTrust });

// ###################
// arcmoon search <words…> [<package>] [--in <package>] [--all] [--trusted]
// The last word is a package filter when it is the name of an installed package.
// ###################
export function parseSearchArgs(args) {
	const words = [];
	let all = false;
	let onlyTrusted = false;
	let only = null;
	for (let i = 0; i < args.length; i++) {
		const a = args[i];
		if (a === "--all") all = true;
		else if (a === "--trusted") onlyTrusted = true;
		else if (a === "--in") only = args[++i] ?? "";
		else if (a.startsWith("--in=")) only = a.slice("--in=".length);
		else if (a.startsWith("-")) throw new Error(`unknown option for search: ${a}`);
		else words.push(a);
	}
	if (only !== null && !only.trim()) throw new Error("missing package name after --in");
	return { words, all, onlyTrusted, only };
}

const short = (p) => path.relative(process.cwd(), p) || ".";

export async function runSearch(args) {
	let options;
	try {
		options = parseSearchArgs(args);
	} catch (err) {
		cliError(err);
	}
	try {
		const packages = await findPackages();
		const names = packages.map((p) => p.name);
		let { words, only } = options;
		// "arcmoon search copy arci-icons-tabler": the last word is a package, when one is installed with that name
		if (only === null && words.length > 1 && names.includes(words.at(-1))) only = words.pop();
		const query = words.join(" ").trim();
		if (!query) cliError("missing text to search for: arcmoon search <text> [package]");
		if (!packages.length) cliError(`no ArcMoon packages in node_modules (looked from ${short(process.cwd())} and the folders above). A package counts when its package.json has an "arcmoon" field`);
		let chosen = packages;
		if (only !== null) {
			chosen = packages.filter((p) => p.name === only);
			if (!chosen.length) cliError(`"${only}" is not an installed ArcMoon package. Installed: ${names.join(", ")}`);
		}

		const { trusted, autoTrust } = await trustInfo();
		const state = (pkg) => trustState(pkg.name, trusted, autoTrust);
		if (options.onlyTrusted) {
			chosen = chosen.filter((p) => state(p) !== "not");
			if (!chosen.length) {
				console.log(pc.yellow(`No trusted ArcMoon package${only !== null ? ` named "${only}"` : "s"}. Trust one with: arcmoon trust <package>  (or arcmoon trust --pending <file|dir> for the ones a build needs)`));
				process.exitCode = 1;
				return;
			}
		}

		let found = 0;
		for (const pkg of chosen) {
			if (pkg.problem) {
				console.log(`${pc.yellow("⚠")} ${pkg.name}: ${pkg.problem}`);
				continue;
			}
			const matches = searchFiles(await listArcmFiles(pkg), query);
			if (!matches.length) continue;
			found += matches.length;
			const shown = options.all ? matches : matches.slice(0, LIMIT);
			console.log(`${pc.bold(pc.cyan(pkg.name))}${pkg.version ? dim(`  ${pkg.version}`) : ""}  ${dim(plural(matches.length, "match") + (matches.length === shown.length ? "" : `, first ${shown.length}`))}  ${badge(state(pkg))}`);
			const note = hint(state(pkg), pkg.name);
			if (note) console.log(note);
			const width = Math.max(...shown.map((m) => m.replace(/\\.arcm$/, "").length));
			for (const m of shown) console.log(`  ${m.replace(/\\.arcm$/, "").padEnd(width)}  ${dim(importLine(pkg.name, m))}`);
			if (shown.length < matches.length) console.log(`  ${dim(`+${matches.length - shown.length} more (--all shows every match, or add words to narrow it)`)}`);
			console.log("");
		}
		if (!found) {
			console.log(pc.yellow(`No file matches "${query}" in ${chosen.length === 1 ? chosen[0].name : plural(chosen.length, "package") + ` (${chosen.map((p) => p.name).join(", ")})`}.`));
			process.exitCode = 1;
		}
	} catch (err) {
		cliError(err);
	}
}

// ###################
// arcmoon packages: the installed ArcMoon packages
// ###################
export async function runPackages(args) {
	const bad = args.find((a) => a.startsWith("-"));
	if (bad) cliError(`unknown option for packages: ${bad}`);
	if (args.length) cliError("arcmoon packages takes no arguments (to look for a file: arcmoon search <text>)");
	try {
		const packages = await findPackages();
		if (!packages.length) {
			console.log(pc.yellow(`No ArcMoon packages in node_modules. A package counts when its package.json has an "arcmoon" field.`));
			return;
		}
		const { trusted, autoTrust } = await trustInfo();
		const width = Math.max(...packages.map((p) => p.name.length));
		for (const pkg of packages) {
			if (pkg.problem) {
				console.log(`${pc.yellow("⚠")} ${pkg.name.padEnd(width)}  ${pkg.problem}`);
				continue;
			}
			const count = (await listArcmFiles(pkg)).length;
			const where = path.relative(pkg.packageDir, pkg.root);
			console.log(`${pc.cyan(pkg.name.padEnd(width))}  ${dim((pkg.version ?? "").padEnd(8))}  ${plural(count, ".arcm file")}${where ? dim(`  in ${where}/`) : ""}  ${badge(trustState(pkg.name, trusted, autoTrust))}`);
		}
	} catch (err) {
		cliError(err);
	}
}
