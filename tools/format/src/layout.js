// ###################
// Layout: indent, tag spacing, long tags, blank lines, comments, quotes, ignore.
// Code blocks and raw bodies are copied as written here.
// ###################

import { print } from "./tree.js";
import { cssLiteralLines, literalLines } from "./js.js";
import { BLOCK, PROTECTED } from "./tags.js";


const IGNORE = "arcmoon-format-ignore";

export const unquote = (raw) => (raw[0] === "\"" || raw[0] === "'" ? raw.slice(1, -1) : raw);

// ###################
// 'a' becomes "a" only when nothing inside could change meaning
// ###################
const quote = (raw) => {
	if (raw[0] !== "'") return raw;
	const inner = raw.slice(1, -1);
	return /["'\\]/.test(inner) ? raw : `"${inner}"`;
};

// [pre = @raw] or [pre = arcm-raw]: the directive without a value (true)
export const isValuelessRaw = (p) => !p.key && ["arcm-raw", "@raw"].includes(p.value?.tokens?.[0]?.raw);

const isRawHeader = (header) => {
	if (header.props.some(isValuelessRaw)) return true;
	const prop = header.props.find((p) => p.key && ["arcm-raw", "@raw"].includes(unquote(p.key.raw)));
	if (!prop) return false;
	const token = prop.value.tokens[0];
	return (prop.value.type === "boolean" && token.raw === "true") || (prop.value.type === "string" && unquote(token.raw) === "true");
};

const isIgnoreComment = (token) => {
	const text = token.type === "comment" ? token.raw.slice(1) : token.raw.slice(3, -3);
	return text.trim() === IGNORE;
};

export const logicText = (tokens) => {
	const body = tokens.filter((t) => t.type !== "runtime" && t.type !== "space").map((t) => t.raw).join("");
	return tokens[0].type === "runtime" ? `runtime ${body}` : body;
};

// ###################
// Header model: name, props, comments by position. null means "too unusual: keep as written"
// ###################
function headerModel(header) {
	const t = header.tokens;
	const last = t.length - 1;
	let k = 2;

	// comments and spaces up to the next real token
	const junk = () => {
		const items = [];
		let newline = false;
		while (k < last && ["space", "newline", "comment", "commentBlock"].includes(t[k].type)) {
			const x = t[k++];
			if (x.type === "newline") newline = true;
			else if (x.type === "comment" || x.type === "commentBlock") {
				items.push({ text: x.raw, kind: x.type, ownLine: newline });
				newline = false;
			}
		}
		return items;
	};

	const model = { name: header.name, nameSlot: junk(), props: [], bang: false };

	if (t[k].type === "equal") {
		k++;
		if (junk().length) return null;
		while (true) {
			let key = null;
			if (t[k].type === "key") {
				key = quote(t[k++].raw);
				if (junk().length) return null;
				k++; // colon
				if (junk().length) return null;
			}
			let value;
			if (t[k].type === "runtime" || t[k].type === "logicOpen") {
				const from = k;
				if (t[k].type === "runtime") k++;
				while (t[k].type === "space") k++;
				k += 3;
				value = logicText(t.slice(from, k));
			} else {
				value = t[k].type === "string" ? quote(t[k].raw) : t[k].raw;
				k++;
			}
			const after = junk();
			const prop = { text: (key ? `${key}: ` : "") + value, slot: [] };
			model.props.push(prop);
			if (t[k].type === "comma") {
				if (after.length) return null;
				k++;
				prop.slot = junk();
				continue;
			}
			prop.slot = after;
			break;
		}
	}

	if (t[k].type === "bang") {
		model.bang = true;
		k++;
		if (junk().length) return null;
	}
	return k === last ? model : null;
}

const hasComment = (model) => model.nameSlot.length > 0 || model.props.some((p) => p.slot.length > 0);

// ###################
// The opening tag as text (may have several lines). `col` is where it starts, `base` the indent of its line.
// ###################
function formatHeader(header, col, base, unit, printWidth, width) {
	const verbatim = () => header.tokens.map((t) => t.raw).join("");
	const model = headerModel(header);
	if (!model) return verbatim();

	const closer = model.bang ? " !]" : "]";
	const single = `[${model.name}${model.props.length ? ` = ${model.props.map((p) => p.text).join(", ")}` : ""}${model.bang ? " !" : ""}]`;
	const comments = hasComment(model);

	if (!comments) {
		if (model.props.length < 2) return single;
		if (!single.includes("\n") && col + width(single) <= printWidth) return single;
	}

	// broken layout
	const lines = [];
	let cur = `[${model.name}`;
	let endsInComment = false;
	const newline = (indent) => {
		lines.push(cur);
		cur = indent;
		endsInComment = false;
	};
	const slot = (items, indent) => {
		for (const item of items) {
			if (item.ownLine || endsInComment) {
				newline(indent);
				cur += item.text;
			} else {
				cur += ` ${item.text}`;
			}
			endsInComment = item.kind === "comment";
		}
	};

	const propIndent = base + unit;
	const alignIndent = `${propIndent}  `;
	slot(model.nameSlot, propIndent);
	model.props.forEach((p, i) => {
		if (i === 0) {
			newline(propIndent);
			cur += `= ${p.text}`;
		} else {
			cur += p.text;
		}
		if (i < model.props.length - 1) cur += ",";
		slot(p.slot, alignIndent);
		if (i < model.props.length - 1) newline(alignIndent);
	});

	if (endsInComment) {
		newline(base);
		cur += model.bang ? "!]" : "]";
	} else {
		cur += closer;
	}
	lines.push(cur);
	return lines.join("\n");
}

// ###################
// layout(root, options) -> { text, warnings }
// ###################
// code: { js, css (enabled), results: Map(node -> formatted | null), jobs: [] (asked for, when no result yet) }
export function layout(root, options, code = {}) {
	const { tabWidth, useTabs, printWidth, endTag, textLayout } = options;
	const blockTags = new Set([...BLOCK, ...(options.blockTags ?? []).map((n) => n.toLowerCase())]);
	const results = code.results ?? new Map();
	const jobs = code.jobs ?? [];
	const unit = useTabs ? "\t" : " ".repeat(tabWidth);
	const indent = (n) => unit.repeat(n);
	const width = (s) => s.replace(/\t/g, " ".repeat(tabWidth)).length;
	const warnings = [];

	const out = [];
	let line = "";
	let atStart = true;
	let level = 0;
	let blanks = 0;
	let seen = false;
	let touched = false; // a line was broken or a body moved: the result may need another pass
	const stack = [];

	// what the current line holds, for wrapping long text: starts with text, where it may break, inline depth
	// lead: elements opened before anything else on the line (their text may be broken); depth: elements open now
	const freshLine = () => ({ ok: true, cands: [], depth: 0, lead: 0, leading: true });
	// the indent level of a new line started here
	const nextLevel = () => (stack.length ? stack.at(-1).lineLevel + 1 : 0);
	const content = () => {
		info.leading = false;
	};
	let info = freshLine();

	const ensureIndent = (isEnd) => {
		if (!atStart) return;
		const top = stack.at(-1);
		level = isEnd ? (top ? top.lineLevel : 0) : top ? top.lineLevel + 1 : 0;
		line = indent(level);
		atStart = false;
	};

	// text that may hold line breaks, copied as written
	const put = (text) => {
		if (!text.includes("\n")) {
			line += text;
			return;
		}
		const parts = text.split("\n");
		// the line this text starts on may be too long: break it before the text that continues below
		const first = `${line}${parts[0]}`;
		const lines = info.ok && info.cands.length && width(first) > printWidth ? wrap(first, info.cands) : [first];
		if (lines.length > 1) touched = true;
		for (const l of lines) out.push(`${l}\n`);
		info.cands = []; // the rest of the last line can still be wrapped
		for (let i = 1; i < parts.length - 1; i++) out.push(`${parts[i]}\n`);
		line = parts.at(-1);
		seen = true;
		blanks = 0;
	};

	// a line longer than printWidth is broken at the spaces it already has (never joined);
	// a new line gets the indent a line started there would get
	const wrap = (text, cands) => {
		const lead = /^[ \t]*/.exec(text)[0];
		const pieces = [];
		let from = lead.length;
		let sep = "";
		let level = 0;
		for (const c of cands) {
			if (c.start < from || c.end > text.length) continue;
			pieces.push({ sep, level, text: text.slice(from, c.start) });
			sep = text.slice(c.start, c.end);
			level = c.level;
			from = c.end;
		}
		pieces.push({ sep, level, text: text.slice(from) });
		const lines = [];
		let cur = lead + pieces[0].text;
		for (const p of pieces.slice(1)) {
			const next = `${cur}${p.sep}${p.text}`;
			if (width(next) <= printWidth) cur = next;
			else {
				lines.push(cur);
				cur = indent(p.level) + p.text;
			}
		}
		lines.push(cur);
		return lines;
	};

	const endLine = () => {
		const trimmed = line.replace(/[ \t\r]+$/, "");
		if (trimmed === "") {
			blanks++;
			if (!seen || blanks < 2) out.push("\n");
		} else {
			const long = info.ok && info.cands.length > 0 && width(trimmed) > printWidth;
			const lines = long ? wrap(trimmed, info.cands) : [trimmed];
			if (lines.length > 1) touched = true;
			for (const l of lines) out.push(`${l}\n`);
			blanks = 0;
			seen = true;
		}
		line = "";
		atStart = true;
		info = freshLine();
	};

	const warn = (message, token) => warnings.push({ message, line: token.line, character: token.character });

	// each non-empty line gets `prefix`, except lines inside template literals and comments;
	// a multi-line comment is lined up again: its lines lose the indent they share and sit under the text after "/*"
	// (under the "*" for a " * line" comment), however far an earlier run had pushed them
	const indentBlock = (text, prefix, skip, spans = []) => {
		const lines = text.split("\n").map((l, i) => (l && !skip?.has(i) ? prefix + l : l));
		const raw = text.split("\n");
		for (const sp of spans) {
			const rows = [];
			for (let i = sp.start + 1; i <= sp.end; i++) rows.push(i);
			const closing = raw[sp.end].trim() === "*/" ? sp.end : -1;
			const body = rows.filter((i) => i !== closing && raw[i].trim() !== "");
			const min = body.length ? Math.min(...body.map((i) => /^[ \t]*/.exec(raw[i])[0].length)) : 0;
			const star = body.length > 0 && body.every((i) => raw[i].slice(min).startsWith("*"));
			const lead = /^[ \t]*/.exec(raw[sp.start])[0];
			const base = prefix + lead + " ".repeat(Math.max(0, sp.col - lead.length));
			for (const i of rows) {
				if (raw[i].trim() === "") lines[i] = "";
				else if (i === closing) lines[i] = `${base}${star ? " " : ""}*/`;
				else lines[i] = base + " ".repeat(star ? 1 : 3) + raw[i].slice(min);
			}
		}
		return lines.join("\n");
	};

	const emitStyle = (el, lineLevel) => {
		const originals = [];
		let css = "";
		for (const c of el.children) {
			if (c.type === "logic") css += `__arcm${originals.push(c.tokens.map((t) => t.raw).join("")) - 1}__`;
			else if (c.type === "text" || c.type === "space" || c.type === "newline") css += c.token.raw;
			else return false;
		}
		if (css.includes("\\${") || css.includes("\\[end")) return false;
		if (!results.has(el)) {
			jobs.push({ kind: "css", node: el, css, count: originals.length, level: lineLevel });
			return false;
		}
		const done = results.get(el);
		if (done === null) return false;
		const spans = [];
		const skip = cssLiteralLines(done, spans);
		const body = indentBlock(done, indent(lineLevel + 1), skip, spans).replace(/__arcm(\d+)__/g, (m, i) => originals[Number(i)]);
		put(`\n${body}\n${indent(lineLevel)}`);
		return true;
	};

	const emitLogic = (c) => {
		const raw = c.tokens.map((t) => t.raw).join("");
		const source = c.tokens.find((t) => t.type === "logic").raw;
		if (!code.js || !source.includes("\n")) return put(raw);
		if (!results.has(c)) {
			jobs.push({ kind: "js", node: c, code: source, level });
			return put(raw);
		}
		const done = results.get(c);
		if (done === null) return put(raw);
		const spans = [];
		const skip = literalLines(done, spans);
		put(`${c.runtime ? "runtime " : ""}\${\n${indentBlock(done, indent(level + 1), skip, spans)}\n${indent(level)}}$`);
	};

	const emitComment = (token) => {
		if (!atStart) info.ok = false;
		content();
		if (token.type === "comment" && !atStart) {
			line = line.replace(/[ \t]+$/, "");
			if (line !== "") line += " ";
		}
		ensureIndent(false);
		put(token.raw);
	};

	// textLayout "block": a block tag whose text starts on the tag's line and does not fit moves it to its own lines
	const moveBody = (el) => {
		if (textLayout !== "block" || !blockTags.has(el.name.toLowerCase()) || PROTECTED.has(el.name.toLowerCase())) return false;
		let first = "";
		let closesHere = true;
		for (const c of el.children) {
			if (c.type === "newline") {
				closesHere = false;
				break;
			}
			if (c.type === "comment" || c.type === "commentBlock") return false;
			first += print(c);
		}
		if (!/\S/.test(first)) return false;
		return width(line) + width(first.trimEnd()) + (closesHere ? 5 : 0) > printWidth;
	};

	const emitElement = (el) => {
		ensureIndent(false);
		const lineLevel = level;
		put(formatHeader(el.header, width(line), indent(lineLevel), unit, printWidth, width));
		if (el.header.selfClosing) return content();

		stack.push({ lineLevel });
		info.depth++;
		if (info.leading) info.lead++;
		const raw = isRawHeader(el.header);
		const moved = !raw && moveBody(el);
		if (moved) {
			touched = true;
			endLine();
		}
		if (!raw && code.css && el.name.toLowerCase() === "style" && emitStyle(el, lineLevel)) {
			// body written by emitStyle
		} else if (PROTECTED.has(el.name.toLowerCase()) || raw) put(el.children.map(print).join(""));
		else emitChildren(el.children);

		if (moved && !atStart) endLine();
		// a break right before [end] starts a line that aligns with this element
		const last = info.cands.at(-1);
		if (!atStart && last && last.end === line.length) last.level = lineLevel;
		ensureIndent(true);
		stack.pop();
		info.depth = Math.max(0, info.depth - 1);
		info.lead = Math.min(info.lead, info.depth);
		content();
		const end = el.end;
		const plain = end.tokens.slice(2, -1).every((t) => t.type === "space" || t.type === "newline");
		const name = endTag === "named" ? el.name : endTag === "short" ? null : end.name;
		put(plain ? `[${name === null ? "end" : `end:${name}`}]` : end.tokens.map((t) => t.raw).join(""));
	};

	function emitChildren(children) {
		let ignore = null;
		for (const c of children) {
			if (c.type === "comment" || c.type === "commentBlock") {
				if (isIgnoreComment(c.token)) ignore = c.token;
				emitComment(c.token);
				continue;
			}
			if (c.type === "newline") {
				endLine();
				continue;
			}
			if (c.type === "space") {
				if (!atStart) {
					if (info.depth <= info.lead) info.cands.push({ start: line.length, end: line.length + c.token.raw.length, level: nextLevel() });
					put(c.token.raw);
				}
				continue;
			}
			if (ignore) {
				const marker = ignore;
				ignore = null;
				if (c.type === "element" || c.type === "logic") {
					ensureIndent(false);
					content();
					put(print(c));
					continue;
				}
				warn("arcmoon-format-ignore has nothing to skip", marker);
			}
			if (c.type === "element") {
				emitElement(c);
			} else if (c.type === "logic") {
				ensureIndent(false);
				content();
				emitLogic(c);
			} else {
				ensureIndent(false);
				if (info.depth <= info.lead) for (const m of c.token.raw.matchAll(/[ \t]+/g)) info.cands.push({ start: line.length + m.index, end: line.length + m.index + m[0].length, level: nextLevel() });
				content();
				put(c.token.raw);
			}
		}
		if (ignore) warn("arcmoon-format-ignore has nothing to skip", ignore);
	}

	emitChildren(root.children);

	if (line.replace(/[ \t\r]+$/, "") !== "") endLine();
	const text = out.join("").replace(/\n{2,}$/, "\n");
	return { text, warnings, touched };
}
