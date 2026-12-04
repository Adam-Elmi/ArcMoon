// ###################
// Command line: arcmoon-format [options] <file|folder>...
// run(argv, io) returns the exit code: 0 fine, 1 --check found files, 2 failure or bad options
// ###################

import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { formatWithWarnings } from "./format.js";
import { FormatError } from "./scan.js";
import { OptionsError } from "./options.js";
import { findConfig, resolveConfig } from "./node.js";

const { version } = createRequire(import.meta.url)("../package.json");

const HELP = `Usage: arcmoon-format [options] <file|folder>...

Formats .arcm source. A single file is printed; use --write or --check for more.

  -w, --write            Write the result back to the files
  -c, --check            List files that are not formatted; exit 1 if any
      --stdin            Read the source from stdin
      --stdin-filepath   File name for --stdin (finds the config; default: this folder)
      --config <file>    Use this .arcmoon-format.json
  -h, --help             Show this help
  -v, --version          Show the version

Options go in .arcmoon-format.json: tabWidth, useTabs, printWidth, js, css.
A file whose first line is "# arcmoon-format-ignore-file" is skipped.
`;

const SKIP_DIRS = new Set(["node_modules", "dist"]);
const IGNORE_FILE = "# arcmoon-format-ignore-file";

class UsageError extends Error {}

function parseArgs(argv) {
	const args = { paths: [], write: false, check: false, stdin: false, stdinFilepath: null, config: null, help: false, version: false };
	const SHORT = { "-w": "write", "-c": "check", "-h": "help", "-v": "version" };
	const LONG = { "--write": "write", "--check": "check", "--stdin": "stdin", "--help": "help", "--version": "version" };
	const VALUE = { "--stdin-filepath": "stdinFilepath", "--config": "config" };

	for (let i = 0; i < argv.length; i++) {
		let arg = argv[i];
		let inline = null;
		const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
		if (eq !== -1) [arg, inline] = [arg.slice(0, eq), arg.slice(eq + 1)];

		if (SHORT[arg] || LONG[arg]) {
			if (inline !== null) throw new UsageError(`${arg} takes no value`);
			args[SHORT[arg] ?? LONG[arg]] = true;
		} else if (VALUE[arg]) {
			const value = inline ?? argv[++i];
			if (value === undefined || value === "") throw new UsageError(`${arg} needs a value`);
			args[VALUE[arg]] = value;
		} else if (arg.startsWith("-") && arg !== "-") {
			throw new UsageError(`unknown option ${arg}`);
		} else {
			args.paths.push(argv[i]);
		}
	}
	return args;
}

// ###################
// Files to format: files as given, folders searched for .arcm (not node_modules, dist, or dot-folders)
// ###################
async function collect(paths, cwd, fail) {
	const files = new Set();
	const walk = async (dir) => {
		const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1));
		for (const e of entries) {
			const path = join(dir, e.name);
			if (e.isDirectory()) {
				if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) await walk(path);
			} else if (e.isFile() && e.name.endsWith(".arcm")) {
				files.add(path);
			}
		}
	};
	for (const p of paths) {
		const abs = resolve(cwd, p);
		let info;
		try {
			info = await stat(abs);
		} catch {
			fail(`${p}: no such file or folder`);
			continue;
		}
		if (info.isDirectory()) await walk(abs);
		else files.add(abs);
	}
	return [...files];
}

