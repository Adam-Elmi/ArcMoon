// ###################
// preview: serve the built folder the way a host would
// ###################

import path from "node:path";
import os from "node:os";
import { loadConfig } from "../helpers/config.js";
import { createPreviewServer, readManifest } from "../helpers/previewserver.js";
import { isDirectory } from "../helpers/file.js";
import { cliError } from "../helpers/errors.js";
import { dim, info, url, warn } from "../helpers/report.js";
import { resolveHost, networkUrls } from "./dev.js";

export function parsePreviewArgs(args, cwd = process.cwd()) {
	let dir = null;
	let host;
	let port = 4000;
	const parseHost = (value) => value === "true" ? true : value === "false" ? false : value;
	for (let i = 0; i < args.length; i++) {
		if (args[i] === "--host") host = parseHost(args[++i]);
		else if (args[i].startsWith("--host=")) host = parseHost(args[i].slice("--host=".length));
		else if (args[i] === "--port") port = Number(args[++i]);
		else if (args[i].startsWith("--port=")) port = Number(args[i].slice("--port=".length));
		else if (args[i].includes("=") && !args[i].startsWith("-")) {
			const at = args[i].indexOf("=");
			const key = args[i].slice(0, at);
			const value = args[i].slice(at + 1);
			if (key === "host") host = parseHost(value);
			else if (key === "port") port = Number(value);
			else throw new Error(`unknown preview option: ${key}`);
		}
		else if (!args[i].startsWith("-")) {
			if (dir !== null) throw new Error("pass only one folder to arcmoon preview");
			dir = path.resolve(cwd, args[i]);
		}
		else throw new Error(`unknown preview option: ${args[i]}`);
	}
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("port must be an integer between 1 and 65535");
	return { dir, host, port };
}

export async function runPreview(args) {
	let options;
	try { options = parsePreviewArgs(args); } catch (err) { cliError(err); }
	const { host, port } = options;
	const bindHost = resolveHost(host);
	try {
		const config = await loadConfig(process.cwd());
		const root = options.dir ?? path.resolve(config.outDir ?? "./dist");
		if (!(await isDirectory(root))) cliError(`${path.relative(process.cwd(), root) || root} is not a folder. Build first: arcmoon build <pages> -o ${path.relative(process.cwd(), root) || root}`);
		const preview = createPreviewServer({ root, config, port, host: bindHost });
		const address = await preview.listen();
		const urlPort = address.port;
		const loopbackOnly = bindHost === "127.0.0.1" || bindHost === "localhost" || bindHost === "::1";
		if (bindHost === "0.0.0.0") warn("Visible to everyone on your network.");
		info("Serving", path.relative(process.cwd(), root) || ".");
		if (loopbackOnly || bindHost === "0.0.0.0") info("Local", url(`http://localhost:${urlPort}`));
		if (bindHost === "0.0.0.0") {
			for (const address of networkUrls(os.networkInterfaces(), urlPort)) info("Network", url(address));
		} else if (!loopbackOnly) {
			const shownHost = bindHost.includes(":") && !bindHost.startsWith("[") ? `[${bindHost}]` : bindHost;
			info("Network", url(`http://${shownHost}:${urlPort}`));
		}
		for (const { prefix, target } of preview.proxyRoutes()) info("Proxy", `${url(prefix)} ${dim("->")} ${url(target.origin)}`);
		const manifest = await readManifest(root);
		if (!manifest) console.log(dim("  no arcmoon.json here: rewrites and the 404 page are not applied. Build a folder with arcmoon build to write it."));
		else console.log(dim(`  arcmoon.json: ${manifest.rewrites.length} rewrite${manifest.rewrites.length === 1 ? "" : "s"}${manifest.notFound ? `, 404 page ${manifest.notFound}` : ", no 404 page"}`));
		const stop = async () => {
			process.off("SIGINT", onInt);
			process.off("SIGTERM", onTerm);
			await preview.close();
			process.exit(0);
		};
		const onInt = () => stop();
		const onTerm = () => stop();
		process.once("SIGINT", onInt);
		process.once("SIGTERM", onTerm);
		return preview;
	} catch (err) {
		if (err?.code === "EADDRINUSE") cliError(`port ${port} is already in use on ${bindHost}`);
		cliError(err);
	}
}
