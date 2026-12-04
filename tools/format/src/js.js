// ###################
// Small JS helpers shared by the scanner and the code formatter
// ###################

const REGEX_KEYWORDS = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

// A "/" starts a regex after an operator, "(", ",", a keyword or the start of the code; after a name, number, ")" or "]" it divides
export function regexStartsAt(src, j, codeStart) {
	let k = j - 1;
	while (k >= codeStart && /\s/.test(src[k])) k--;
	if (k < codeStart) return true;
	if (/[(,=:[!&|?{};+\-*%<>~^]/.test(src[k])) return true;
	if (!/[\w$]/.test(src[k])) return false;
	let w = k;
	while (w >= codeStart && /[\w$]/.test(src[w])) w--;
	return REGEX_KEYWORDS.has(src.slice(w + 1, k + 1));
}

// The end of a regex literal (after its flags), or -1 if the line ends first
export function skipRegex(src, j) {
	let k = j + 1;
	let inClass = false;
	while (k < src.length) {
		const ch = src[k];
		if (ch === "\n") return -1;
		if (ch === "\\") {
			k += 2;
			continue;
		}
		if (inClass) {
			if (ch === "]") inClass = false;
		} else if (ch === "[") {
			inClass = true;
		} else if (ch === "/") {
			k++;
			while (k < src.length && /[a-z]/i.test(src[k])) k++;
			return k;
		}
		k++;
	}
	return -1;
}

// ###################
// Lines (0-based) that start inside a template literal or a string continued with "\":
// adding indentation there would change the value
// ###################
export function literalLines(code, spans = null) {
	const lines = new Set();
	const templates = [];
	let line = 0;
	let depth = 0;
	let str = null;
	let j = 0;

	while (j < code.length) {
		const c = code[j];
		const n = code[j + 1];

		if (c === "\n") {
			line++;
			if (str) lines.add(line);
			j++;
			continue;
		}
		if (str) {
			if (c === "\\") {
				if (n === "\n") {
					line++;
					lines.add(line);
				}
				j += 2;
				continue;
			}
			if (str === "`" && c === "$" && n === "{") {
				str = null;
				templates.push(depth);
				depth++;
				j += 2;
				continue;
			}
			if (c === str) str = null;
			j++;
			continue;
		}
		if (c === "/" && n === "/") {
			while (j < code.length && code[j] !== "\n") j++;
			continue;
		}
		if (c === "/" && n === "*") {
			const end = code.indexOf("*/", j + 2);
			const stop = end === -1 ? code.length : end + 2;
			// Prettier re-indents a comment whose lines all start with "*"; any other stays as written
			const own = code.slice(j, stop).split("\n");
			const indentable = own.slice(1).every((l) => l.trimStart()[0] === "*");
			const first = line;
			for (let k = j; k < stop; k++) {
				if (code[k] !== "\n") continue;
				line++;
				if (!indentable) lines.add(line);
			}
			if (spans && !indentable && line > first) spans.push({ start: first, end: line, col: j - (code.lastIndexOf("\n", j - 1) + 1) });
			j = stop;
			continue;
		}
		if (c === "/" && regexStartsAt(code, j, 0)) {
			const end = skipRegex(code, j);
			if (end !== -1) {
				j = end;
				continue;
			}
		}
		if (c === "\"" || c === "'" || c === "`") str = c;
		else if (c === "{") depth++;
		else if (c === "}") {
			depth--;
			if (templates.length && depth === templates.at(-1)) {
				templates.pop();
				str = "`";
			}
		}
		j++;
	}
	return lines;
}

// ###################
// CSS: lines that start inside a /* comment */ or a string; Prettier keeps them as written,
// so adding indentation there would grow on every run
// ###################
export function cssLiteralLines(css, spans = null) {
	const lines = new Set();
	let line = 0;
	let str = null;
	let comment = false;
	let open = null;
	for (let j = 0; j < css.length; j++) {
		const c = css[j];
		if (c === "\n") {
			line++;
			if (comment || str) lines.add(line);
		} else if (comment) {
			if (c === "*" && css[j + 1] === "/") {
				comment = false;
				if (spans && line > open.start) spans.push({ ...open, end: line });
				j++;
			}
		} else if (str) {
			if (c === "\\") {
				if (css[j + 1] === "\n") {
					line++;
					lines.add(line);
				}
				j++;
			} else if (c === str) str = null;
		} else if (c === "/" && css[j + 1] === "*") {
			comment = true;
			open = { start: line, col: j - (css.lastIndexOf("\n", j - 1) + 1) };
			j++;
		} else if (c === "\"" || c === "'") {
			str = c;
		}
	}
	return lines;
}
