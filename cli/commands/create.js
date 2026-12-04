// ###################
// create: start a new project from a template.
// Asks only in a terminal. It never runs npm or git unless you pass --install or --git (or answer yes to git).
// ###################

import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createInterface } from "node:readline/promises";
import pc from "picocolors";
import { cliError } from "../helpers/errors.js";
import { success, dim } from "../helpers/report.js";
import { TEMPLATES, projectName, planProject, writeProject, checkFolder } from "../../node/scaffold.js";
import { normalizeSite } from "../../node/site.js";

const run = promisify(execFile);
const DEFAULT_DIR = "my-arcmoon-site";

// ###################
// arcmoon create [folder] [--template starter|site] [--site <address>] [--git | --no-git] [--install] [--yes]
// ###################
export function parseCreateArgs(args) {
	const o = { dir: null, template: null, site: null, git: null, install: false, yes: false };
	const value = (name, i) => {
		const v = args[i + 1];
		if (v === undefined || v.startsWith("-")) throw new Error(`missing value after ${name}`);
		return v;
	};
	for (let i = 0; i < args.length; i++) {
		const a = args[i];
		if (a === "--template") o.template = value(a, i++);
		else if (a.startsWith("--template=")) o.template = a.slice(11);
		else if (a === "--site") o.site = value(a, i++);
		else if (a.startsWith("--site=")) o.site = a.slice(7);
		else if (a === "--git") o.git = true;
		else if (a === "--no-git") o.git = false;
		else if (a === "--install") o.install = true;
		else if (a === "--yes" || a === "-y") o.yes = true;
		else if (a.startsWith("-")) throw new Error(`unknown option for create: ${a}`);
		else if (o.dir !== null) throw new Error("pass only one folder to arcmoon create");
		else o.dir = a;
	}
	if (o.template !== null && !Object.hasOwn(TEMPLATES, o.template)) throw new Error(`unknown template "${o.template}"; choose ${Object.keys(TEMPLATES).join(" or ")}`);
	if (o.site !== null && o.site !== "") normalizeSite(o.site); // the same check as the `site` setting, before anything is asked
	return o;
}

