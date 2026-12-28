// ###################
// Tree: tokens grouped into elements, code blocks, comments and text.
// Every token stays in the tree, so print(parse(source)) === source.
//
// root      { type: "root", children }
// element   { type: "element", name, header, children, end }   end is null for [name !]
// header    { tokens, name, props, selfClosing }               tokens: "[" … "]", all of them
// prop      { key, value }                                      key: token or null; value: { type, tokens }
// end       { tokens, name }                                    [end] has name null
// logic     { type: "logic", runtime, tokens }                  ${ }$ or runtime ${ }$
// leaf      { type: "text" | "escape" | "space" | "newline" | "comment" | "commentBlock", token }
// ###################

import { FormatError, scan } from "./scan.js";

const JUNK = new Set(["space", "newline", "comment", "commentBlock"]);
const LEAVES = new Set(["text", "escape", "space", "newline", "comment", "commentBlock"]);

export function parse(source) {
	const tokens = scan(source);
	let i = 0;

	const fail = (message, token = tokens[i]) => {
		if (!token) {
			const last = tokens.at(-1);
			const end = last ? { line: last.line, character: last.character + last.raw.length } : { line: 0, character: 0 };
			throw new FormatError(message, end.line, end.character);
		}
		throw new FormatError(message, token.line, token.character);
	};

	const skipJunk = () => {
		while (i < tokens.length && JUNK.has(tokens[i].type)) i++;
	};

	const expect = (type, message) => {
		skipJunk();
		if (!tokens[i] || tokens[i].type !== type) fail(message);
		return tokens[i++];
	};

	// ###################
	// ${ }$ or runtime ${ }$: returns the tokens it used
	// ###################
	const readLogic = () => {
		const from = i;
		if (tokens[i].type === "runtime") {
			i++;
			while (tokens[i] && tokens[i].type === "space") i++;
		}
		expect("logicOpen", "expected ${ after runtime");
		i += 2;
		return tokens.slice(from, i);
	};

	const readValue = (key) => {
		skipJunk();
		const t = tokens[i];
		if (t && (t.type === "string" || t.type === "number" || t.type === "boolean")) {
			i++;
			return { type: t.type, tokens: [t] };
		}
		if (t && (t.type === "logicOpen" || t.type === "runtime")) return { type: "logic", tokens: readLogic() };
		// [pre = @raw], [textarea = @autosize]: the directive without a value (true), kept as written
		if (t && t.type === "word" && !key && ["@raw", "arcm-raw", "@autosize", "arcm-autosize", "@print", "arcm-print"].includes(t.raw)) {
			i++;
			return { type: "word", tokens: [t] };
		}
		if (t && t.type === "word" && !key && ["@ref", "@shared-ref", "arcm-ref", "arcm-shared-ref"].includes(t.raw)) fail(`${t.raw} needs a value, like ${t.raw}: "name"`);
		if (t && t.type === "word") fail(`unquoted value ${t.raw}; write "${t.raw}"`);
		return fail(key ? `missing value for prop ${key.raw}` : "expected a value");
	};

	const readProps = () => {
		const props = [];
		while (true) {
			skipJunk();
			let key = null;
			if (tokens[i] && tokens[i].type === "key") {
				key = tokens[i++];
				expect("colon", `expected : after ${key.raw}`);
			}
			props.push({ key, value: readValue(key) });
			skipJunk();
			if (!tokens[i] || tokens[i].type !== "comma") return props;
			i++;
			skipJunk();
			if (tokens[i] && (tokens[i].type === "close" || tokens[i].type === "bang")) fail("unexpected , before ]");
		}
	};

	// ###################
	// [name = props !] or [end] or [end:name]; tokens[i] is "["
	// ###################
	const readHeader = () => {
		const from = i;
		i++;
		const nameToken = tokens[i++];
		const header = { tokens: null, name: nameToken.raw, props: [], selfClosing: false };

		skipJunk();
		if (nameToken.type !== "end" && tokens[i] && tokens[i].type === "equal") {
			i++;
			header.props = readProps();
		}
		skipJunk();
		if (nameToken.type !== "end" && tokens[i] && tokens[i].type === "bang") {
			header.selfClosing = true;
			i++;
			skipJunk();
			if (!tokens[i] || tokens[i].type !== "close") fail("! must come right before ]");
		}
		expect("close", nameToken.type === "end" ? "expected ] after end" : "expected ] to close the block header");
		header.tokens = tokens.slice(from, i);
		header.nameToken = nameToken;
		return header;
	};

	const root = { type: "root", children: [] };
	const stack = [];
	const current = () => (stack.length ? stack.at(-1).children : root.children);

	while (i < tokens.length) {
		const t = tokens[i];

		if (LEAVES.has(t.type)) {
			current().push({ type: t.type, token: t });
			i++;
		} else if (t.type === "logicOpen" || t.type === "runtime") {
			const used = readLogic();
			current().push({ type: "logic", runtime: used[0].type === "runtime", tokens: used });
		} else if (t.type === "open") {
			const header = readHeader();
			if (header.nameToken.type === "end") {
				const open = stack.pop();
				if (!open) fail(`[${header.name}] has no open block to close`, header.nameToken);
				if (header.name.startsWith("end:")) {
					const name = header.name.slice(4);
					if (!name) fail("write the block name after end: like [end:div]", header.nameToken);
					if (name !== open.name) {
						fail(`[end:${name}] does not match [${open.name}] opened at ${open.header.tokens[0].line + 1}:${open.header.tokens[0].character + 1}`, header.nameToken);
					}
				}
				open.end = { tokens: header.tokens, name: header.name === "end" ? null : header.name.slice(4) };
			} else {
				const element = { type: "element", name: header.name, header, children: [], end: null };
				current().push(element);
				if (!header.selfClosing) stack.push(element);
			}
		} else {
			fail(`unexpected ${t.raw}`);
		}
	}

	if (stack.length) {
		const open = stack.at(-1);
		const start = open.header.tokens[0];
		fail(`[${open.name}] is missing [end]`, start);
	}

	return root;
}

// ###################
// The source text of a node (or of the whole tree)
// ###################
export function print(node) {
	if (node.type === "root") return node.children.map(print).join("");
	if (node.type === "element") {
		const body = node.children.map(print).join("");
		const end = node.end ? node.end.tokens.map((t) => t.raw).join("") : "";
		return node.header.tokens.map((t) => t.raw).join("") + body + end;
	}
	if (node.type === "logic") return node.tokens.map((t) => t.raw).join("");
	return node.token.raw;
}
