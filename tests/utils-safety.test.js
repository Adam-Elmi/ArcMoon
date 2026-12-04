// ###################
// arcmoon/utils safety review: each test failed before its fix
// ###################

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { JSDOM } from "jsdom";
import { delay, limit, lockFocus, lockScroll, scrollTo, fitCanvas, canvasPointer } from "../runtime/utils.js";

let win;
const setup = (body = "") => {
	const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { url: "http://localhost" });
	win = dom.window;
	for (const k of ["window", "document", "Node", "navigator"]) {
		Object.defineProperty(globalThis, k, { value: k === "window" ? win : win[k], configurable: true, writable: true });
	}
};
const teardown = () => {
	for (const k of ["window", "document", "Node", "navigator"]) delete globalThis[k];
};
beforeEach(() => setup(`<button id="a">A</button><div id="box"><button id="in">In</button></div>`));
afterEach(() => {
	lockScroll(false);
	teardown();
	vi.useRealTimers();
});

describe("delay and limit: a wait too long for setTimeout", () => {
	it("is refused, not run at once (setTimeout turns more than 2147483647 ms into 1 ms)", () => {
		expect(() => delay(3e9)).toThrow(/0 or more.*2147483647/);
		expect(() => delay(() => {}, 3e9)).toThrow(/2147483647/);
		expect(() => limit(() => {}, 3e9)).toThrow(/2147483647/);
		expect(() => delay(2147483647)).not.toThrow();
		expect(() => limit(() => {}, 2147483647).cancel()).not.toThrow();
	});
	it("limit accepts options: null", () => {
		expect(() => limit(() => {}, 10, null)).not.toThrow();
	});
});

describe("lockScroll: an old unlock can't release a newer lock", () => {
	it("after lockScroll(false), the unlock from before does nothing to the next lock", () => {
		const oldUnlock = lockScroll();
		lockScroll(false);
		expect(document.body.style.overflow).toBe("");
		const newUnlock = lockScroll();
		oldUnlock(); // a modal closing late
		expect(document.body.style.overflow).toBe("hidden");
		newUnlock();
		expect(document.body.style.overflow).toBe("");
	});
	it("with no <body> yet, it does nothing instead of throwing", () => {
		document.body.remove();
		expect(() => lockScroll()()).not.toThrow();
	});
});

describe("lockFocus: a trap whose container left the page", () => {
	const tab = (shiftKey = false) => {
		const e = new win.KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
		document.dispatchEvent(e);
		return e;
	};
	it("no longer holds the keyboard (Tab is not blocked)", () => {
		const dispose = lockFocus("#box");
		expect(tab().defaultPrevented).toBe(true); // one button: the trap wraps focus back to it
		document.getElementById("box").remove(); // the dialog was removed and dispose never ran
		expect(tab().defaultPrevented).toBe(false);
		document.getElementById("a").focus();
		expect(document.activeElement.id).toBe("a");
		dispose();
	});
	it("the trap under it takes over again", () => {
		document.body.insertAdjacentHTML("beforeend", `<div id="box2"><button id="in2">B</button><button id="in3">C</button></div>`);
		const low = lockFocus("#box2");
		const high = lockFocus("#box");
		document.getElementById("box").remove();
		document.getElementById("in3").focus();
		const e = tab();
		expect(e.defaultPrevented).toBe(true); // box2's trap wraps from the last button
		expect(document.activeElement.id).toBe("in2");
		high();
		low();
	});
	it("a selector that isn't valid does not throw", () => {
		expect(() => lockFocus("###")()).not.toThrow();
		expect(() => lockFocus("#box", { initialFocus: "###" })()).not.toThrow();
	});
});

describe("canvasPointer", () => {
	it("a target without a style (a text node, an SVG-less node) is ignored, not a TypeError", () => {
		const text = document.createTextNode("x");
		expect(() => canvasPointer(text, {})()).not.toThrow();
	});
});

describe("scrollTo", () => {
	it("a number that isn't finite does nothing and says so", async () => {
		expect(await scrollTo(NaN)).toBe(false);
		expect(await scrollTo(Infinity)).toBe(false);
	});
});

describe("fitCanvas", () => {
	const canvasWith = (w, h) => {
		const c = document.createElement("canvas");
		c.getContext = () => ({ setTransform() {} });
		c.getBoundingClientRect = () => ({ width: w, height: h });
		return c;
	};
	it("never makes a canvas bigger than a browser can draw (it would go blank and use gigabytes)", () => {
		const c = canvasWith(20000, 20000);
		win.devicePixelRatio = 3;
		const f = fitCanvas(c);
		expect(c.width).toBeLessThanOrEqual(16384);
		expect(c.height).toBeLessThanOrEqual(16384);
		expect(c.width * c.height).toBeLessThanOrEqual(268435456);
		f.dispose();
	});
	it("a normal size is exact", () => {
		const c = canvasWith(300, 150);
		win.devicePixelRatio = 2;
		fitCanvas(c).dispose();
		expect([c.width, c.height]).toEqual([600, 300]);
	});
	it("an old browser's matchMedia without addEventListener does not break it", () => {
		const c = canvasWith(100, 50);
		win.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
		let f;
		expect(() => (f = fitCanvas(c))).not.toThrow();
		expect(() => f.dispose()).not.toThrow();
	});
});
