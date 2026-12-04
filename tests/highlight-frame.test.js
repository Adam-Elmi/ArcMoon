// ###################
// Colored code frames for the dev error page
// ###################

import { describe, it, expect } from "vitest";
import { cleanHighlight, splitLines, highlightedFrame, loadHighlighter } from "../cli/helpers/highlight.js";

const sp = (color, text) => `<span style="color:${color}">${text}</span>`;

describe("cleanHighlight: highlighter output is not trusted as it is", () => {
	it("keeps flat spans with a style, and the escaped characters", () => {
		const ok = `${sp("#fff", "&lt;b&gt; &amp; &quot;x&quot; &#39;y&#39;")}\nplain`;
		expect(cleanHighlight(ok)).toBe(ok);
	});

	it("shows anything else as text", () => {
		const out = cleanHighlight(`<img src=x onerror="alert(1)"><script>alert(1)</script><a href="x">y</a><span class="x" onclick="1">z</span>`);
		expect(out).not.toMatch(/<(img|script|a)\b/i);
		expect(out).not.toMatch(/<span class/);
		expect(out).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
		expect(out).toContain("&lt;script&gt;");
	});

	it("an unknown or broken entity is shown as text", () => {
		expect(cleanHighlight("&nbsp; &foo &#x3c;script&#x3e;")).toBe("&amp;nbsp; &amp;foo &amp;#x3c;script&amp;#x3e;");
	});

	it("a span with a quote or tag inside its style is not a span", () => {
		const out = cleanHighlight(`<span style="x"><img src=x onerror=1>">y</span>`);
		expect(out).not.toMatch(/<img/);
	});

	it("balances spans: a stray close is dropped and an open one is closed", () => {
		expect(cleanHighlight(`</span>a`)).toBe("a");
		expect(cleanHighlight(`${"<span style=\"c:1\">"}a`)).toBe(`<span style="c:1">a</span>`);
	});
});

describe("splitLines", () => {
	it("splits at line breaks", () => {
		expect(splitLines("a\nb\nc")).toEqual(["a", "b", "c"]);
		expect(splitLines("")).toEqual([""]);
		expect(splitLines("a\n")).toEqual(["a", ""]);
	});

	it("closes a span that crosses a line and opens it again on the next, so every line is balanced", () => {
		const lines = splitLines(`${sp("red", "x\ny\nz")}!`);
		expect(lines).toEqual([sp("red", "x"), sp("red", "y"), `${sp("red", "z")}!`]);
	});

	it("drops a carriage return left over from CRLF", () => {
		expect(splitLines("a\r\nb")).toEqual(["a", "b"]);
	});
});

describe("highlightedFrame", () => {
	const upper = (text) => text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]).replace(/\[(\w+)\]/g, (_m, w) => `[${sp("blue", w)}]`);
	const text = "[div]\n[p]<b>x\n[end]\n[span]";

	it("shows the line above and below with the error line marked and a ^ under the column", () => {
		const frame = highlightedFrame(upper, text, { line: 1, character: 4 });
		expect(frame.split("\n")).toEqual([
			`  1 | [${sp("blue", "div")}]`,
			`&gt; 2 | [${sp("blue", "p")}]&lt;b&gt;x`,
			`    |     ^`,
			`  3 | [${sp("blue", "end")}]`
		]);
	});

	it("at the top and the bottom of the file", () => {
		expect(highlightedFrame(upper, text, { line: 0, character: 0 }).split("\n")[0]).toMatch(/^&gt; 1 \|/);
		const last = highlightedFrame(upper, text, { line: 3, character: 6 }).split("\n");
		expect(last.at(-1)).toBe("    |       ^");
		expect(last).toHaveLength(3); // the line above, the error line, and the ^
	});

	it("widens the number column for long files", () => {
		const long = Array.from({ length: 12 }, (_, i) => `line${i}`).join("\n");
		const frame = highlightedFrame((t) => t, long, { line: 9, character: 0 }).split("\n");
		expect(frame[0]).toBe("   9 | line8");
		expect(frame[1]).toBe("&gt; 10 | line9");
	});

	it("is null for a position that isn't in the file or isn't given", () => {
		expect(highlightedFrame(upper, text, { line: 99, character: 0 })).toBeNull();
		expect(highlightedFrame(upper, text, null)).toBeNull();
		expect(highlightedFrame(upper, text, { line: -1, character: 0 })).toBeNull();
	});

	it("an evil highlighter can't put markup in the frame", () => {
		const frame = highlightedFrame(() => `<img src=x onerror=1>\n<script>1</script>`, "a\nb", { line: 0, character: 0 });
		expect(frame).not.toMatch(/<(img|script)/);
	});
});

describe("loadHighlighter", () => {
	it("is null when the project doesn't have arcmoon-highlight", async () => {
		expect(await loadHighlighter("/nonexistent/project")).toBeNull();
	});
});
