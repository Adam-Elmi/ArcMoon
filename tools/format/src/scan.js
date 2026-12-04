// ###################
// Scanner: ArcMoon's own lexer, with each token's exact source text added.
// Nothing is dropped: joining every token's `raw` gives the source back.
// ###################

import { lexer, LexerError } from "arcmoon/core";

export class FormatError extends Error {
	constructor(message, line, character) {
		super(`${line + 1}:${character + 1}  ${message}`);
		this.name = "FormatError";
		this.position = { line, character };
	}
}

// Token types: open close name end equal colon comma bang key string number boolean word
// text escape space newline comment commentBlock runtime logicOpen logic logicClose
const TYPES = {
	OPEN_BRACKET: "open",
	CLOSE_BRACKET: "close",
	IDENTIFIER: "name",
	IMPORT: "name",
	SLOT: "name",
	FOR_EACH: "name",
	END_KEYWORD: "end",
	EQUAL: "equal",
	COLON: "colon",
	COMMA: "comma",
	EXCLAMATION_MARK: "bang",
	KEY: "key",
	STRING: "string",
	NUMBER: "number",
	BOOLEAN: "boolean",
	WORD: "word",
	TEXT: "text",
	ESCAPE: "escape",
	COMMENT: "comment",
	COMMENT_BLOCK: "commentBlock",
	RUNTIME_KEYWORD: "runtime",
	LOGIC_OPEN: "logicOpen",
	LOGIC: "logic",
	LOGIC_CLOSE: "logicClose"
};

export function scan(src) {
	if (typeof src !== "string") throw new TypeError("scan: source must be a string");

	// offset of each line start, to turn a { line, character } into a string index
	const starts = [0];
	for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
	const at = ({ line, character }) => starts[line] + character;

	let lexed;
	try {
		lexed = lexer(src, "source");
	} catch (err) {
		if (!(err instanceof LexerError)) throw err;
		throw new FormatError(err.message.replace(/^source:\d+:\d+ {2}/, ""), err.position.line, err.position.character);
	}

	const tokens = [];
	for (const t of lexed) {
		if (t.type === "EOF") break;
		const offset = at(t.range.start);
		const raw = src.slice(offset, at(t.range.end));
		const type = t.type === "WHITESPACE" ? (raw === "\n" ? "newline" : "space") : TYPES[t.type];
		tokens.push({ type, raw, offset, line: t.range.start.line, character: t.range.start.character });
	}
	return tokens;
}
