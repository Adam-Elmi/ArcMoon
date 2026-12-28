// ###################
// In-memory development server: compile pages on demand and reload on changes
// ###################

import http from "node:http";
import { readFileSync } from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import chokidar from "chokidar";
import pc from "picocolors";
import { compile } from "./compile.js";
import { arcmFiles } from "./file.js";
import { getResolvedConfigPath, loadConfig } from "./config.js";
import { sharedWorker } from "../../node/evaluator.js";
import { dim, reportError, errorDetails, seconds } from "./report.js";
import { CONFIG_FILE, CONFIG_JSON } from "../constants.js";

import { overlayScript } from "./overlay.js";
import { normalizeRoutes, matchRewrite } from "../../node/routes.js";
import { createProxy } from "./proxy.js";
import { normalizePagesSetting, expandPages } from "../../node/datapages.js";
import { publicEntries, publicFileFor } from "./publicdir.js";
import { normalizeAfterBuild, runAfterBuild } from "./afterbuild.js";
import { inside, decodePath, mimeTypes, contentType, safePath as safeFile, sendFile } from "./static.js";
import { loadHighlighter, highlightedFrame } from "./highlight.js";

// reload on every change, and show errors thrown in the browser; only the dev server adds these
// A connection that drops and comes back (sleep, a restart, a network blip) misses changes saved meanwhile, so the server
// names its version when a tab connects, and a tab that reconnects to a different version reloads.
export const reloadClient = '(function(){var v,e=new EventSource("/__arcmoon/reload");e.onmessage=function(){location.reload()};e.addEventListener("hello",function(m){if(v!==undefined&&v!==m.data)location.reload();v=m.data})})()';
const reloadScript = `<script>${reloadClient}</script>${overlayScript}`;
const logo = `data:image/svg+xml;base64,${readFileSync(new URL("../../assets/arcmoon-new-logo.svg", import.meta.url)).toString("base64")}`;
const errorPage = (err, coloredFrame = null) => { const { kind, message, where, frame } = errorDetails(err); return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ArcMoon compile error</title><style>
:root{color-scheme:dark;--ink:#e6e8eb;--muted:#9a9da5;--line:#2a2c30;--red:#ff7278;--page:#0d0e10}*{box-sizing:border-box}body{min-height:100vh;margin:0;padding:24px;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 35%,#17191d 0,#0d0e10 72%);color:var(--ink);font:14px/1.6 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}.card{width:min(100%,760px);overflow:hidden;background:#131416;border:1px solid #292b2f;border-radius:10px;box-shadow:0 24px 80px #0005}.windowbar{height:44px;padding:0 16px;display:flex;align-items:center;justify-content:space-between;background:#17181b;border-bottom:1px solid #292b2f}.brand{display:flex;align-items:center;gap:9px;color:#d6d8dd;font-size:13px;font-weight:600}.logo{display:block;width:22px;height:22px;object-fit:contain}.where{margin:14px 0 8px;color:#8ab4ff;font:12px "JetBrains Mono",ui-monospace,monospace}.frame{color:#d6d8dd}.context{color:#777b84;font:10px "JetBrains Mono",ui-monospace,monospace;letter-spacing:.08em}.head{display:flex;align-items:flex-start;gap:14px;padding:30px 32px 0}.icon{width:28px;height:28px;flex:none;display:grid;place-items:center;border:1px solid #653538;border-radius:7px;background:#321e20;color:#ff8888;font-size:16px;font-weight:700}.eyebrow{margin:0 0 5px;color:#ff8888;font:600 10px "JetBrains Mono",ui-monospace,monospace;letter-spacing:.1em}h1{margin:0;color:#f1f1f2;font-size:20px;font-weight:550;line-height:1.35;letter-spacing:-.02em}.body{padding:16px 32px 30px 74px}p{margin:0 0 18px;color:#a5a7ae;font-size:13px}pre{margin:0;padding:15px 17px;overflow:auto;border:1px solid #303238;border-radius:6px;background:#0e0f11;color:#ff9b91;font:12px/1.7 "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}@media(max-width:520px){body{padding:12px}.head{padding:24px 20px 0}.body{padding:14px 20px 22px 62px}.context{font-size:9px}h1{font-size:18px}}
</style></head><body><main class="card" role="alert"><div class="windowbar"><div class="brand"><img class="logo" src="${logo}" alt="ArcMoon logo">ArcMoon</div><span class="context">DEV SERVER</span></div><header class="head"><span class="icon" aria-hidden="true">!</span><div><p class="eyebrow">${escapeHtml(kind)}</p><h1>ArcMoon file could not be compiled</h1></div></header><section class="body"><p>Fix the error in this file or one of its dependencies, then save to reload.</p><pre>${escapeHtml(message)}</pre>${where ? `<p class="where">${escapeHtml(where)}</p>` : ""}${coloredFrame ? `<pre class="frame">${coloredFrame}</pre>` : frame ? `<pre class="frame">${escapeHtml(frame)}</pre>` : ""}</section></main>${reloadScript}</body></html>`; };
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ###################
// Find the closing body tag outside comments and raw-text elements. Inline JS can
// contain strings such as "</body>", which must not receive the reload snippet.
// ###################
const injectReload = (html) => {
	let i = 0;
	let raw = null;
	while (i < html.length) {
		if (raw) {
			const close = new RegExp(`<\\/\\s*${raw}\\b`, "ig");
			close.lastIndex = i;
			const match = close.exec(html);
			if (!match) break;
			const end = html.indexOf(">", match.index + match[0].length);
			if (end < 0) break;
			i = end + 1;
			raw = null;
			continue;
		}
		const start = html.indexOf("<", i);
		if (start < 0) break;
		if (html.startsWith("<!--", start)) {
			const end = html.indexOf("-->", start + 4);
			i = end < 0 ? html.length : end + 3;
			continue;
		}
		const tag = /^<\s*(\/?)\s*([a-z][\w:-]*)\b/i.exec(html.slice(start));
		if (!tag) { i = start + 1; continue; }
		let end = start + tag[0].length;
		let quote = "";
		for (; end < html.length; end++) {
			const c = html[end];
			if (quote) { if (c === quote) quote = ""; }
			else if (c === "'" || c === '"') quote = c;
			else if (c === ">") break;
		}
		if (end >= html.length) break;
		const name = tag[2].toLowerCase();
		if (tag[1] && name === "body") return `${html.slice(0, start)}${reloadScript}${html.slice(start)}`;
		if (!tag[1] && ["script", "style", "textarea", "title"].includes(name)) raw = name;
		i = end + 1;
	}
	return `${html}${reloadScript}`;
};

export function createDevServer({ root, pagesDir = root, config = {}, port = 3000, host = "127.0.0.1" }) {
	root = path.resolve(root);
	pagesDir = path.resolve(pagesDir);
	const cache = new Map();
	const clients = new Set();
	let generation = 0;
	const startedAt = Date.now();
	let workChain = Promise.resolve();
	let debounceTimer = null;
	let pending = new Set();
	let server;
	let watcher;
	let closed = false;
	// arcmoon-highlight from the project, if it has one: error frames get colors. Loaded once, when the first error needs it.
	let highlighter;
	const coloredFrame = async (err) => {
		if (!err?.source || !err.position) return null;
		try {
			highlighter ??= { fn: await loadHighlighter(root) };
			if (!highlighter.fn) return null;
			return highlightedFrame(highlighter.fn, await fsp.readFile(err.source, "utf8"), err.position);
		} catch {
			return null; // the plain frame is shown
		}
	};

	const outputDir = path.resolve(root, config.outDir ?? "./dist");
	const assetsDir = path.resolve(root, config.assetsDir ?? "assets");
	const ignored = (file) => {
		const rel = path.relative(root, file).split(path.sep);
		const base = path.basename(file);
		return rel.some((part) => part === "node_modules" || part === ".git") || inside(outputDir, file) || inside(assetsDir, file) || /^\.arcm-.*\.mjs$/.test(base) || /(?:~$|\.swp$|^\.#|^4913$)/.test(base);
	};
	const proxy = createProxy(() => config);
	// pages made from data (the `pages` setting): worked out when first asked for, and again after a change
	normalizePagesSetting(config.pages);
	normalizeAfterBuild(config.afterBuild);
	let dataPages = null;
	let afterFiles = null; // afterBuild, run for dev: { path: Buffer } kept in memory, made again after a change
	let publicCache = { key: undefined, entries: [] }; // publicDir, checked again when the config changes
	let dataHintShown = false; // the hint about data the config imported is shown once
	const dataPage = async (name) => {
		dataPages ??= expandPages(config.pages, { cwd: root }).then((list) => new Map(list.map((page) => [page.name, page])));
		return (await dataPages).get(name);
	};
	// rewrites and notFound from the config, the same as in arcmoon.json; read again on a config change
	let seenRewrites = config.rewrites;
	let seenNotFound = config.notFound;
	let siteRoutes = normalizeRoutes(config);
	const pageRoutes = () => {
		if (config.rewrites !== seenRewrites || config.notFound !== seenNotFound) {
			seenRewrites = config.rewrites;
			seenNotFound = config.notFound;
			try { siteRoutes = normalizeRoutes(config); } catch (err) { reportError(err); siteRoutes = { rewrites: [], notFound: null }; }
		}
		return siteRoutes;
	};
	const broadcast = () => { for (const client of clients) client.write("data: reload\n\n"); };

	const invalidate = async (changed = []) => {
		if (closed) return;
		generation++;
		cache.clear();
		dataPages = null;
		afterFiles = null;
		const operation = workChain.then(async () => {
			sharedWorker().close();
			const configFile = getResolvedConfigPath();
			if (configFile && changed.some((file) => path.resolve(file) === path.resolve(configFile))) {
				try { config = await loadConfig(root); } catch (err) { reportError(err); }
			}
			broadcast();
			const names = changed.map((file) => path.relative(root, file) || path.basename(file));
			const shown = names.slice(0, 3).join(", ");
			console.log(`${dim("changed:")} ${pc.cyan(shown)}${names.length > 3 ? dim(` +${names.length - 3} more`) : ""}`);
			// data the config file imported (a catalog .json, a helper .js) is loaded once: only a restart reads it again
			if (config.pages?.length && changed.some((file) => /\.(json|m?js)$/.test(file) && path.resolve(file) !== path.resolve(configFile ?? "")) && !dataHintShown) {
				dataHintShown = true;
				console.log(dim("pages made from data: if the data comes from a file that arcmoon.config.js imports, restart dev to read it again."));
			}
			if (changed.some((file) => path.basename(file) === "package-lock.json")) console.log(dim("Restart dev server to load newly installed packages."));
		});
		workChain = operation.catch(() => {});
		await operation;
	};

	const queueInvalidate = (file) => {
		if (closed) return;
		if (file && !path.isAbsolute(file)) file = path.resolve(root, file);
		if (file && ignored(file)) return;
		if (file) pending.add(file);
		clearTimeout(debounceTimer);
		debounceTimer = setTimeout(async () => {
			const changed = [...pending];
			pending = new Set();
			if (changed.length) await invalidate(changed).catch(reportError);
		}, 75);
	};

	const startWatcher = async () => {
		const paths = [root];
		if (!inside(root, pagesDir) && !inside(pagesDir, root)) paths.push(pagesDir);
		for (const dir of config.watch ?? []) paths.push(path.resolve(root, dir));
		watcher = chokidar.watch(paths, {
			ignoreInitial: true,
			ignored: (file) => ignored(path.resolve(file)),
			persistent: true
		});
		watcher.on("all", (_event, file) => queueInvalidate(path.resolve(file)));
		watcher.on("error", (err) => reportError(err));
		await new Promise((resolve) => watcher.once("ready", resolve).once("error", resolve));
	};

	const safePath = (pathname) => safeFile(root, pathname);

	const resolvePage = async (pathname) => {
		let clean = pathname.replace(/\/$/, "").replace(/\.html$/, "");
		if (!clean) clean = "/index";
		const relative = clean.replace(/^\/+/, "");
		const rootTarget = safePath(clean);
		if (!rootTarget) return { forbidden: true };
		const pageTarget = path.resolve(pagesDir, relative);
		if (!inside(pagesDir, pageTarget)) return { forbidden: true };
		const candidates = [
			pageTarget.endsWith(".arcm") ? pageTarget : `${pageTarget}.arcm`,
			path.join(pageTarget, "index.arcm"),
			rootTarget.endsWith(".arcm") ? rootTarget : `${rootTarget}.arcm`,
			path.join(rootTarget, "index.arcm")
		];
		for (const candidate of candidates) if (!ignored(candidate) && await fsp.stat(candidate).then((s) => s.isFile()).catch(() => false)) return { file: candidate };
		try {
			const all = await arcmFiles(pagesDir, { recursive: true });
			const matches = all.filter((file) => !ignored(file) && path.basename(file, ".arcm") === path.basename(pageTarget));
			if (matches.length === 1) return { file: matches[0] };
		} catch {}
		return {};
	};

	const compilePage = (file, key, props) => {
		if (cache.has(key)) return cache.get(key);
		const started = performance.now();
		const current = generation;
		const task = workChain.then(async () => {
			const html = injectReload(await compile(file, config, true, root, undefined, props, key));
			if (!closed) console.log(`${dim("compiled")} ${pc.cyan(key)}  ${dim(seconds(performance.now() - started))}`);
			if (current === generation && cache.get(key) === task) return html;
			return html;
		});
		cache.set(key, task);
		workChain = task.catch(() => {});
		task.catch(() => { if (cache.get(key) === task) cache.delete(key); });
		return task;
	};

	const sendPage = async (req, res, file, key, status = 200, props) => {
		try {
			const html = await compilePage(file, key, props);
			res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
			res.end(req.method === "HEAD" ? undefined : html);
		} catch (err) {
			reportError(err);
			res.writeHead(500, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
			res.end(errorPage(err, await coloredFrame(err)));
		}
	};

	const pageIndex = async () => {
		const files = await arcmFiles(pagesDir, { recursive: true }).catch(() => []);
		const links = files.filter((file) => !ignored(file)).map((file) => `/${path.relative(pagesDir, file).replace(/\\/g, "/").replace(/\.arcm$/, ".html")}`).sort();
		return `<!doctype html><html><body><h1>ArcMoon pages</h1><ul>${links.map((href) => `<li><a href="${href}">${href}</a></li>`).join("")}</ul>${reloadScript}</body></html>`;
	};

	const handle = async (req, res) => {
		// Requests for the backend go first: any method, and the path rules below are for our own files
		if (proxy.handle(req, res)) return;
		const rawPath = (req.url ?? "/").split("?", 1)[0];
		const decodedPath = decodePath(rawPath);
		if (decodedPath === null || decodedPath.split(/[\\/]+/).includes("..")) { res.writeHead(403).end("Forbidden"); return; }
		const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);
		if (url.pathname.startsWith("/__arcmoon/")) {
			if (url.pathname !== "/__arcmoon/reload" || req.method !== "GET") { res.writeHead(404).end("Not found"); return; }
			res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
			res.write(`: connected\n\nevent: hello\ndata: ${startedAt}:${generation}\n\n`);
			clients.add(res);
			const ping = setInterval(() => res.write(": ping\n\n"), 25000);
			res.on("close", () => { clearInterval(ping); clients.delete(res); });
			return;
		}
		if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end("Method not allowed"); return; }
		const target = safePath(url.pathname);
		if (!target) { res.writeHead(403).end("Forbidden"); return; }
		if (inside(outputDir, target)) { res.writeHead(404).end("Not found"); return; }
		if (url.pathname.endsWith(".arcm")) { res.writeHead(404).end("Not found"); return; }
		// publicDir: plain files, the same paths as in the build
		if (config.publicDir) {
			if (publicCache.key !== config.publicDir) publicCache = { key: config.publicDir, entries: await publicEntries(config, { root }).catch((err) => { reportError(err); return []; }) };
			const entries = publicCache.entries;
			const file = await publicFileFor(entries, url.pathname);
			if (file) { await sendFile(req, res, file); return; }
		}
		const page = await resolvePage(url.pathname);
		if (page.forbidden) { res.writeHead(403).end("Forbidden"); return; }
		if (page.file) { await sendPage(req, res, page.file, url.pathname); return; }
		if (config.pages?.length && (!path.extname(url.pathname) || /\.html$/i.test(url.pathname))) {
			try {
				const made = await dataPage(url.pathname.replace(/^\/+|\/+$/g, "").replace(/\.html$/i, ""));
				if (made) { await sendPage(req, res, made.template, `/${made.name}`, 200, made.props); return; }
			} catch (err) {
				reportError(err);
				res.writeHead(500, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
				res.end(errorPage(err, null));
				return;
			}
		}
		// afterBuild: files that code makes (a search index, a favicon), kept in memory. Run when a file is asked for that nothing else answers.
		if (config.afterBuild && path.extname(url.pathname)) {
			try {
				if (!afterFiles) {
					const memory = new Map();
					const names = (await arcmFiles(pagesDir, { recursive: true }).catch(() => [])).filter((f) => !ignored(f)).map((f) => path.relative(pagesDir, f).split(path.sep).join("/").replace(/\.arcm$/, ""));
					if (config.pages?.length) names.push(...(await expandPages(config.pages, { cwd: root })).map((p) => p.name));
					await runAfterBuild(normalizeAfterBuild(config.afterBuild), { outDir: outputDir, pages: names, memory });
					afterFiles = memory;
				}
				const made = afterFiles.get(decodePath(url.pathname).replace(/^\/+/, ""));
				if (made) {
					res.writeHead(200, { "Content-Type": contentType(url.pathname), "Content-Length": made.length, "Cache-Control": "no-store" });
					res.end(req.method === "HEAD" ? undefined : made);
					return;
				}
			} catch (err) {
				afterFiles = null;
				reportError(err);
				res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
				res.end(String(err.message ?? err));
				return;
			}
		}
		if (url.pathname === "/" && !(await fsp.stat(path.join(root, "index.arcm")).then((s) => s.isFile()).catch(() => false))) {
			res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
			res.end(await pageIndex());
			return;
		}
		if (!path.extname(url.pathname) || /\.html$/i.test(url.pathname)) {
			// A path that a rewrite names (/u/:handle) shows that page. Real pages and files came first.
			const rewrite = matchRewrite(pageRoutes().rewrites, url.pathname);
			if (rewrite) {
				const shown = await resolvePage(rewrite.to);
				if (shown.file) { await sendPage(req, res, shown.file, rewrite.to); return; }
			}
			// The notFound page, with a 404 status
			const missing = pageRoutes().notFound && await resolvePage(`/${pageRoutes().notFound}`);
			if (missing?.file) { await sendPage(req, res, missing.file, `/${pageRoutes().notFound}`, 404); return; }
		}
		// A page that doesn't exist yet: keep the tab connected, so creating the file reloads it
		if (!path.extname(url.pathname) || /\.html$/i.test(url.pathname)) {
			res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
			res.end(req.method === "HEAD" ? undefined : `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title></head><body><h1>Not found</h1><p>No .arcm page for <code>${escapeHtml(url.pathname)}</code>. Create it and this page reloads.</p>${reloadScript}</body></html>`);
			return;
		}
		const basename = path.basename(target);
		if (target.endsWith(".arcm") || basename.startsWith(".") || ["package.json", "package-lock.json", CONFIG_FILE, CONFIG_JSON].includes(basename) || !mimeTypes[path.extname(target).toLowerCase()]) {
			res.writeHead(404).end("Not found");
			return;
		}
		await sendFile(req, res, target);
	};

	return {
		async listen() {
			server = http.createServer((req, res) => { handle(req, res).catch((err) => { reportError(err); if (!res.headersSent) res.writeHead(500); res.end("Internal server error"); }); });
			await new Promise((resolve, reject) => {
				server.once("error", reject);
				server.listen(port, host, () => { server.off("error", reject); resolve(); });
			});
			await startWatcher();
			return server.address();
		},
		async close() {
			if (closed) return;
			closed = true;
			clearTimeout(debounceTimer);
			await watcher?.close();
			for (const client of clients) client.end();
			clients.clear();
			await workChain;
			sharedWorker().close();
			if (server?.listening) await new Promise((resolve) => server.close(resolve));
		},
		invalidate: () => invalidate([]),
		proxyRoutes: proxy.routes
	};
}
