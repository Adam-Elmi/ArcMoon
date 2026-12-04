#!/usr/bin/env node
import { run } from "../src/cli.js";

const readStdin = async () => {
	const chunks = [];
	for await (const chunk of process.stdin) chunks.push(chunk);
	return Buffer.concat(chunks).toString("utf8");
};

process.exitCode = await run(process.argv.slice(2), {
	stdout: (s) => process.stdout.write(s),
	stderr: (s) => process.stderr.write(s),
	readStdin,
	cwd: process.cwd()
});
