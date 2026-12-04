// ###################
// Colored code frames for the dev error page, when the project has `arcmoon-highlight` installed.
// Server side only: nothing is sent to the browser to run, and nothing is fetched. Without the package,
// or if it fails, callers keep the plain frame.
// ###################

import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

// ###################
// The project's arcmoon-highlight: a function (source) => html, or null.
// ###################
export async function loadHighlighter(root) {
	try {
		const file = createRequire(path.join(root, "noop.js")).resolve("arcmoon-highlight");
		const mod = await import(pathToFileURL(file).href);
		return typeof mod.staticHighlight === "function" ? mod.staticHighlight : null;
	} catch {
		return null;
	}
}

const ENTITY = /^&(?:amp|lt|gt|quot|#39);$/;
const TOKEN = /<span style="[^"<>&]*">|<\/span>|&[#\w]+;|[^<&]+|[\s\S]/g;
const escape = (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c;

// ###################
// Make highlighter output safe to put in a page: only <span style="…"> (flat, balanced) and the few entities
// pass; anything else is shown as text. It is HTML from a package, so it is not trusted as it is.
// ###################
export function cleanHighlight(html) {
	const parts = [];
	let depth = 0;
	for (const t of String(html).match(TOKEN) ?? []) {
		if (t.startsWith("<span style=")) {
			depth++;
			parts.push(t);
		} else if (t === "</span>") {
			if (depth > 0) {
				depth--;
				parts.push(t);
			}
		} else if (t.startsWith("&")) {
			parts.push(ENTITY.test(t) ? t : t.replace(/./g, escape));
		} else parts.push(t.replace(/[<>&"']/g, escape));
	}
	return parts.join("") + "</span>".repeat(depth);
}

// ###################
// Lines of highlighted html. A span that crosses a line break is closed there and opened again on the next line.
// ###################
export function splitLines(html) {
	const lines = [];
	let current = "";
	const open = [];
	for (const t of html.match(TOKEN) ?? []) {
		if (t.startsWith("<span style=")) {
			open.push(t);
			current += t;
		} else if (t === "</span>") {
			open.pop();
			current += t;
		} else if (t.includes("\n")) {
			const pieces = t.split("\n");
			pieces.forEach((piece, i) => {
				current += piece;
				if (i < pieces.length - 1) {
					lines.push(current + "</span>".repeat(open.length));
					current = open.join("");
				}
			});
		} else current += t;
	}
	lines.push(current + "</span>".repeat(open.length));
	return lines.map((l) => l.replace(/\r$/, "").replace(/\r<\/span>/g, "</span>"));
}

// ###################
// The error's lines (one above, one below) in the same layout as the terminal frame:
//   1 | [div]
// > 2 | [p]x
//     |     ^
// position: { line, character }, both 0-based. Returns html, or null when the position isn't in the file.
// ###################
export function highlightedFrame(highlight, text, position) {
	if (!position || !Number.isInteger(position.line) || position.line < 0) return null;
	const lines = splitLines(cleanHighlight(highlight(text)));
	if (position.line >= lines.length) return null;
	const first = Math.max(0, position.line - 1);
	const last = Math.min(lines.length - 1, position.line + 1);
	const width = String(last + 1).length;
	const out = [];
	for (let i = first; i <= last; i++) {
		const mark = i === position.line ? "&gt;" : " ";
		out.push(`${mark} ${String(i + 1).padStart(width)} | ${lines[i]}`);
		if (i === position.line) out.push(`  ${" ".repeat(width)} | ${" ".repeat(Math.max(0, position.character))}^`);
	}
	return out.join("\n");
}
