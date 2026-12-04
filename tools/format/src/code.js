// ###################
// Code blocks: JS in ${ }$ and CSS in [style], formatted with Prettier.
// Anything Prettier cannot read, or that would change meaning, is left as written (null).
// ###################

import * as prettier from "prettier";
import { scan } from "./scan.js";

const tryFormat = async (code, options) => {
	try {
		return (await prettier.format(code, options)).trimEnd();
	} catch {
		return null;
	}
};

// ###################
// ArcMoon reads a block that is one expression as a value ({ raw: x } is an object, not a block),
// so an expression is formatted as an expression; the rest as a program
// ###################
export async function formatJs(code, options) {
	if (!code.trim()) return null;
	let out = await tryFormat(code, { ...options, parser: "__js_expression" });
	if (out === null) {
		// still an expression for ArcMoon? then do not risk reading it as a block
		if ((await tryFormat(`(${code}\n)`, { ...options, parser: "babel" })) !== null && /^\s*[{(]/.test(code)) return null;
		out = await tryFormat(code, { ...options, parser: "babel" });
	}
	if (out === null || out === "") return null;
	// the block must still end where it ended
	try {
		const tokens = scan(`\${${out}}$`);
		if (tokens.length !== 3 || tokens[1].raw !== out) return null;
	} catch {
		return null;
	}
	return out;
}

// ###################
// CSS with each ${ }$ turned into __arcmN__ for Prettier; they must all come back exactly once
// ###################
export async function formatCss(css, count, options) {
	if (!css.trim()) return null;
	const out = await tryFormat(css, { ...options, parser: "css" });
	if (out === null) return null;
	for (let i = 0; i < count; i++) if (out.split(`__arcm${i}__`).length !== 2) return null;
	return out;
}
