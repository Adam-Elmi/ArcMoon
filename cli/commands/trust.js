// ###################
// trust / trust --pending / trust --list / untrust
// ###################

import { createInterface } from "node:readline/promises";
import pc from "picocolors";
import { arcmFiles } from "../helpers/file.js";
import { loadConfig } from "../helpers/config.js";
import { graph } from "../helpers/compile.js";
import { cliError } from "../helpers/errors.js";
import { success, rows, dim } from "../helpers/report.js";
import { trust, untrust, pending, readTrust, formatReport } from "../../node/protector.js";

// ###################
// arcmoon trust <file|dir> | --list | --pending [file|dir]
// ###################
export async function runTrust(args) {
	const [target] = args;
	if (!target) cliError("missing file or folder: arcmoon trust <file|dir>");
	if (target === "--list") return listTrusted();
	if (target === "--pending" || target.startsWith("--pending=")) return runPending(args);
	try {
		const config = await loadConfig();
		let count = 0;
		const trustedKeys = new Set();
		// a template is trusted as a whole: skip files an earlier one already covered (a package of 6,000 icons is one run, not 6,000)
		const covered = new Set();
		for (const file of await arcmFiles(target, { recursive: true, checkNodeModules: true })) {
			const g = await graph(file, config); // only reads and parses: cheap
			// skip only when everything this file reaches was already covered; an import of another package isn't
			if ([...g.modules.keys()].every((id) => covered.has(id))) continue;
			for (const t of await trust(g, { root: process.cwd() })) {
				for (const f of t.files) covered.add(f);
				if (trustedKeys.has(t.key)) continue;
				trustedKeys.add(t.key);
				success(`Trusted "${t.key}" ${dim(`(${t.hash.slice(0, 19)}…)`)}\n${rows(formatReport(t))}`);
				count++;
			}
		}
		if (!count) console.log(dim("No templates to trust; these files only use your own files."));
		else console.log(dim("\nSaved to arcmoon.trust.json. If a template changes, ArcMoon asks again."));
	} catch (err) {
		cliError(err);
	}
}

async function listTrusted() {
	const templates = Object.entries((await readTrust(process.cwd())).templates ?? {});
	if (!templates.length) return console.log(dim("No trusted templates."));
	for (const [key, t] of templates) {
		const packages = Object.entries(t.packages ?? {}).map(([n, v]) => `${n}@${v}`).join(", ");
		console.log(`${pc.cyan(key)}  ${dim(`(trusted ${t.trustedAt})`)}${packages ? `  ${packages}` : ""}`);
	}
}

export async function runUntrust(keys) {
	if (!keys.length) cliError("missing template: arcmoon untrust <template...>");
	const removed = await untrust(keys, { root: process.cwd() });
	for (const k of keys) removed.includes(k) ? success(`Untrusted "${k}"`) : console.log(pc.yellow(`"${k}" was not trusted`));
}

// ###################
// --pending: show what blocks a build, and ask about each template
// ###################
const where = (t) => (t.key.startsWith("..") && t.dir ? ` (${t.dir})` : "");

export const describePending = (t) =>
	`${pc.yellow("⚠")} Template "${t.key}"${where(t)} ${t.changed ? "has changed since it was trusted" : "is not trusted"}. It would:\n${rows(formatReport(t))}`;

// ###################
// Ask about each template: only "y" or "yes" trusts it. Anything else, including Enter, skips it.
// ask(question) resolves the answer, or null when the input is closed (Ctrl-D): the rest are left.
// trustOne(item) saves the trust for one.
// Returns { trusted: [keys], left: [keys] }
// ###################
export async function reviewPending(items, { ask, trustOne, print = console.log }) {
	const trusted = [];
	const left = [];
	for (let i = 0; i < items.length; i++) {
		const { template } = items[i];
		print(`\n${describePending(template)}\n`);
		const answer = await ask(`Trust "${template.key}"? [y/N] `);
		if (answer === null) {
			left.push(...items.slice(i).map((x) => x.template.key));
			print(dim("\nStopped. Nothing else was trusted."));
			break;
		}
		if (/^y(es)?$/i.test(answer.trim())) {
			await trustOne(items[i]);
			trusted.push(template.key);
		} else {
			left.push(template.key);
		}
	}
	return { trusted, left };
}

// ###################
// Every template that would stop a build, for the files given. Reads and parses; runs no code.
// ###################
export async function collectPending(target, config, root = process.cwd()) {
	const found = new Map();
	const covered = new Set();
	for (const file of await arcmFiles(target, { recursive: true, checkNodeModules: true })) {
		const g = await graph(file, config); // only reads and parses: cheap
		// skip a file only when everything it reaches was already looked at; an import of another package isn't
		if ([...g.modules.keys()].every((id) => covered.has(id))) continue;
		const result = await pending(g, { root, autoTrust: config.autoTrust });
		for (const f of result.files) covered.add(f);
		for (const t of result.templates) if (!found.has(t.key)) found.set(t.key, { template: t, graph: g });
	}
	return [...found.values()];
}

async function runPending(args) {
	const rest = args.filter((a) => a !== "--pending");
	if (rest.some((a) => a.startsWith("-"))) cliError(`unknown option for trust --pending: ${rest.find((a) => a.startsWith("-"))}`);
	if (rest.length > 1) cliError("pass only one file or folder to arcmoon trust --pending");
	const target = rest[0] ?? ".";
	try {
		const config = await loadConfig();
		const items = await collectPending(target, config);
		if (!items.length) {
			console.log("Nothing to trust: no template blocks these files.");
			return;
		}

		// ###################
		// Not a terminal (CI, a pipe): show the reports and the commands. Nothing is asked or trusted.
		// ###################
		if (!process.stdin.isTTY || !process.stdout.isTTY) {
			for (const { template } of items) console.log(`${describePending(template)}\n`);
			console.log(`Not a terminal, so nothing was asked and nothing was trusted. After reading the reports, run:`);
			for (const { template } of items) console.log(`  arcmoon trust ${template.key}`);
			process.exitCode = 1;
			return;
		}

		const rl = createInterface({ input: process.stdin, output: process.stdout });
		let closed = false;
		rl.on("close", () => (closed = true));
		const ask = async (question) => {
			if (closed) return null;
			try {
				return await rl.question(question);
			} catch {
				return null; // closed while asking
			}
		};
		let result;
		try {
			result = await reviewPending(items, {
				ask,
				trustOne: async ({ template, graph: g }) => {
					const [saved] = await trust(g, { root: process.cwd(), keys: [template.key] });
					if (saved) success(`Trusted "${saved.key}" ${dim(`(${saved.hash.slice(0, 19)}…)`)}`);
				}
			});
		} finally {
			rl.close();
		}
		console.log("");
		if (result.trusted.length) console.log(dim("Saved to arcmoon.trust.json. If a template changes, ArcMoon asks again."));
		if (result.left.length) {
			console.log(`${pc.yellow("⚠")} ${result.left.length} still block${result.left.length === 1 ? "s" : ""} builds: ${result.left.map((k) => `"${k}"`).join(", ")}`);
			process.exitCode = 1;
		} else {
			success("Every template is trusted.");
		}
	} catch (err) {
		cliError(err);
	}
}