// ###################
// The work, with its input and output passed in so it can be tested with scripted answers.
//   io.ask(question)   -> the answer, or null when the input closed (Ctrl-D); only given when a person is at a terminal
//   io.print(text)     -> a line of output
//   io.command(file, args, cwd) -> runs a program (git, npm); rejects when it fails
// Returns { dir, name, template, files } or null when cancelled.
// ###################
export async function createProject(options, io, cwd = process.cwd()) {
	const o = { ...options };
	const interactive = typeof io.ask === "function" && !o.yes;
	const cancelled = () => {
		io.print(dim("Cancelled. Nothing was created."));
		return null;
	};

	// ###################
	// The folder
	// ###################
	if (o.dir === null) {
		if (!interactive && !o.yes) throw new Error(`missing folder: arcmoon create <folder>  (or add --yes to use "${DEFAULT_DIR}")`);
		o.dir = DEFAULT_DIR;
		if (interactive) {
			while (true) {
				const answer = await io.ask(`Where should the project go? ${dim(`(${DEFAULT_DIR})`)} `);
				if (answer === null) return cancelled();
				const dir = answer.trim() || DEFAULT_DIR;
				try {
					await checkFolder(path.resolve(cwd, dir), dir);
					o.dir = dir;
					break;
				} catch (err) {
					io.print(`${pc.red("✗")} ${err.message}`);
				}
			}
		}
	}
	const target = await checkFolder(path.resolve(cwd, o.dir), o.dir); // stops now, before anything else is asked

	// ###################
	// The template
	// ###################
	if (o.template === null) {
		o.template = "starter";
		if (interactive) {
			const names = Object.keys(TEMPLATES);
			io.print("\nTemplates:");
			names.forEach((n, i) => io.print(`  ${i + 1}) ${pc.cyan(n)}  ${dim(TEMPLATES[n])}`));
			while (true) {
				const answer = await io.ask(`Which one? ${dim("(1)")} `);
				if (answer === null) return cancelled();
				const a = answer.trim().toLowerCase();
				const picked = a === "" ? names[0] : names.includes(a) ? a : names[Number(a) - 1];
				if (picked) {
					o.template = picked;
					break;
				}
				io.print(`${pc.red("✗")} type 1 to ${names.length}, or a name: ${names.join(", ")}`);
			}
		}
	}

	// ###################
	// The public address (optional): for sitemap.xml and robots.txt
	// ###################
	if (o.site === null && interactive) {
		while (true) {
			const answer = await io.ask(`Public address, for sitemap.xml and robots.txt ${dim("(Enter to skip)")} `);
			if (answer === null) return cancelled();
			if (!answer.trim()) break;
			try {
				o.site = normalizeSite(answer);
				break;
			} catch (err) {
				io.print(`${pc.red("✗")} ${err.message}`);
			}
		}
	}

	// ###################
	// git init: asked only when git can be used here, and the folder isn't already inside a repository
	// ###################
	let git = o.git;
	if (git === null) {
		git = false;
		if (interactive && (await canInitGit(io, path.dirname(target)))) {
			const answer = await io.ask(`Run git init? ${dim("[Y/n]")} `);
			if (answer === null) return cancelled();
			git = !/^n(o)?$/i.test(answer.trim());
		}
	}

	// ###################
	// Plan, write, and the optional steps
	// ###################
	const name = projectName(path.basename(target));
	const plan = await planProject({ template: o.template, name, site: o.site });
	const written = await writeProject(target, plan.files, o.dir);
	const shown = path.relative(cwd, target) || ".";
	io.print("");
	for (const f of written) io.print(`  ${dim("+")} ${path.join(shown, f)}`);
	io.print("");
	io.print(`${pc.green("✓")} Created ${pc.bold(shown === "." ? name : shown)} ${dim(`(${plan.template} template, ${written.length} files)`)}`);

	let installed = false;
	if (git) {
		try {
			await io.command("git", ["init", "-q"], target);
			io.print(`${pc.green("✓")} git init`);
		} catch (err) {
			io.print(`${pc.yellow("⚠")} git init failed: ${firstLine(err)}`);
		}
	}
	if (o.install) {
		io.print(dim("npm install …"));
		try {
			await io.command("npm", ["install"], target);
			installed = true;
			io.print(`${pc.green("✓")} npm install`);
		} catch (err) {
			io.print(`${pc.yellow("⚠")} npm install failed: ${firstLine(err)}. The project is created; run npm install yourself`);
		}
	}

	io.print("\nNext:");
	if (shown !== ".") io.print(`  cd ${shown.includes(" ") ? JSON.stringify(shown) : shown}`);
	if (!installed) io.print(`  npm install   ${dim("(not needed if arcmoon is installed globally)")}`);
	io.print("  npm run dev");
	return { dir: target, name, template: plan.template, files: written };
}

const firstLine = (err) => String(err?.stderr || err?.message || err).trim().split("\n")[0];

async function canInitGit(io, parent) {
	try {
		await io.command("git", ["--version"], parent);
	} catch {
		return false; // git isn't installed
	}
	try {
		await io.command("git", ["rev-parse", "--is-inside-work-tree"], parent);
		return false; // already inside a repository: a second one would nest
	} catch {
		return true;
	}
}

// ###################
// The command: a terminal gets questions, anything else (CI, a pipe) gets none
// ###################
export async function runCreate(args) {
	let options;
	try {
		options = parseCreateArgs(args);
	} catch (err) {
		cliError(err);
	}
	const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
	let rl = null;
	let closed = false;
	const io = {
		print: (text) => console.log(text),
		command: (file, argv, cwd) => run(file, argv, { cwd, shell: process.platform === "win32" && file === "npm" }),
		ask: undefined
	};
	if (tty && !options.yes) {
		rl = createInterface({ input: process.stdin, output: process.stdout });
		rl.on("close", () => (closed = true));
		io.ask = async (question) => {
			if (closed) return null;
			try {
				return await rl.question(question);
			} catch {
				return null;
			}
		};
	}
	try {
		const result = await createProject(options, io);
		if (result === null) process.exitCode = 1;
	} catch (err) {
		rl?.close();
		cliError(err);
	} finally {
		rl?.close();
	}
}
