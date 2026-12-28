// ###################
// Live [for-each]: rows written at build time, adopted in the browser, kept by key,
// updated with the list; errors for what isn't supported inside it
// ###################

import { describe, it, expect, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import ArcMoon from "../node/compiler.js";

const FIXTURES = fileURLToPath(new URL("./fixtures", import.meta.url));

const compile = (src, options = {}) => new ArcMoon({ src, cwd: FIXTURES, ...options }).compile();

// jsdom doesn't run module scripts; the bundle has no import/export left
const open = (html, before = (h) => h) => {
	const dom = new JSDOM(before(html).replace(`<script type="module">`, "<script>"), { runScripts: "dangerously" });
	return { doc: dom.window.document, window: dom.window };
};

const SIGNAL = `import { signal } from "arcmoon/reactive";`;

const TODOS =
	`runtime \${\n` +
	`  ${SIGNAL}\n` +
	`  const todos = signal([{ id: 1, title: "Akhri", done: false }, { id: 2, title: "Qor", done: true }, { id: 3, title: "Xisaab", done: false }]);\n` +
	`  window.todos = todos;\n` +
	`  window.remove = (id) => todos(todos().filter((t) => t.id !== id));\n` +
	`}\$\n` +
	`[ul][for-each = runtime \${ todos() }\$, as: "todo", key: "id"]` +
	`[li = class: runtime \${ todo.done ? "done" : "" }\$, data-id: runtime \${ todo.id }\$]` +
	`runtime \${ i + 1 }\$. runtime \${ todo.title }\$` +
	`[input !]` +
	`[button = onclick: runtime \${ () => remove(todo.id) }\$]x[end]` +
	`[end][end][end]`;

const rows = (doc) => [...doc.querySelectorAll("li")].map((li) => `${li.firstChild ? li.textContent : ""}|${li.className}`);

describe("live [for-each]: rows at build time", () => {
	it("writes the first rows into the HTML when the list is a literal", async () => {
		const html = await compile(TODOS);
		const body = html.split("<script")[0];
		expect(body).toContain(`<!--arcm-row:1--><li data-arcm-in="e1" class="" data-id="1"><!--arcm:t2-->1<!--/arcm-->. <!--arcm:t3-->Akhri<!--/arcm-->`);
		expect(body).toContain(`class="done"`);
		expect(body.match(/<li /g)).toHaveLength(3 + 1);
		expect(body).toMatch(/<template data-arcm-ref="e0"><li data-arcm-in="e1"><!--arcm:t2--><!--\/arcm-->/);
	});

	it("writes rows for an exported list, using exported values too", async () => {
		const html = await compile(
			`\${ export const books = [{ id: "a", title: "Hal Abuur", pages: 212 }]; export const unit = "bog"; }\$\n` +
				`runtime \${ ${SIGNAL} const list = signal(books); }\$\n` +
				`[for-each = runtime \${ list() }\$, as: "book", key: "id"][p]runtime \${ book.title }\$, runtime \${ book.pages + " " + unit }\$[end][end]`
		);
		expect(html.split("<script")[0]).toContain(`<p><!--arcm:t1-->Hal Abuur<!--/arcm-->, <!--arcm:t2-->212 bog<!--/arcm--></p>`);
	});

	it("leaves out values that need other runtime code; the script fills them", async () => {
		const src =
			`runtime \${ ${SIGNAL} const names = signal(["a", "b"]); const shout = (s) => s.toUpperCase(); const mark = signal("!"); }\$\n` +
			`[div][for-each = runtime \${ names() }\$, as: "name"][p]runtime \${ shout(name) }\$runtime \${ name + mark() }\$runtime \${ Math.max(i, 1) }\$[end][end][end]`;
		const html = await compile(src);
		expect(html.split("<script")[0]).toContain(`<p><!--arcm:t1--><!--/arcm--><!--arcm:t2--><!--/arcm--><!--arcm:t3-->1<!--/arcm--></p>`);
		const { doc } = open(html);
		expect([...doc.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["Aa!1", "Bb!1"]);
	});

	it("writes no rows when the list isn't known at build time", async () => {
		const html = await compile(`runtime \${ ${SIGNAL} const n = signal(2); const list = () => Array.from({ length: n() }, (_, k) => k); }\$\n[for-each = runtime \${ list() }\$, as: "x"][p]runtime \${ x }\$[end][end]`);
		expect(html.split("<script")[0]).not.toContain("arcm-row");
		const { doc } = open(html);
		expect([...doc.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["0", "1"]);
	});

	it("a loop first on the page (its first comments move out of <body>) still shows each row once", async () => {
		const html = await compile(`runtime \${ ${SIGNAL} const names = signal(["a", "b"]); window.names = names; }\$\n[for-each = runtime \${ names() }\$, as: "name"][p]runtime \${ name }\$[end][end]`);
		const { doc, window } = open(html);
		expect([...doc.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["a", "b"]);
		window.names(["c"]);
		expect([...doc.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["c"]);
	});

	it("adopts the build-time rows instead of drawing them again", async () => {
		const { doc } = open(await compile(TODOS), (h) => h.replaceAll(`data-id="1">`, `data-id="1" data-kept="yes">`));
		expect(rows(doc)).toEqual(["1. Akhrix|", "2. Qorx|done", "3. Xisaabx|"]);
		expect(doc.querySelector("li").dataset.kept).toBe("yes");
	});
});

describe("live [for-each] in the browser", () => {
	it("adds, removes and moves rows by key, keeping their elements", async () => {
		const { doc, window } = open(await compile(TODOS));
		const [a, b, c] = doc.querySelectorAll("li");
		window.todos([...window.todos(), { id: 4, title: "Ciyaar", done: false }]);
		expect(rows(doc)).toEqual(["1. Akhrix|", "2. Qorx|done", "3. Xisaabx|", "4. Ciyaarx|"]);
		window.remove(2);
		expect(rows(doc)).toEqual(["1. Akhrix|", "2. Xisaabx|", "3. Ciyaarx|"]);
		const [a2, c2] = doc.querySelectorAll("li");
		expect([a2 === a, c2 === c]).toEqual([true, true]);
		window.todos([...window.todos()].reverse());
		expect(rows(doc)).toEqual(["1. Ciyaarx|", "2. Xisaabx|", "3. Akhrix|"]);
		expect(doc.querySelectorAll("li")[2]).toBe(a);
		expect(b.isConnected).toBe(false);
	});

	it("keeps focus in a row when other rows are added or removed", async () => {
		const { doc, window } = open(await compile(TODOS));
		const input = doc.querySelectorAll("input")[2];
		input.focus();
		input.value = "typing";
		window.remove(1);
		window.todos([{ id: 0, title: "Hore", done: false }, ...window.todos()]);
		expect(doc.activeElement).toBe(input);
		expect(input.value).toBe("typing");
	});

	it("events use the row's current item", async () => {
		const { doc } = open(await compile(TODOS));
		doc.querySelectorAll("button")[1].click();
		expect(rows(doc)).toEqual(["1. Akhrix|", "2. Xisaabx|"]);
		doc.querySelectorAll("button")[1].click();
		expect(rows(doc)).toEqual(["1. Akhrix|"]);
	});

	it("updates row values when an item changes, also in place", async () => {
		const { doc, window } = open(await compile(TODOS));
		window.todos(window.todos().map((t) => (t.id === 1 ? { ...t, done: true } : t)));
		expect(rows(doc)[0]).toBe("1. Akhrix|done");
		const list = window.todos();
		list[2].title = "Taariikh";
		window.todos([...list]);
		expect(rows(doc)[2]).toBe("3. Taariikhx|");
	});

	it("without a key, rows follow positions", async () => {
		const html = await compile(`runtime \${ ${SIGNAL} const names = signal(["a", "b", "c"]); window.names = names; }\$\n[div][for-each = runtime \${ names() }\$, as: "name"][p]runtime \${ name }\$[end][end][end]`);
		const { doc, window } = open(html);
		const first = doc.querySelector("p");
		window.names(["c", "b"]);
		expect([...doc.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["c", "b"]);
		expect(doc.querySelector("p")).toBe(first);
		window.names([]);
		expect(doc.querySelectorAll("p")).toHaveLength(0);
		window.names(["x"]);
		expect(doc.querySelector("p").textContent).toBe("x");
	});

	it("stops a removed row's effects", async () => {
		const html = await compile(
			`runtime \${ ${SIGNAL} const items = signal([1, 2]); const mark = signal("-"); window.items = items; window.mark = mark; window.runs = [];\n` +
				`  const seen = (x) => (window.runs.push(x), x); }\$\n` +
				`[div][for-each = runtime \${ items() }\$, as: "x"][p]runtime \${ seen(x) + mark() }\$[end][end][end]`
		);
		const { window } = open(html);
		window.items([1]);
		window.runs.length = 0;
		window.mark("+");
		expect(window.runs).toEqual([1]);
	});

	it("reports a duplicate key and still shows every item", async () => {
		const html = await compile(`runtime \${ ${SIGNAL} const list = signal([{ id: 1 }, { id: 1 }]); }\$\n[div][for-each = runtime \${ list() }\$, as: "x", key: "id"][p]runtime \${ x.id }\$[end][end][end]`);
		const errors = [];
		const dom = new JSDOM(html.replace(`<script type="module">`, "<script>"), { runScripts: "dangerously", beforeParse: (w) => (w.console.error = (...a) => errors.push(a.join(" "))) });
		expect(dom.window.document.querySelectorAll("p")).toHaveLength(2);
		expect(errors.join()).toMatch(/has the key 1 twice/);
	});

	it("shared refs in rows: ArcMoon.refs() returns the current rows", async () => {
		const html = await compile(
			`runtime \${ ${SIGNAL} const names = signal(["a", "b"]); window.names = names;\n` +
				`  window.count = () => ArcMoon.refs(ArcMoon.defineRef("row")).length; }\$\n` +
				`[div][for-each = runtime \${ names() }\$, as: "name"][p = arcm-shared-ref: "row"]runtime \${ name }\$[end][end][end]`
		);
		const { window } = open(html);
		expect(window.count()).toBe(2);
		window.names(["a", "b", "c"]);
		expect(window.count()).toBe(3);
	});

	it("works inside components: each use has its own list, and scoped styles reach the rows", async () => {
		const html = await compile(`[import = Todos: "./components/Todos.arcm" !]\n[Todos = items: ${"${"} [{ id: 1, title: "one" }] }$ !][Todos !]`);
		const body = html.split("<script")[0];
		expect(body).toMatch(/<!--arcm-row:1-->\s*<li data-a-\w+><!--arcm:t\d+-->one<!--\/arcm--><\/li>/);
		const { doc } = open(html);
		const [first, second] = doc.querySelectorAll("ul");
		second.querySelector("button").click();
		expect(first.querySelectorAll("li")).toHaveLength(1);
		expect([...second.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["new"]);
		expect([...second.querySelector("li").attributes].some((a) => a.name.startsWith("data-a-"))).toBe(true);
	});

	it("builds with --dev (source maps)", async () => {
		const html = await compile(TODOS, { dev: true });
		const { doc } = open(html);
		expect(rows(doc)).toHaveLength(3);
	});
});

describe("live [for-each]: errors", () => {
	it("its names in ${ }$", async () => {
		await expect(compile(`runtime \${ ${SIGNAL} const l = signal([]); }\$\n[for-each = runtime \${ l() }\$, as: "todo"][p]\${ todo.title }\$[end][end]`)).rejects.toThrow(
			/"todo" only exists in the browser, inside a live \[for-each\]: use runtime \$\{ todo \}\$/
		);
		await expect(compile(`runtime \${ ${SIGNAL} const l = signal([]); }\$\n[for-each = runtime \${ l() }\$, as: "todo"][p]\${ i }\$[end][end]`)).rejects.toThrow(/"i" only exists in the browser/);
	});

	it("a component with content, nested live loops, [slot], arcm-ref, [script]", async () => {
		const head = `runtime \${ ${SIGNAL} const l = signal([]); }\$\n`;
		await expect(compile(`[import = Tag: "./components/Tag.arcm" !]\n${head}[for-each = runtime \${ l() }\$, as: "x"][Tag]hi[end][end]`)).rejects.toThrow(/\[Tag\] has content inside a live \[for-each\]: a component with content isn't supported there yet/);
		await expect(compile(`${head}[for-each = runtime \${ l() }\$, as: "x"][for-each = runtime \${ l() }\$, as: "y"][p]a[end][end][end]`)).rejects.toThrow(/a live \[for-each\] inside another live \[for-each\]/);
		await expect(compile(`${head}[for-each = runtime \${ l() }\$, as: "x"][slot!][end]`)).rejects.toThrow(/\[slot\] inside a live \[for-each\]/);
		await expect(compile(`${head}[for-each = runtime \${ l() }\$, as: "x"][p = arcm-ref: "row"]a[end][end]`)).rejects.toThrow(/arcm-ref on \[p\] inside a live \[for-each\] would be on every row/);
		await expect(compile(`${head}[for-each = runtime \${ l() }\$, as: "x"][script = src: "./scripts/a.js" !][end]`)).rejects.toThrow(/\[script\] inside a live \[for-each\]/);
	});

	it("a row value that isn't one expression", async () => {
		await expect(compile(`runtime \${ ${SIGNAL} const l = signal([]); }\$\n[for-each = runtime \${ l() }\$, as: "x"][p]runtime \${ let a = 1; }\$[end][end]`)).rejects.toThrow(/must be one expression/);
	});

	it("a build-time [for-each] inside a live one still works", async () => {
		const html = await compile(`runtime \${ ${SIGNAL} const l = signal(["a"]); }\$\n[for-each = runtime \${ l() }\$, as: "x"][p][for-each = \${ [1, 2] }\$, as: "n"]\${ n }\$[end][end][end]`);
		expect(html.split("<script")[0]).toContain("<p>12</p>");
	});
});

// ###################
// Components in a live row: a live value is given as a prop and stays live inside the component
// ###################
const BOOKS =
	`[import = Book: "./components/Book.arcm" !]\n` +
	`runtime \${\n` +
	`  ${SIGNAL}\n` +
	`  const books = signal([{ id: 1, title: "Dune", by: "Herbert" }, { id: 2, title: "Emma", by: "Austen" }]);\n` +
	`  window.books = books;\n` +
	`}\$\n` +
	`[for-each = runtime \${ books() }\$, as: "b", key: "id"]` +
	`[Book = title: runtime \${ b.title }\$, by: runtime \${ b.by }\$, n: runtime \${ i + 1 }\$ !]` +
	`[end]`;

const cards = (doc) => [...doc.querySelectorAll("article")].map((a) => `${a.querySelector("h3").textContent}|${a.dataset.by}|${a.querySelector("p").textContent}`);

describe("live [for-each]: components", () => {
	it("writes the first rows into the HTML: text and attributes of the component", async () => {
		const body = (await compile(BOOKS)).split("<script")[0];
		expect(body).toMatch(/<!--arcm-row:1-->\s*<article data-arcm-in="e\d+" data-by="Herbert">/);
		expect(body).toMatch(/<h3><!--arcm:t\d+-->1<!--\/arcm-->\. <!--arcm:t\d+-->Dune<!--\/arcm--><\/h3>/);
		expect(body).toMatch(/<template[^>]*>\s*<article data-arcm-in="e\d+">/);
	});

	it("follows the list in the browser: add, change, remove", async () => {
		const { doc, window } = open(await compile(BOOKS));
		expect(cards(doc)).toEqual(["1. Dune|Herbert|by Herbert", "2. Emma|Austen|by Austen"]);
		window.books([...window.books(), { id: 3, title: "Ulysses", by: "Joyce" }]);
		expect(cards(doc)).toEqual(["1. Dune|Herbert|by Herbert", "2. Emma|Austen|by Austen", "3. Ulysses|Joyce|by Joyce"]);
		window.books(window.books().map((b) => (b.id === 2 ? { ...b, title: "Persuasion" } : b)));
		expect(cards(doc)[1]).toBe("2. Persuasion|Austen|by Austen");
		window.books(window.books().filter((b) => b.id !== 1));
		expect(cards(doc)).toEqual(["1. Persuasion|Austen|by Austen", "2. Ulysses|Joyce|by Joyce"]);
	});

	it("keeps the rows' elements when the list changes", async () => {
		const { doc, window } = open(await compile(BOOKS));
		const [a, b] = doc.querySelectorAll("article");
		window.books([...window.books()].reverse());
		const [x, y] = doc.querySelectorAll("article");
		expect([x === b, y === a]).toEqual([true, true]);
	});

	it("a build-time prop and a live prop together", async () => {
		const html = await compile(
			`[import = Boxed: "./components/Boxed.arcm" !]\nruntime \${ ${SIGNAL} const l = signal(["a", "b"]); window.l = l; }\$\n` +
				`[for-each = runtime \${ l() }\$, as: "x"][Boxed = label: runtime \${ x.toUpperCase() }\$, class: "extra" !][end]`
		);
		const { doc, window } = open(html);
		expect([...doc.querySelectorAll(".box")].map((d) => d.textContent)).toEqual(["A", "B"]);
		expect([...doc.querySelectorAll(".box")].every((d) => d.classList.contains("extra"))).toBe(true);
		window.l(["c"]);
		expect([...doc.querySelectorAll(".box")].map((d) => d.textContent)).toEqual(["C"]);
	});

	it("the component's scoped styles reach the rows", async () => {
		const html = await compile(
			`[import = Boxed: "./components/Boxed.arcm" !]\nruntime \${ ${SIGNAL} const l = signal(["a"]); window.l = l; }\$\n[for-each = runtime \${ l() }\$, as: "x"][Boxed = label: runtime \${ x }\$ !][end]`
		);
		expect(html).toMatch(/\.box\[data-a-\w+\]/);
		const { doc, window } = open(html);
		window.l(["a", "b"]);
		const boxes = [...doc.querySelectorAll(".box")];
		expect(boxes).toHaveLength(2);
		expect(boxes.every((d) => [...d.attributes].some((a) => a.name.startsWith("data-a-")))).toBe(true);
	});

	it("a component that gives the value to another component", async () => {
		const html = await compile(
			`[import = BookRow: "./components/BookRow.arcm" !]\nruntime \${ ${SIGNAL} const l = signal([{ t: "Dune", b: "Herbert" }]); window.l = l; }\$\n` +
				`[for-each = runtime \${ l() }\$, as: "x"][BookRow = title: runtime \${ x.t }\$, by: runtime \${ x.b }\$, n: runtime \${ i + 1 }\$ !][end]`
		);
		const { doc, window } = open(html);
		expect(cards(doc)).toEqual(["1. Dune|Herbert|by Herbert"]);
		window.l([{ t: "Emma", b: "Austen" }, { t: "Dune", b: "Herbert" }]);
		expect(cards(doc)).toEqual(["1. Emma|Austen|by Austen", "2. Dune|Herbert|by Herbert"]);
	});

	it("events in the row still use the row's item", async () => {
		const html = await compile(
			`[import = Book: "./components/Book.arcm" !]\nruntime \${ ${SIGNAL} const l = signal([{ id: 1, t: "a" }, { id: 2, t: "b" }]); window.l = l; window.drop = (id) => l(l().filter((x) => x.id !== id)); }\$\n` +
				`[for-each = runtime \${ l() }\$, as: "x", key: "id"][Book = title: runtime \${ x.t }\$, by: "me", n: runtime \${ i + 1 }\$ !][button = onclick: runtime \${ () => drop(x.id) }\$]x[end][end]`
		);
		const { doc } = open(html);
		doc.querySelectorAll("button")[0].click();
		expect([...doc.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["1. b"]);
	});

	it("a live value in a component outside a loop works too", async () => {
		const { doc, window } = open(await compile(`[import = Book: "./components/Book.arcm" !]\nruntime \${ ${SIGNAL} const t = signal("Dune"); window.t = t; }\$\n[Book = title: runtime \${ t() }\$, by: "H", n: 1 !]`));
		expect(doc.querySelector("h3").textContent).toBe("1. Dune");
		window.t("Emma");
		expect(doc.querySelector("h3").textContent).toBe("1. Emma");
	});
});

describe("live [for-each]: what a component in a row can't do", () => {
	const head = `runtime \${ ${SIGNAL} const l = signal([{ t: "a" }]); }\$\n`;
	const row = (name, props = `title: runtime \${ x.t }\$`) => `[import = C: "./components/${name}.arcm" !]\n${head}[for-each = runtime \${ l() }\$, as: "x"][C${props ? ` = ${props}` : ""} !][end]`;

	it("computing with a live value says what to do", async () => {
		await expect(compile(row("Shout"))).rejects.toThrow(/"title" is a live value \(runtime \$\{ … \}\$\) given to this component: it can only be written into text or an attribute, not read or computed with/);
		await expect(compile(row("Joined"))).rejects.toThrow(/"title" is a live value/);
	});

	it("points at the line in the component", async () => {
		await expect(compile(row("Shout"))).rejects.toThrow(/Shout\.arcm:2/);
	});

	it("a component with its own runtime code", async () => {
		await expect(compile(row("OwnCode"))).rejects.toThrow(/\[OwnCode\] has its own runtime code, so it can't be used inside a live \[for-each\]/);
	});

	it("a component with a live [for-each] of its own", async () => {
		await expect(compile(row("OwnLoop", ""))).rejects.toThrow(/\[OwnLoop\] has a live \[for-each\], so it can't be used inside another live \[for-each\] yet/);
	});

	it("a component inside a component in a row is checked too", async () => {
		await expect(
			compile(`[import = W: "./components/Wraps.arcm" !]\n${head}[for-each = runtime \${ l() }\$, as: "x"][W = title: runtime \${ x.t }\$ !][end]`)
		).rejects.toThrow(/\[OwnCode\] has its own runtime code/);
	});

	it("the same components work outside a live loop", async () => {
		const html = await compile(`[import = C: "./components/OwnCode.arcm" !]\n[C = title: "x" !]`);
		expect(html).toContain("<p>x</p>");
	});
});
