// ###################
// format(source, options) -> Promise<string>
// ###################

import { parse } from "./tree.js";
import { layout } from "./layout.js";
import { joinText } from "./fill.js";
import { formatCss, formatJs } from "./code.js";
import { checkOptions, mergeOptions } from "./options.js";
import { sameStructure } from "./verify.js";

const prepare = (source, options) => {
	if (typeof source !== "string") throw new TypeError("format: source must be a string");
	const opts = mergeOptions(checkOptions(options ?? {}));
	const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
	const body = bom ? source.slice(1) : source;
	const crlf = body.includes("\r\n");
	return { opts, crlf, bom, input: crlf ? body.replace(/\r\n/g, "\n") : body };
};

// line breaks and byte order mark go back as they were
const finish = (result, crlf, bom) => ({ text: bom + (crlf ? result.text.replace(/\n/g, "\r\n") : result.text), warnings: result.warnings });

// A pass that broke lines or moved text may leave a layout the next pass would change
// (a tag that now starts a line), so passes repeat until the text stops changing.
const MAX_PASSES = 4;

// ###################
// Layout only, no Prettier: synchronous
// ###################
export function formatLayout(source, options = {}) {
	if (!/\S/.test(source)) return { text: source, warnings: [], changed: false };
	const { opts, crlf, bom, input } = prepare(source, options);
	let text = input;
	let first = null;
	let result;
	for (let i = 0; i < MAX_PASSES; i++) {
		const tree = parse(text);
		if (opts.textFill) joinText(tree, opts.blockTags);
		result = layout(tree, opts);
		first ??= result.warnings;
		if (!result.touched || result.text === text) break;
		text = result.text;
	}
	const done = finish({ text: result.text, warnings: first }, crlf, bom);
	return { ...done, changed: done.text !== source };
}

// ###################
// One pass with Prettier: the tree is laid out twice: the first run finds each block and its indent level,
// the second one writes the formatted blocks.
// ###################
async function pass(input, opts) {
	const tree = parse(input);
	if (opts.textFill) joinText(tree, opts.blockTags);
	const code = { js: opts.js !== false, css: opts.css !== false, results: new Map(), jobs: [] };
	layout(tree, opts, code);
	await Promise.all(
		code.jobs.map(async (job) => {
			const base = { tabWidth: opts.tabWidth, useTabs: opts.useTabs, printWidth: Math.max(opts.printWidth - (job.level + 1) * opts.tabWidth, 20) };
			const result = job.kind === "js" ? await formatJs(job.code, { ...base, ...opts.js }) : await formatCss(job.css, job.count, { ...base, ...opts.css });
			code.results.set(job.node, result);
		})
	);
	code.jobs = [];
	return layout(tree, opts, code);
}

// ###################
// Throws FormatError (with a position) when the source cannot be read.
// If the result does not say the same thing, the source is returned unchanged with a warning.
// ###################
export async function formatWithWarnings(source, options = {}) {
	if (typeof source === "string" && !/\S/.test(source)) return { text: source, warnings: [], changed: false };
	const { opts, crlf, bom, input } = prepare(source, options);
	let text = input;
	let first = null;
	let result;
	for (let i = 0; i < MAX_PASSES; i++) {
		result = await pass(text, opts);
		first ??= result.warnings;
		if (!result.touched || result.text === text) break;
		text = result.text;
	}
	const done = finish({ text: result.text, warnings: first }, crlf, bom);

	if (!sameStructure(input, done.text.replace(/\r\n/g, "\n").replace(/^\uFEFF/, ""), opts.endTag)) {
		return { text: source, warnings: [...done.warnings, { kind: "undone", message: "formatting was undone: the result did not match the source (self-check)" }], changed: false };
	}
	return { ...done, changed: done.text !== source };
}

export async function format(source, options) {
	return (await formatWithWarnings(source, options)).text;
}
