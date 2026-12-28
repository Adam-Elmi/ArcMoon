// ###################
// Preview server: serve a built folder (dist) the way a host would
// No compiling, no watching, no reload. Rewrites and the 404 page come from arcmoon.json, and dev.proxy works too.
// ###################

import http from "node:http";
import fsp from "node:fs/promises";
import path from "node:path";
import { matchRewrite } from "../../node/routes.js";
import { createProxy } from "./proxy.js";
import { decodePath, safePath, sendFile } from "./static.js";
import { reportError } from "./report.js";

// The file a path stands for, the way static hosts do: /about -> about.html, /docs/ -> docs/index.html
async function findFile(root, pathname) {
	const clean = pathname.replace(/\/+$/, "");
	const candidates = pathname.endsWith("/") ? [`${clean}/index.html`] : [pathname, `${pathname}.html`, `${pathname}/index.html`];
	for (const candidate of candidates) {
		const file = safePath(root, candidate);
		if (file && await fsp.stat(file).then((s) => s.isFile()).catch(() => false)) return file;
	}
	return null;
}

// arcmoon.json from the folder, read when needed so a new build is seen. null when it is missing or broken.
export async function readManifest(root) {
	try {
		const data = JSON.parse(await fsp.readFile(path.join(root, "arcmoon.json"), "utf8"));
		return { pages: data.pages ?? [], notFound: data.notFound ?? null, noindex: data.noindex ?? [], rewrites: Array.isArray(data.rewrites) ? data.rewrites : [] };
	} catch {
		return null;
	}
}

export function createPreviewServer({ root, config = {}, port = 4000, host = "127.0.0.1" }) {
	root = path.resolve(root);
	const proxy = createProxy(() => config);
	let server;

	const handle = async (req, res) => {
		if (proxy.handle(req, res)) return;
		if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end("Method not allowed"); return; }
		const raw = (req.url ?? "/").split("?", 1)[0];
		const decoded = decodePath(raw);
		if (decoded === null || decoded.split(/[\\/]+/).includes("..")) { res.writeHead(403).end("Forbidden"); return; }
		const { pathname } = new URL(req.url, "http://localhost");

		const file = await findFile(root, pathname);
		if (file) { await sendFile(req, res, file); return; }

		// Not a file. A path without an extension (or .html) may be a rewrite or a page that is missing: the same rule as in dev
		if (!path.extname(pathname) || /\.html$/i.test(pathname)) {
			const manifest = await readManifest(root);
			const rewrite = manifest && matchRewrite(manifest.rewrites, pathname);
			const target = rewrite && safePath(root, rewrite.to);
			if (target && await fsp.stat(target).then((s) => s.isFile()).catch(() => false)) { await sendFile(req, res, target); return; }
			const missing = manifest?.notFound && safePath(root, `/${manifest.notFound}`);
			if (missing) { await sendFile(req, res, missing, { status: 404 }); return; }
		}
		res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
	};

	return {
		async listen() {
			server = http.createServer((req, res) => { handle(req, res).catch((err) => { reportError(err); if (!res.headersSent) res.writeHead(500); res.end("Internal server error"); }); });
			await new Promise((resolve, reject) => {
				server.once("error", reject);
				server.listen(port, host, () => { server.off("error", reject); resolve(); });
			});
			return server.address();
		},
		async close() {
			if (!server?.listening) return;
			server.closeAllConnections?.();
			await new Promise((resolve) => server.close(resolve));
		},
		proxyRoutes: proxy.routes
	};
}
