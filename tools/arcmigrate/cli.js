#!/usr/bin/env node

import { readFileSync } from "node:fs";
import path from "node:path";
import { migrateHtmlDirectory } from "./index.js";

const HELP = `ArcMigrate: HTML to ArcMoon

Usage:
  arcmigrate <html-project-dir> <output-dir> [options]

Converts .html and .htm files to .arcm and copies all other files unchanged.
Folders named node_modules and folders that start with a dot are skipped.

Options:
  --dry-run          list what would happen; write nothing
  --force            write into an output folder that already has files
  --include <name>   also copy a skipped folder, like node_modules (repeat for more)
  -v, --version      the version
  -h, --help         this help
`;

const usage = (message) => {
	console.error(`${message}\n\nUsage: arcmigrate <html-project-dir> <output-dir> [options]\nRun arcmigrate --help for the options.`);
	process.exit(2);
};

const folders = [];
const include = [];
let dryRun = false;
let force = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
	const arg = args[i];
	if (arg === "-h" || arg === "--help") {
		console.log(HELP);
		process.exit(0);
	} else if (arg === "-v" || arg === "--version") {
		console.log(JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version);
		process.exit(0);
	} else if (arg === "--dry-run") dryRun = true;
	else if (arg === "--force") force = true;
	else if (arg === "--include") {
		const name = args[++i];
		if (!name || name.startsWith("-")) usage("--include needs a folder name");
		include.push(name);
	} else if (arg.startsWith("-")) usage(`Unknown option: ${arg}`);
	else folders.push(arg);
}
if (folders.length !== 2) usage(folders.length < 2 ? "Give the folder to read and the folder to write." : "Too many folders: give only the folder to read and the folder to write.");

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

try {
	const result = await migrateHtmlDirectory(folders[0], folders[1], {
		dryRun,
		force,
		include,
		onWarning: (message) => console.warn(`Warning: ${message}`),
		onFile: dryRun ? (kind, from, to) => console.log(kind === "convert" ? `convert  ${from} -> ${to}` : `copy     ${from}`) : () => {}
	});
	const out = path.resolve(folders[1]);
	if (result.skipped.length) console.log(`Skipped: ${result.skipped.join(", ")}`);
	console.log(
		dryRun
			? `Would convert ${plural(result.converted, "HTML file")} and copy ${plural(result.copied, "other file")} to ${out}. Nothing was written.`
			: `Converted ${plural(result.converted, "HTML file")}; copied ${plural(result.copied, "other file")} to ${out}`
	);
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
