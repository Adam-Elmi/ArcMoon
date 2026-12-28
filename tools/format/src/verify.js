// ###################
// Self-check: does the formatted text still say the same thing?
// Compares everything except white space, quote style and code that Prettier formats.
// ###################

import { parse, print } from "./tree.js";
import { logicText, unquote, isValuelessRaw } from "./layout.js";

const RAW = new Set(["pre", "textarea", "script", "xmp", "listing", "plaintext"]);
const isComment = (t) => t.type === "comment" || t.type === "commentBlock";

const headerSig = (h) => [
	h.name,
	h.selfClosing,
	h.props.map((p) => [p.key ? unquote(p.key.raw) : null, p.value.type, p.value.type === "string" ? unquote(p.value.tokens[0].raw) : p.value.type === "logic" ? logicText(p.value.tokens) : p.value.tokens[0].raw]),
	h.tokens.filter(isComment).map((t) => t.raw)
];

const isRawBody = (el) => {
	const prop = el.header.props.find((p) => p.key && ["arcm-raw", "@raw"].includes(unquote(p.key.raw)));
	return RAW.has(el.name.toLowerCase()) || el.header.props.some(isValuelessRaw) || (prop && unquote(prop.value.tokens[0].raw) === "true");
};

// text and the white space between pieces of text count as one run, so a long line may be broken
const sig = (children, ends) => {
	const out = [];
	let run = "";
	const flush = () => {
		const text = run.replace(/\s+/g, " ").trim();
		if (text) out.push(["t", text]);
		run = "";
	};
	for (const c of children) {
		if (c.type === "text" || c.type === "space" || c.type === "newline") {
			run += c.token.raw;
			continue;
		}
		flush();
		out.push(...one(c, ends));
	}
	flush();
	return out;
};

const one = (c, ends) => {
	switch (c.type) {
		case "escape":
		case "comment":
		case "commentBlock":
			return [[c.type, c.token.raw]];
		case "logic": {
			const code = c.tokens.find((t) => t.type === "logic").raw;
			return [["logic", c.runtime, code.includes("\n") ? null : code]];
		}
		default: {
			const body = isRawBody(c) ? ["raw", c.children.map(print).join("")] : c.name.toLowerCase() === "style" ? ["style", c.children.filter((x) => x.type === "logic").map(print)] : sig(c.children, ends);
			return [["el", headerSig(c.header), body, ends ? c.end?.name : undefined]];
		}
	}
};

// endTag "named" or "short" changes how [end] is written on purpose, so the end names are not compared
export function sameStructure(before, after, endTag = "keep") {
	const ends = endTag === "keep";
	try {
		return JSON.stringify(sig(parse(before).children, ends)) === JSON.stringify(sig(parse(after).children, ends));
	} catch {
		return false;
	}
}
