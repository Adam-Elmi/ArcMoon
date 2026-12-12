#!/usr/bin/env node

import path from "node:path";
import { buildIcons, convertSvgFile, svgToArcMoon } from "./index.js";

const args = process.argv.slice(2);
const usage = `Arci — build ArcMoon icon components from installed SVG packages

Usage:
  arci build <npm-package> [--out DIR] [--alias NAME] [--svg-dir DIR]
  arci convert <file.svg | -> [--out FILE] [--force]

Examples:
  arci build lucide-static          every icon of an npm package
  arci convert logo.svg             one file: writes logo.arcm
  arci convert - < logo.svg         SVG from stdin: prints the .arcm text
`;

if (args.includes("-h") || args.includes("--help")) {
	console.log(usage);
	process.exit(0);
}

if (args[0] === "convert") {
	const rest = args.slice(1);
	let input;
	let out;
	let force = false;
	for (let i = 0; i < rest.length; i++) {
		const [key, inline] = rest[i].split("=", 2);
		if (key === "--force") force = true;
		else if (key === "--out") {
			out = inline ?? rest[++i];
			if (!out || out.startsWith("--")) {
				console.error(`Missing value for --out\n\n${usage}`);
				process.exit(2);
			}
		} else if (rest[i] !== "-" && rest[i].startsWith("-")) {
			console.error(`Unknown option: ${key}\n\n${usage}`);
			process.exit(2);
		} else if (input === undefined) input = rest[i];
		else {
			console.error(`Too many files: give one SVG file\n\n${usage}`);
			process.exit(2);
		}
	}
	if (!input) {
		console.error(usage);
		process.exit(2);
	}
	try {
		if (input === "-") {
			const chunks = [];
			for await (const chunk of process.stdin) chunks.push(chunk);
			const contents = svgToArcMoon(Buffer.concat(chunks).toString("utf8"), { filename: "stdin" });
			if (out) {
				const { writeFile } = await import("node:fs/promises");
				await writeFile(out, contents);
			} else process.stdout.write(contents);
		} else {
			const result = await convertSvgFile({ input, out, force });
			const rel = path.relative(process.cwd(), result.to).split(path.sep).join("/");
			console.log(`Wrote ${rel}\n\nExample import:\n\n  [import = ${result.name}: "${rel.startsWith(".") ? rel : `./${rel}`}" !]`);
		}
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
	process.exit(process.exitCode ?? 0);
}

if (args[0] !== "build" || !args[1]) {
	console.error(usage);
	process.exit(2);
}

const options = { packageName: args[1] };
for (let i = 2; i < args.length; i++) {
	const [key, inline] = args[i].split("=", 2);
	const values = { "--out": "outDir", "--alias": "alias", "--svg-dir": "svgDir" };
	if (!(key in values)) {
		console.error(`Unknown option: ${key}\n\n${usage}`);
		process.exit(2);
	}
	const value = inline ?? args[++i];
	if (!value || value.startsWith("--")) {
		console.error(`Missing value for ${key}\n\n${usage}`);
		process.exit(2);
	}
	options[values[key]] = value;
}

try {
	const result = await buildIcons(options);
	console.log(`Built ${result.count} ArcMoon icon components from ${result.packageName} → ${path.relative(process.cwd(), result.targetRoot) || "."}`);
	console.log(`\nAdd this alias to arcmoon.config.js:\n\n  importAliases: {\n    "${result.alias}": "./${path.relative(process.cwd(), result.outputRoot).split(path.sep).join("/")}"\n  }`);
	if (result.first) {
		console.log(`\nExample import:\n\n  [import = ${result.first.name}: "${result.first.importPath}" !]`);
	}
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
