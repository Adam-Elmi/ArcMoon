// ###################
// check: look for mistakes in a built site. Reads HTML, runs no code, uses no network.
// ###################

import path from "node:path";
import pc from "picocolors";
import { isDirectory, arcmFiles } from "../helpers/file.js";
import { loadConfig } from "../helpers/config.js";
import { cliError } from "../helpers/errors.js";
import { location, success, dim, seconds } from "../helpers/report.js";
import { checkSite, checkSources, normalizeCheckSetting } from "../../node/check.js";

// ###################
// arcmoon check [dir] [--source <file|dir>] [--strict] [--ignore <rule>[,<rule>]]...
// ###################
export function parseCheckArgs(args) {
	let dir = null;
	let strict = false;
	let source = null;
	const ignore = [];
	const addRules = (value) => {
		const rules = String(value ?? "").split(",").map((r) => r.trim()).filter(Boolean);
		if (!rules.length) throw new Error("missing rule after --ignore");
		ignore.push(...rules);
	};
	for (let i = 0; i < args.length; i++) {
		const a = args[i];
		if (a === "--strict") strict = true;
		else if (a === "--source") source = args[++i] ?? null;
		else if (a.startsWith("--source=")) source = a.slice("--source=".length);
		else if (a === "--ignore") addRules(args[++i]);
		else if (a.startsWith("--ignore=")) addRules(a.slice("--ignore=".length));
		else if (a.startsWith("-")) throw new Error(`unknown option for check: ${a}`);
		else if (dir !== null) throw new Error("pass only one folder to arcmoon check");
		else dir = a;
	}
	if ((args.includes("--source") || args.some((a) => a.startsWith("--source="))) && !source) throw new Error("missing file or folder after --source");
	return { dir, source, strict, ignore };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export async function runCheck(args) {
	let options;
	try {
		options = parseCheckArgs(args);
	} catch (err) {
		cliError(err);
	}
	try {
		const config = await loadConfig();
		const { ignoreLinks } = normalizeCheckSetting(config.check);
		const started = performance.now();
		const findings = [];
		const parts = [];

		// ###################
		// The .arcm files, before a build (only when asked for: --source)
		// ###################
		if (options.source) {
			const files = await arcmFiles(options.source, { recursive: true });
			const result = await checkSources(files, { importAliases: config.importAliases ?? {}, ignore: options.ignore });
			findings.push(...result.findings);
			parts.push(plural(result.files, "source file"));
		}

		// ###################
		// The built site: the folder given, or outDir when nothing else was asked for
		// ###################
		if (options.dir !== null || !options.source) {
			const dir = options.dir ?? config.outDir ?? "./dist";
			if (!(await isDirectory(dir))) {
				cliError(options.dir ? `"${dir}" is not found or is not a folder` : `"${dir}" is not found. Run "arcmoon build" first, or pass the folder: arcmoon check <dir>`);
			}
			const result = await checkSite(dir, { ignore: options.ignore, ignoreLinks, rewrites: config.rewrites });
			if (!result.pages) cliError(`no .html files in "${dir}"`);
			findings.push(...result.findings);
			parts.unshift(`${plural(result.pages, "page")}, ${plural(result.files, "file")} in ${path.relative(process.cwd(), result.root) || "."}`);
		}

		for (const f of findings) {
			const mark = f.severity === "error" ? pc.red("✗") : pc.yellow("⚠");
			console.log(`${mark} ${pc.cyan(location(f.file, f.position))}  ${f.message}  ${dim(`[${f.rule}]`)}`);
		}

		const errors = findings.filter((f) => f.severity === "error").length;
		const warnings = findings.length - errors;
		const summary = parts.join("; ");
		if (!findings.length) {
			success(`${summary}: no problems  ${dim(seconds(performance.now() - started))}`);
			return;
		}
		console.log("");
		const counts = [errors && plural(errors, "error"), warnings && plural(warnings, "warning")].filter(Boolean).join(", ");
		console.log(`${errors || (options.strict && warnings) ? pc.red("✗") : pc.yellow("⚠")} ${counts}  ${dim(`(${summary})`)}`);
		if (errors || (options.strict && warnings)) process.exitCode = 1;
	} catch (err) {
		cliError(err);
	}
}
