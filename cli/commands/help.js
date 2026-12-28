// ###################
// Help message
// ###################

import pc from "picocolors";
import { options } from "../constants.js";

// ###################
// Same text, with colors: headings bold, commands and options cyan, the unknown-option line yellow
// ###################
const paint = (line) => {
	if (line.startsWith("Unrecognized option")) return pc.yellow(line);
	if (line === "Usage: arcmoon <command> [options]") return `${pc.bold("Usage:")} ${line.slice(7)}`;
	if (/^[A-Z][\w ]*:$/.test(line)) return pc.bold(line);
	const row = /^( {2,4})(\S.*?)( {2,})(\S.*)$/.exec(line);
	if (row) return `${row[1]}${pc.cyan(row[2])}${row[3]}${row[4]}`;
	return /^ {2}arcmoon /.test(line) ? pc.dim(line) : line;
};

export function getHelp(unknownOption = true) {
	const arg = process.argv[2];
	const lines = [
		unknownOption && arg && !options.includes(arg) ? `Unrecognized option '${arg}'\n` : "",
		"Usage: arcmoon <command> [options]",
		"",
		"  -h, --help                    Show this help",
		"  -v, --version                 Show the version",
		"",
		"Project:",
		"  create [folder]               Start a new project",
		"    --template <name>            starter or site",
		"    --site <address>             Public address, for sitemap.xml",
		"    --git / --no-git             Run git init",
		"    --install                    Run npm install",
		"    --yes                        Ask nothing",
		"  init                          Create arcmoon.config.js",
		"  show config                   Show the loaded config",
		"  show --path-config            Show the config path",
		"",
		"Build and run:",
		"  build <file|dir>              Compile .arcm to .html",
		"    -o <dir>                     Output folder",
		"    -p                           Print the HTML (one file)",
		"    -r, --recursive              Also build the folders inside the folder",
		"    --dev                        Readable JS with source maps",
		"    --offline                    Use saved fetch results only",
		"    --refresh                    Fetch again and replace saved results",
		"  dev [dir]                     Serve pages with live reload",
		"    --port <number>              Default 3000",
		"    --host <address>             Default 127.0.0.1",
		"    port=<n> host=<address>      Same, as key=value",
		"    host=true                    Open to your network (shares your files)",
		"  preview [dir]                 Serve the built folder like a host (default dist)",
		"    --port <number>              Default 4000",
		"    --host <address>             Default 127.0.0.1",
		"  repl                          Interactive prompt",
		"  --lex <file>                  Print the tokens",
		"  --parse <file>                Print the AST",
		"",
		"Check:",
		"  check [dir]                   Find broken links and other mistakes",
		"  check --source <file|dir>     Check the .arcm files",
		"    --strict                     Exit 1 on warnings too",
		"    --ignore <rule>              Skip a rule",
		"",
		"Packages:",
		"  packages                      List installed ArcMoon packages",
		"  search <text> [package]       Find .arcm files by name",
		"    --in <package>               One package only",
		"    --all                        Show every match",
		"    --trusted                    Trusted packages only",
		"",
		"Protector:",
		"  audit <file|dir>              Show what templates do",
		"  trust <file|dir>              Trust the templates a file uses",
		"  trust --pending [file|dir]    Review blocked templates one by one",
		"  trust --list                  List trusted templates",
		"  untrust <template...>         Remove trust",
		"",
		"Examples:",
		"  arcmoon create my-site",
		"  arcmoon build src/pages -o dist",
		"  arcmoon dev pages --port 4000",
		"  arcmoon preview",
		"  arcmoon check dist --strict",
		"  arcmoon search copy",
		"  arcmoon audit page.arcm"
	];
	console.log(lines.filter((l, i) => i > 0 || l).map(paint).join("\n"));
}
