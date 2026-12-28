// ###################
// dev: { proxy: { "/api": "http://localhost:3000" } }
// Forward requests that start with a path to another server, so a page can call its backend from the same address
// ###################

import http from "node:http";
import https from "node:https";
import pc from "picocolors";
import { reportError } from "./report.js";

const hopByHop = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "upgrade"];

// { "/api": "http://localhost:3000" } -> [{ prefix, target }], the longest prefix first
// Throws a message that names the wrong entry
export function parseProxy(table) {
	if (table === undefined || table === null) return [];
	if (typeof table !== "object" || Array.isArray(table)) throw new Error('dev.proxy must be an object, like { "/api": "http://localhost:3000" }');
	const routes = [];
	for (const [prefix, value] of Object.entries(table)) {
		if (!prefix.startsWith("/") || prefix === "/") throw new Error(`dev.proxy "${prefix}": the path must start with "/" and name a folder, like "/api"`);
		let target;
		try { target = new URL(value); } catch { throw new Error(`dev.proxy "${prefix}": "${value}" is not an address. Use something like "http://localhost:3000"`); }
		if (target.protocol !== "http:" && target.protocol !== "https:") throw new Error(`dev.proxy "${prefix}": the address must start with http:// or https://`);
		if (target.pathname !== "/" || target.search || target.hash) throw new Error(`dev.proxy "${prefix}": use only the address, like "${target.origin}". The request path is sent as it is`);
		routes.push({ prefix: prefix.replace(/\/+$/, ""), target });
	}
	return routes.sort((a, b) => b.prefix.length - a.prefix.length);
}

// "/api" matches "/api" and "/api/me", not "/apiary"
export const matchProxy = (routes, pathname) => routes.find(({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`)) ?? null;

// The path and query are the normalized ones ("/api/../x" is "/x", which is not proxied), so what we matched is what we send
export function proxyRequest(req, res, route, url, { onError, onReach } = {}) {
	const { target } = route;
	const headers = { ...req.headers, host: target.host, "x-forwarded-host": req.headers.host ?? "", "x-forwarded-proto": "http", "x-forwarded-for": [req.headers["x-forwarded-for"], req.socket.remoteAddress].filter(Boolean).join(", ") };
	for (const name of hopByHop) delete headers[name];
	const client = target.protocol === "https:" ? https : http;
	const upstream = client.request({ protocol: target.protocol, hostname: target.hostname, port: target.port || undefined, method: req.method, path: url.pathname + url.search, headers }, (answer) => {
		onReach?.(route);
		const out = { ...answer.headers };
		for (const name of hopByHop) delete out[name];
		res.writeHead(answer.statusCode, answer.statusMessage, out);
		answer.pipe(res);
		answer.on("error", () => res.destroy());
	});
	upstream.on("error", (err) => {
		onError?.(err, route);
		if (res.headersSent) { res.destroy(); return; }
		res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
		res.end(`502: can't reach ${target.origin} (${err.code ?? err.message}).\nIs the backend for "${route.prefix}" running?`);
	});
	// The tab closed or went away: stop the work for it
	res.on("close", () => { if (!res.writableFinished) upstream.destroy(); });
	req.pipe(upstream);
}

// ###################
// What a server needs: handle(req, res) sends a matching request to the backend and returns true, or returns false.
// getConfig() is read each time, so a changed arcmoon.config.js takes effect. Wrong entries stop the start, and are only reported on a reload.
// ###################
export function createProxy(getConfig) {
	let table = getConfig().dev?.proxy;
	let parsed = parseProxy(table);
	const routes = () => {
		const now = getConfig().dev?.proxy;
		if (now !== table) {
			table = now;
			try { parsed = parseProxy(table); } catch (err) { reportError(err); parsed = []; }
		}
		return parsed;
	};
	// Say once that a backend is down, and again only after it was back
	const unreachable = new Set();
	const failed = (err, route) => {
		if (unreachable.has(route.prefix)) return;
		unreachable.add(route.prefix);
		console.log(`${pc.yellow("proxy:")} can't reach ${route.target.origin} for ${route.prefix} (${err.code ?? err.message})`);
	};
	const reached = (route) => unreachable.delete(route.prefix);
	const handle = (req, res) => {
		if (!routes().length) return false;
		let url;
		try { url = new URL(req.url, "http://localhost"); } catch { return false; }
		const route = matchProxy(routes(), url.pathname);
		if (!route) return false;
		proxyRequest(req, res, route, url, { onError: failed, onReach: reached });
		return true;
	};
	return { routes, handle };
}
