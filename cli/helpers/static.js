// ###################
// Serving files, shared by the dev server and (later) the preview server
// Policy (which files may be served) stays with the caller
// ###################

import { createReadStream } from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export const mimeTypes = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain", ".map": "application/json", ".wasm": "application/wasm" };

export const inside = (parent, child) => child === parent || child.startsWith(parent + path.sep);

// A path can be encoded more than once ("%252e%252e"), so decode until it stops changing, up to 3 times
// null when it can't be decoded
export const decodePath = (pathname) => {
	try {
		let decoded = pathname;
		for (let i = 0; i < 3; i++) decoded = decodeURIComponent(decoded);
		return decoded;
	} catch {
		return null;
	}
};

// The file a URL path points to, or null when it leaves root, is a dotfile (but .arcm) or is in node_modules
export const safePath = (root, pathname) => {
	const decoded = decodePath(pathname);
	if (decoded === null) return null;
	const target = path.resolve(root, `.${decoded.startsWith("/") ? decoded : `/${decoded}`}`);
	const parts = target.split(path.sep);
	if (!inside(root, target) || parts.some((part) => part.startsWith(".") && !part.endsWith(".arcm")) || parts.includes("node_modules")) return null;
	return target;
};

export const contentType = (file) => {
	const ext = path.extname(file).toLowerCase();
	const type = mimeTypes[ext] ?? "application/octet-stream";
	return type.startsWith("text/") || [".js", ".mjs", ".svg", ".json"].includes(ext) ? `${type}; charset=utf-8` : type;
};

// "bytes=0-99", "bytes=100-" or "bytes=-500" -> { start, end }. null: no range, or one we don't handle (we send the whole file). "unsatisfiable" when it is outside the file.
export function parseRange(header, size) {
	const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? "").trim());
	if (!m || (m[1] === "" && m[2] === "")) return null;
	let start, end;
	if (m[1] === "") { start = Math.max(0, size - Number(m[2])); end = size - 1; }
	else { start = Number(m[1]); end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1); }
	if (start >= size || start > end) return "unsatisfiable";
	return { start, end };
}

// Send a file, in one piece or the part a Range header asks for (audio and video need it to jump around).
// 404 when it can't be read or isn't a file. options: { status = 200, headers = {} }
export async function sendFile(req, res, file, { status = 200, headers = {} } = {}) {
	let stat;
	try {
		stat = await fsp.stat(file);
		if (!stat.isFile()) throw new Error("not a file");
	} catch {
		res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
		return;
	}
	const base = { "Content-Type": contentType(file), "Cache-Control": "no-store", "Accept-Ranges": "bytes", ...headers };
	const range = status === 200 ? parseRange(req.headers.range, stat.size) : null;
	if (range === "unsatisfiable") {
		res.writeHead(416, { ...base, "Content-Range": `bytes */${stat.size}` }).end();
		return;
	}
	const part = range ?? { start: 0, end: stat.size - 1 };
	const length = stat.size === 0 ? 0 : part.end - part.start + 1;
	res.writeHead(range ? 206 : status, { ...base, "Content-Length": length, ...(range ? { "Content-Range": `bytes ${part.start}-${part.end}/${stat.size}` } : {}) });
	if (req.method === "HEAD" || length === 0) { res.end(); return; }
	const stream = createReadStream(file, { start: part.start, end: part.end });
	stream.on("error", () => res.destroy());
	res.on("close", () => stream.destroy());
	stream.pipe(res);
}
