// ###################
// Pages from one template get the same CSS and JS. Write that file once and let every page link to it.
// Only files with exactly the same content are merged, so no page can change.
// ###################

import { createHash } from "node:crypto";

// entries: Map(page name -> path of its CSS or JS file); files: [{ path, contents }] (the file list of the same build)
// -> { entries, files, merged } with the repeats left out. The file kept is the one of the page whose name sorts first,
//    so the result does not depend on the order esbuild lists them.
export function mergeIdentical(entries, files) {
	const byPath = new Map(files.map((file) => [file.path, file]));
	const names = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
	const kept = new Map(); // content hash -> path
	const out = new Map();
	const dropped = new Set();
	for (const name of names) {
		const path = entries.get(name);
		const file = byPath.get(path);
		if (!file) { out.set(name, path); continue; }
		const key = `${path.slice(path.lastIndexOf("."))}:${createHash("sha256").update(file.contents).digest("hex")}`;
		if (!kept.has(key)) { kept.set(key, path); out.set(name, path); continue; }
		out.set(name, kept.get(key));
		if (path !== kept.get(key)) dropped.add(path);
	}
	// the page order stays as it was
	const ordered = new Map([...entries.keys()].map((name) => [name, out.get(name)]));
	return { entries: ordered, files: files.filter((file) => !dropped.has(file.path)), merged: dropped.size };
}
