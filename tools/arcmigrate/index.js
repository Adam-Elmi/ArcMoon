import { copyFile, lstat, mkdir, readFile, readdir, readlink, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "parse5";

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const BOOLEAN = new Set(["allowfullscreen", "async", "autofocus", "autoplay", "checked", "controls", "default", "defer", "disabled", "formnovalidate", "hidden", "inert", "ismap", "itemscope", "loop", "multiple", "muted", "nomodule", "novalidate", "open", "playsinline", "readonly", "required", "reversed", "selected"]);

const quote = (value) => `"${String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

const escapeText = (value) => String(value)
	.replaceAll("\\", "\\\\")
	.replaceAll("[", "\\[")
	.replaceAll("#", "\\#")
	.replaceAll("${", "\\${");

const escapeRaw = (value) => String(value).replaceAll("[", "\\[");

const rawHtml = (value) => `\${ ({ raw: ${JSON.stringify(value)} }) }$`;

// An HTML comment becomes an ArcMoon ### comment (it can sit anywhere, even inside a line of text). Conditional
// comments (<!--[if IE]>) do work in the page, and a comment with ### inside could not be written this way:
// those stay as raw HTML.
const comment = (data) => (/^\s*(\[(?:if|endif)\b|<!\[)/i.test(data) || data.includes("###") || data.startsWith("#") || data.endsWith("#") ? rawHtml(`<!--${data}-->`) : `###${data}###`);

const childNodes = (node) => node.content?.childNodes ?? node.childNodes ?? [];

const convertNode = (node) => {
	if (node.nodeName === "#text") return escapeText(node.value);
	if (node.nodeName === "#comment") return comment(node.data);
	if (node.nodeName === "#documentType") {
		if (node.name.toLowerCase() === "html" && !node.publicId && !node.systemId) return "[doctype!]";
		let value = `<!DOCTYPE ${node.name}`;
		if (node.publicId) value += ` PUBLIC ${quote(node.publicId)}`;
		if (node.systemId) value += `${node.publicId ? " " : " SYSTEM "}${quote(node.systemId)}`;
		return rawHtml(`${value}>`);
	}
	if (node.tagName) {
		const tag = node.tagName;
		const attrs = (node.attrs ?? []).map(({ name, value }) => {
			const val = BOOLEAN.has(name.toLowerCase()) && value === "" ? "true" : quote(value);
			return `${quote(name)}: ${val}`;
		});
		const raw = tag === "script" || tag === "style";
		if (raw) attrs.push('"arcm-raw": true');
		const header = `[${tag}${attrs.length ? ` = ${attrs.join(", ")}` : ""}${VOID.has(tag) ? " !" : ""}]`;
		if (VOID.has(tag)) return header;
		const body = childNodes(node).map((child) => raw && child.nodeName === "#text" ? escapeRaw(child.value) : convertNode(child)).join("");
		return `${header}${body}[end]`;
	}
	if (node.nodeName === "#document" || node.nodeName === "#document-fragment") return childNodes(node).map(convertNode).join("");
	throw new Error(`Unsupported HTML node: ${node.nodeName ?? "(unknown)"}`);
};

// What went wrong when the parser had to recover, in words. A missing doctype is the usual one and is not a mistake in the page.
const parseNote = (errors) => {
	const parts = [];
	if (errors.some((e) => e.code === "missing-doctype")) parts.push("no <!doctype html>, so <html>, <head> and <body> are added");
	const others = errors.filter((e) => e.code !== "missing-doctype");
	if (others.length) {
		const codes = [...new Set(others.map((e) => e.code))].slice(0, 3).join(", ");
		parts.push(`HTML parser recovered from ${others.length} parse issue${others.length === 1 ? "" : "s"} (${codes}); the converted output may differ from the source`);
	}
	return parts.join("; ");
};

export function htmlToArcMoon(source, { onParseError = () => {} } = {}) {
	if (typeof source !== "string") throw new TypeError("htmlToArcMoon: source must be a string");
	const document = parse(source, { onParseError });
	return `${convertNode(document)}\n`;
}

const inside = (parent, child) => {
	const rel = path.relative(parent, child);
	return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
};

// A folder named node_modules, or one that starts with a dot (.git, .cache), is not part of the site: it is skipped unless named in include
const skipped = (name, include) => (name === "node_modules" || name.startsWith(".")) && !include.includes(name);

export async function migrateHtmlDirectory(inputDir, outputDir, { onWarning = () => {}, onFile = () => {}, dryRun = false, force = false, include = [] } = {}) {
	const source = path.resolve(inputDir);
	const output = path.resolve(outputDir);
	const sourceStat = await lstat(source).catch((error) => {
		if (error.code === "ENOENT") throw new Error(`Folder not found: ${inputDir}`);
		throw error;
	});
	if (!sourceStat.isDirectory()) throw new Error(`Input is not a folder: ${inputDir}`);
	if (source === output || inside(source, output)) throw new Error("Output folder must be outside the input folder");
	const existing = await readdir(output).catch((error) => {
		if (error.code === "ENOENT") return [];
		throw error;
	});
	if (existing.length && !force) throw new Error(`Output folder is not empty: ${outputDir}. Use --force to write into it.`);

	let converted = 0;
	let copied = 0;
	const skippedDirs = [];
	const generated = new Set();
	const visit = async (dir) => {
		const entries = await readdir(dir, { withFileTypes: true });
		for (const entry of entries) {
			const from = path.join(dir, entry.name);
			const rel = path.relative(source, from);
			const to = path.join(output, rel);
			if (entry.isDirectory()) {
				if (skipped(entry.name, include)) {
					skippedDirs.push(rel);
					continue;
				}
				if (!dryRun) await mkdir(to, { recursive: true });
				await visit(from);
				continue;
			}
			if (entry.isSymbolicLink()) {
				if (!dryRun) {
					await mkdir(path.dirname(to), { recursive: true });
					await symlink(await readlink(from), to);
				}
				onFile("copy", rel);
				copied++;
				continue;
			}
			if (!entry.isFile()) continue;
			if (/\.html?$/i.test(entry.name)) {
				const errors = [];
				const arcmoon = htmlToArcMoon(await readFile(from, "utf8"), { onParseError: (error) => errors.push(error) });
				const target = to.replace(/\.html?$/i, ".arcm");
				if (generated.has(target)) throw new Error(`Multiple HTML files map to the same ArcMoon file: ${path.relative(output, target)}`);
				generated.add(target);
				if (errors.length) onWarning(`${rel}: ${parseNote(errors)}`);
				if (!dryRun) {
					await mkdir(path.dirname(target), { recursive: true });
					await writeFile(target, arcmoon);
				}
				onFile("convert", rel, path.relative(output, target));
				converted++;
			} else {
				if (!dryRun) {
					await mkdir(path.dirname(to), { recursive: true });
					await copyFile(from, to);
				}
				onFile("copy", rel);
				copied++;
			}
		}
	};

	if (!dryRun) await mkdir(output, { recursive: true });
	await visit(source);
	return { converted, copied, output, skipped: skippedDirs };
}
