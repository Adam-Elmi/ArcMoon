// ###################
// textFill: consecutive lines of text are joined (the layout then wraps them again).
// A line joins the one before only when both are text: a blank line, a comment, a block tag
// or an opening tag ends the paragraph.
// ###################

import { print } from "./tree.js";
import { BLOCK, INLINE, PROTECTED } from "./tags.js";
import { isValuelessRaw } from "./layout.js";

const isRaw = (el) => el.header.props.some((p) => isValuelessRaw(p) || (p.key && ["arcm-raw", "@raw"].includes(p.key.raw.replace(/^["']|["']$/g, ""))));

// can a line of text flow into / out of this node?
const flows = (node, block) => {
	if (node.type === "text" || node.type === "escape") return true;
	if (node.type === "logic") return !node.tokens.some((t) => t.raw.includes("\n"));
	if (node.type !== "element" || print(node).includes("\n")) return false;
	const name = node.name.toLowerCase();
	if (block.has(name) || PROTECTED.has(name)) return false;
	return node.header.selfClosing || INLINE.has(name);
};

function join(children, block) {
	for (let i = 0; i < children.length; i++) {
		if (children[i].type !== "newline") continue;
		let a = i - 1;
		while (a >= 0 && children[a].type === "space") a--;
		let b = i + 1;
		while (b < children.length && children[b].type === "space") b++;
		if (a < 0 || b >= children.length || !flows(children[a], block) || !flows(children[b], block)) continue;
		// two tags or two code blocks next to each other are not a paragraph: at least one side must be text
		const isText = (n) => n.type === "text" || n.type === "escape";
		if (!isText(children[a]) && !isText(children[b])) continue;

		// the text before loses its trailing spaces; one space replaces the line break and the indent
		const prev = children[a];
		if (prev.type === "text") children[a] = { ...prev, token: { ...prev.token, raw: prev.token.raw.trimEnd() } };
		children.splice(a + 1, b - a - 1, { type: "space", token: { type: "space", raw: " " } });
		i = a + 1;
	}
}

export function joinText(node, extraBlock = []) {
	walk(node, new Set([...BLOCK, ...extraBlock.map((n) => n.toLowerCase())]));
}

function walk(node, block) {
	if (node.type === "element" && (PROTECTED.has(node.name.toLowerCase()) || isRaw(node))) return;
	if (!node.children) return;
	join(node.children, block);
	for (const c of node.children) if (c.type === "element") walk(c, block);
}
