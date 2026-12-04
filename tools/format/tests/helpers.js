import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { compileInWorker } from "../../../browser/compile.js";

export const root = join(import.meta.dirname, "../../..");
const SKIP = new Set(["node_modules", "dist", ".git"]);

export function findArcm(dir = root, out = []) {
	for (const name of readdirSync(dir)) {
		if (SKIP.has(name)) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) findArcm(path, out);
		else if (name.endsWith(".arcm")) out.push(path);
	}
	return out;
}

const toModuleURL = (code) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
const BLOCK_EDGE = /\s*(<\/?(?:address|article|aside|blockquote|caption|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|legend|li|main|nav|ol|p|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?: [^>]*)?>)\s*/g;
const KEEP = new Set(["pre", "textarea", "script", "style", "xmp", "listing", "plaintext"]);

// ###################
// The page a source builds: HTML text with white space collapsed (kept inside pre, textarea, script, style)
// ###################
// CSS is minified by ArcMoon: compare it the same way
const cssText = (css) => css.replace(/\s+/g, " ").replace(/\s*([{}:;,])\s*/g, "$1").replace(/;}/g, "}").replace(/'/g, "\"").trim();

export async function page(src) {
	const { tree } = await compileInWorker({ src, version: "9.9.9" }, { toModuleURL });
	const html = (node, keep, css) => {
		if (node.type === "root") return node.children.map((n) => html(n, keep, css)).join("");
		if (node.type === "text") return css ? cssText(node.value) : keep ? node.value : node.value.replace(/\s+/g, " ");
		if (node.type === "raw") return node.value;
		if (node.type !== "element") return "";
		const attrs = Object.entries(node.properties ?? {}).map(([k, v]) => ` ${k}="${v}"`).join("");
		const inner = node.children.map((n) => html(n, keep || KEEP.has(node.tagName), css || node.tagName === "style")).join("");
		return `<${node.tagName}${attrs}>${inner}</${node.tagName}>`;
	};
	// browsers ignore white space at the edges of block boxes
	return html(tree, false).replace(BLOCK_EDGE, "$1").trim();
}
