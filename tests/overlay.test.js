// ###################
// The dev error overlay for errors thrown in the browser (run in jsdom)
// ###################

import { describe, it, expect, beforeEach } from "vitest";
import { JSDOM } from "jsdom";
import { overlayScript, runtimeOverlay } from "../cli/helpers/overlay.js";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

let dom;
let win;
const boot = (html = "<!doctype html><body><p>page</p></body>") => {
	dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true });
	win = dom.window;
	win.eval(`(${runtimeOverlay})()`);
};
const overlay = () => win.document.querySelector("[data-arcmoon-overlay]");
const fail = (error, extra = {}) => win.dispatchEvent(new win.ErrorEvent("error", { error, message: error.message, filename: "http://x/page.js", lineno: 3, colno: 9, ...extra }));
const reject = (reason) => {
	const e = new win.Event("unhandledrejection");
	e.reason = reason;
	win.dispatchEvent(e);
};

beforeEach(() => boot());

describe("runtime error overlay", () => {
	it("is not there until something fails", () => {
		expect(overlay()).toBeNull();
	});

	it("an error shows its message, place and stack", () => {
		fail(new win.Error("boom"));
		expect(overlay().textContent).toContain("ARCMOON · RUNTIME ERROR");
		expect(overlay().textContent).toContain("boom");
		expect(overlay().textContent).toContain("http://x/page.js:3:9");
		expect(overlay().getAttribute("role")).toBe("alert");
	});

	it("an unhandled promise rejection shows, for an Error and for a plain value", () => {
		reject(new win.Error("nope"));
		reject("just text");
		const text = overlay().textContent;
		expect(text).toContain("Unhandled promise rejection: nope");
		expect(text).toContain("Unhandled promise rejection: just text");
		expect(win.document.querySelectorAll("[data-arcmoon-overlay]")).toHaveLength(1); // one overlay, many entries
	});

	it("is escaped: markup in a message stays text", () => {
		fail(new win.Error(`<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>`));
		expect(overlay().querySelector("img")).toBeNull();
		expect(overlay().querySelectorAll("script")).toHaveLength(0);
		expect(overlay().textContent).toContain("<img src=x");
		expect(win.hacked).toBeUndefined();
	});

	it("Dismiss removes it, and a later error shows a fresh one", () => {
		fail(new win.Error("first"));
		overlay().querySelector("button").click();
		expect(overlay()).toBeNull();
		fail(new win.Error("second"));
		expect(overlay().textContent).toContain("second");
		expect(overlay().textContent).not.toContain("first");
	});

	it("starting it twice listens once", () => {
		win.eval(`(${runtimeOverlay})()`);
		fail(new win.Error("once"));
		expect(overlay().children).toHaveLength(2); // the bar and one entry, not two
	});

	it("the served script text runs as written (what the dev server sends)", () => {
		const fresh = new JSDOM("<!doctype html><body></body>", { runScripts: "dangerously" });
		fresh.window.document.body.insertAdjacentHTML("beforeend", overlayScript);
		const s = fresh.window.document.createElement("script");
		s.textContent = overlayScript.replace(/^<script>|<\/script>$/g, "");
		fresh.window.document.body.append(s);
		fresh.window.dispatchEvent(new fresh.window.ErrorEvent("error", { error: new fresh.window.Error("served"), message: "served" }));
		expect(fresh.window.document.querySelector("[data-arcmoon-overlay]").textContent).toContain("served");
	});
});

describe("only the dev server adds it", () => {
	it("no build code path includes the overlay", () => {
		const dirs = ["node", "core", "runtime", "browser", "cli/commands", "cli/helpers"];
		const users = [];
		for (const d of dirs) {
			for (const f of readdirSync(join(import.meta.dirname, "..", d))) {
				if (!f.endsWith(".js") && !f.endsWith(".mjs")) continue;
				if (/overlay/i.test(readFileSync(join(import.meta.dirname, "..", d, f), "utf8"))) users.push(`${d}/${f}`);
			}
		}
		expect(users.sort()).toEqual(["cli/helpers/devserver.js", "cli/helpers/overlay.js"].sort());
	});
});