export async function run(argv, io) {
	const out = (s) => io.stdout(s);
	const err = (s) => io.stderr(`${s}\n`);
	let args;
	try {
		args = parseArgs(argv);
		if (!args.help && !args.version) {
			if (args.write && args.check) throw new UsageError("use --write or --check, not both");
			if (args.stdin && args.paths.length) throw new UsageError("--stdin takes no file paths");
			if (args.stdin && args.write) throw new UsageError("--write cannot be used with --stdin");
			if (args.stdinFilepath && !args.stdin) throw new UsageError("--stdin-filepath needs --stdin");
			if (!args.stdin && !args.paths.length) throw new UsageError("no files given. Try: arcmoon-format <file>");
		}
	} catch (e) {
		if (!(e instanceof UsageError)) throw e;
		err(`arcmoon-format: ${e.message}`);
		return 2;
	}
	if (args.help) return out(HELP), 0;
	if (args.version) return out(`${version}\n`), 0;

	const cwd = io.cwd ?? process.cwd();
	let failed = false;
	const fail = (message) => {
		failed = true;
		err(message);
	};
	const show = (abs) => relative(cwd, abs) || basename(abs);

	// ###################
	// Config: --config for all, else the nearest .arcmoon-format.json (looked up once per folder)
	// ###################
	const configs = new Map();
	const folders = new Map();
	const optionsFor = async (abs) => {
		const path = args.config ? resolve(cwd, args.config) : await (async () => {
			const dir = dirname(abs);
			if (!folders.has(dir)) folders.set(dir, await findConfig(abs));
			return folders.get(dir);
		})();
		if (!path) return {};
		if (!configs.has(path)) configs.set(path, resolveConfig(abs, { config: path }).then((r) => r.options));
		return configs.get(path);
	};

	const formatSource = async (abs, source) => {
		if (source.replace(/^﻿/, "").split("\n", 1)[0].trim() === IGNORE_FILE) return { ignored: true, text: source, changed: false };
		const options = await optionsFor(abs);
		const result = await formatWithWarnings(source, { ...options, filepath: abs });
		for (const w of result.warnings) {
			const where = w.line === undefined ? show(abs) : `${show(abs)}:${w.line + 1}:${w.character + 1}`;
			if (w.kind === "undone") fail(`${where}  ${w.message}`);
			else err(`${where}  warning: ${w.message}`);
		}
		return result;
	};

	const problem = (abs, e) => {
		if (e instanceof FormatError) fail(`${show(abs)}:${e.message}`);
		else if (e instanceof OptionsError) fail(e.message);
		else fail(`${show(abs)}: ${e.message}`);
	};

	// ###################
	// stdin
	// ###################
	if (args.stdin) {
		const abs = resolve(cwd, args.stdinFilepath ?? "stdin.arcm");
		const source = await io.readStdin();
		try {
			const result = await formatSource(abs, source);
			if (args.check) return failed ? 2 : result.changed ? 1 : 0;
			if (!failed) out(result.text);
		} catch (e) {
			problem(abs, e);
		}
		return failed ? 2 : 0;
	}

	const files = await collect(args.paths, cwd, fail);
	if (!args.write && !args.check) {
		if (!failed && files.length !== 1) fail("give one file to print, or use --write or --check");
		if (failed) return 2;
		const abs = files[0];
		try {
			const result = await formatSource(abs, await readFile(abs, "utf8"));
			if (!failed) out(result.text);
		} catch (e) {
			problem(abs, e);
		}
		return failed ? 2 : 0;
	}
	if (!files.length && !failed) fail("no .arcm files found");

	const changed = [];
	let ignored = 0;
	for (const abs of files) {
		try {
			const source = await readFile(abs, "utf8");
			const result = await formatSource(abs, source);
			if (result.ignored) ignored++;
			else if (result.changed) {
				changed.push(abs);
				if (args.write) await writeFile(abs, result.text);
			}
		} catch (e) {
			problem(abs, e);
		}
	}

	if (args.write) {
		for (const abs of changed) out(`${show(abs)}\n`);
		out(`Formatted ${changed.length} of ${files.length - ignored} files.\n`);
	} else if (changed.length) {
		for (const abs of changed) err(show(abs));
		err(`${changed.length} ${changed.length === 1 ? "file needs" : "files need"} formatting. Run with --write to fix.`);
	} else if (!failed) {
		out("All files are formatted.\n");
	}
	if (failed) return 2;
	return args.check && changed.length ? 1 : 0;
}
