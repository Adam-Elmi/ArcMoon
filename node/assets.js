// ###################
// Files that HTML attributes point at: <img src="logo.svg">, <source src>, <video src poster>, <audio src>, <track src>, <link href>
// A relative path to a file that exists (next to the .arcm file) is copied to the assets folder with a hash in its name,
// and the attribute gets the new path, the same as url() in CSS. Everything else stays as written: addresses (http:, //, data:),
// paths that start with / (the server's own files, publicDir), #, ? and files that are not there.
// ###################

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, basename, join, resolve } from "node:path";

const ATTRS = { img: ["src"], source: ["src"], video: ["src", "poster"], audio: ["src"], track: ["src"], link: ["href"] };

const isRelative = (value) => typeof value === "string" && value !== "" && !/^([a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(value);

// "a b.png?v=2#x" -> { file: "a b.png", rest: "?v=2#x" }
const split = (value) => {
	const at = value.search(/[?#]/);
	return at === -1 ? { file: value, rest: "" } : { file: value.slice(0, at), rest: value.slice(at) };
};

// tree: the hast tree. Changes the attributes in it and gives back the files to write: [{ path, contents }]
// urlFor(path): the address of a written file, as a page at `name` must write it
export function copyHtmlAssets(tree, { filename, outDir, assetsDir, urlFor, written = new Map() }) {
	if (!filename) return [];
	const from = dirname(filename);
	const files = [];
	const visit = (node) => {
		if (node.type === "element") {
			for (const attr of ATTRS[node.tagName] ?? []) {
				const value = node.properties?.[attr];
				if (!isRelative(value)) continue;
				const { file, rest } = split(value);
				let source;
				try { source = resolve(from, decodeURI(file)); } catch { continue; }
				if (!existsSync(source) || !statSync(source).isFile()) continue;
				let target = written.get(source);
				if (!target) {
					const contents = readFileSync(source);
					const hash = createHash("sha1").update(contents).digest("hex").slice(0, 8).toUpperCase();
					const ext = extname(source);
					target = join(outDir, assetsDir, `${basename(source, ext)}-${hash}${ext}`);
					written.set(source, target);
					files.push({ path: target, contents });
				}
				node.properties[attr] = urlFor(target) + rest;
			}
		}
		for (const child of node.children ?? []) visit(child);
	};
	visit(tree);
	return files;
}
