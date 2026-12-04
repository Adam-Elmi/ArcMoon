// ###################
// Tests for the rest of arcmoon/utils: safety (Node, bad arguments, cleanup) and behavior
// ###################

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { JSDOM } from "jsdom";
import { copyText, delay, limit, lockFocus, lockScroll, scrollTo, fitCanvas, canvasPointer, onClickOutside, onKey, onFrame, onScroll } from "../runtime/utils.js";

// ###################
// A fresh page for each test, exposed as globals like a browser
// ###################
let win;
const setup = (body = "") => {
	const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { url: "http://localhost" });
	win = dom.window;
	for (const k of ["window", "document", "Node", "navigator"]) {
		Object.defineProperty(globalThis, k, { value: k === "window" ? win : win[k], configurable: true, writable: true });
	}
};
const teardown = () => {
	for (const k of ["window", "document", "Node", "navigator", "requestAnimationFrame", "cancelAnimationFrame"]) delete globalThis[k];
};
const press = (key, init = {}, target = win.document) => {
	const e = new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
	target.dispatchEvent(e);
	return e;
};

// ###################
// In Node (a build, a server) no util may throw because window or document is missing
// ###################
describe("utils in Node (no window, no document)", () => {
	it("do nothing and return something safe to call", async () => {
		const noop = () => {};
		const el = {};
		for (const dispose of [onKey("k", noop), onClickOutside(el, noop), lockScroll(), lockFocus(el), onFrame(noop), onScroll(null, noop), canvasPointer(el, {})]) {
			expect(typeof dispose).toBe("function");
			dispose();
		}
		expect(lockScroll(false)).toBeTypeOf("function");
		expect(fitCanvas(el).ctx).toBe(null);
		expect(await scrollTo(0)).toBe(false);
		expect(await copyText("x", { quiet: true })).toBe(false);
	});
});

describe("bad arguments fail early, with a clear error", () => {
	it("limit and delay", () => {
		for (const ms of [-1, NaN, Infinity, "10"]) expect(() => limit(() => {}, ms)).toThrow(/limit expected ms/);
		expect(() => delay("500")).toThrow(/delay expected a number of ms or a function/);
		expect(() => delay(NaN)).toThrow(/delay expected ms/);
		expect(() => delay(() => {}, -5)).toThrow(/delay expected ms/);
		expect(() => delay(() => {}, "5")).toThrow(/delay expected ms/);
	});

	it("callbacks must be functions", () => {
		expect(() => onKey("k", null)).toThrow(/onKey expected a function/);
		expect(() => onKey("", () => {})).toThrow(/onKey expected a key combo/);
		expect(() => onKey(5, () => {})).toThrow(/onKey expected a key combo/);
		expect(() => onClickOutside({}, "x")).toThrow(/onClickOutside expected a function/);
		expect(() => onFrame(null)).toThrow(/onFrame expected a function/);
		expect(() => onScroll(null, 1)).toThrow(/onScroll expected a function/);
	});
});

describe("delay", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it("sleeps: await delay(ms)", async () => {
		let done = false;
		delay(500).then(() => (done = true));
		await vi.advanceTimersByTimeAsync(499);
		expect(done).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(done).toBe(true);
	});

	it("debounces: only the last call runs, after the pause", () => {
		const fn = vi.fn();
		const d = delay(fn, 100);
		d(1);
		vi.advanceTimersByTime(60);
		d(2);
		vi.advanceTimersByTime(60);
		expect(fn).not.toHaveBeenCalled();
		vi.advanceTimersByTime(40);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn).toHaveBeenCalledWith(2);
	});

	it("cancel drops the pending call, flush runs it now", () => {
		const fn = vi.fn();
		const d = delay(fn, 100);
		d("a");
		d.cancel();
		vi.advanceTimersByTime(200);
		expect(fn).not.toHaveBeenCalled();
		d("b");
		d.flush();
		expect(fn).toHaveBeenCalledWith("b");
		vi.advanceTimersByTime(200);
		expect(fn).toHaveBeenCalledTimes(1);
	});
});

describe("onKey", () => {
	beforeEach(() => setup(`<input id="in"><div id="box"></div>`));
	afterEach(teardown);

	it("matches the key, and only the modifiers in the combo", () => {
		const fn = vi.fn();
		const off = onKey("mod+k", fn);
		press("k", { ctrlKey: true });
		press("k", { metaKey: true });
		expect(fn).toHaveBeenCalledTimes(2);
		press("k"); // no modifier
		press("k", { ctrlKey: true, shiftKey: true }); // an extra modifier
		press("k", { ctrlKey: true, altKey: true });
		press("j", { ctrlKey: true });
		expect(fn).toHaveBeenCalledTimes(2);
		off();
		press("k", { ctrlKey: true });
		expect(fn).toHaveBeenCalledTimes(2);
	});

	it("shift counts for letters, but not for keys that need it, like ?", () => {
		const shifted = vi.fn();
		const question = vi.fn();
		onKey("ctrl+shift+s", shifted);
		onKey("?", question);
		press("s", { ctrlKey: true });
		expect(shifted).not.toHaveBeenCalled();
		press("S", { ctrlKey: true, shiftKey: true });
		expect(shifted).toHaveBeenCalledTimes(1);
		press("?", { shiftKey: true });
		expect(question).toHaveBeenCalledTimes(1);
	});

	it("ignores typing in inputs, except for Escape", () => {
		const k = vi.fn();
		const esc = vi.fn();
		onKey("k", k);
		onKey("Escape", esc);
		const input = win.document.getElementById("in");
		press("k", {}, input);
		press("Escape", {}, input);
		expect(k).not.toHaveBeenCalled();
		expect(esc).toHaveBeenCalledTimes(1);
		press("k", {}, win.document.getElementById("box"));
		expect(k).toHaveBeenCalledTimes(1);
	});

	it("doesn't crash on events with no key (autofill) or during IME composition", () => {
		const fn = vi.fn();
		onKey("a", fn);
		const odd = new win.Event("keydown", { bubbles: true });
		expect(() => win.document.dispatchEvent(odd)).not.toThrow();
		press("a", { isComposing: true });
		expect(fn).not.toHaveBeenCalled();
	});

	it("prevent: true stops the browser's own shortcut", () => {
		onKey("mod+s", () => {}, { prevent: true });
		expect(press("s", { ctrlKey: true }).defaultPrevented).toBe(true);
	});
});

describe("onClickOutside", () => {
	beforeEach(() => setup(`<div id="menu"><button id="in">in</button></div><div id="other"></div><p id="out">out</p>`));
	afterEach(teardown);

	const down = (el) => el.dispatchEvent(new win.Event("pointerdown", { bubbles: true, composed: true }));

	it("fires for a pointer outside every target, not inside", () => {
		const fn = vi.fn();
		const $ = (id) => win.document.getElementById(id);
		const off = onClickOutside([$("menu"), { current: $("other") }], fn);
		down($("in"));
		down($("menu"));
		down($("other"));
		expect(fn).not.toHaveBeenCalled();
		down($("out"));
		expect(fn).toHaveBeenCalledTimes(1);
		off();
		down($("out"));
		expect(fn).toHaveBeenCalledTimes(1);
	});
});

describe("lockScroll", () => {
	beforeEach(() => setup());
	afterEach(teardown);
	const body = () => win.document.body.style;

	it("locks, then restores what the page had", () => {
		body().overflow = "scroll";
		const unlock = lockScroll();
		expect(body().overflow).toBe("hidden");
		unlock();
		expect(body().overflow).toBe("scroll");
	});

	it("two locks: the page scrolls again only after both are released, in any order", () => {
		const a = lockScroll();
		const b = lockScroll();
		a();
		expect(body().overflow).toBe("hidden");
		b();
		expect(body().overflow).toBe("");

		const c = lockScroll();
		const d = lockScroll();
		d();
		expect(body().overflow).toBe("hidden");
		c();
		expect(body().overflow).toBe("");
	});

	it("an unlock function works once; lockScroll(false) releases everything", () => {
		const a = lockScroll();
		lockScroll();
		a();
		a();
		expect(body().overflow).toBe("hidden");
		lockScroll(false);
		expect(body().overflow).toBe("");
		const c = lockScroll();
		c();
		expect(body().overflow).toBe("");
	});
});

describe("lockFocus: stacked and tidy", () => {
	beforeEach(() => setup(`<div id="a"><button id="a1">a1</button></div><div id="b"><button id="b1">b1</button></div><button id="x">x</button>`));
	afterEach(teardown);
	const $ = (id) => win.document.getElementById(id);

	it("two dialogs don't fight: the newest holds focus, and the one under it takes over again", () => {
		const offA = lockFocus($("a"));
		expect(win.document.activeElement).toBe($("a1"));
		const offB = lockFocus($("b"));
		expect(win.document.activeElement).toBe($("b1"));

		$("x").focus(); // outside both: B pulls it back
		expect(win.document.activeElement).toBe($("b1"));
		$("a1").focus(); // inside A, but B is on top
		expect(win.document.activeElement).toBe($("b1"));

		offB();
		$("x").focus();
		expect(win.document.activeElement).toBe($("a1"));
		offA();
		$("x").focus();
		expect(win.document.activeElement).toBe($("x"));
	});

	it("removes the tabindex it added", () => {
		win.document.body.insertAdjacentHTML("beforeend", `<div id="empty"></div>`);
		const off = lockFocus($("empty"));
		expect($("empty").getAttribute("tabindex")).toBe("-1");
		off();
		expect($("empty").hasAttribute("tabindex")).toBe(false);
	});
});

describe("onFrame and onScroll", () => {
	let frames;
	beforeEach(() => {
		setup();
		frames = [];
		globalThis.requestAnimationFrame = win.requestAnimationFrame = (cb) => frames.push(cb);
		globalThis.cancelAnimationFrame = win.cancelAnimationFrame = (id) => (frames[id - 1] = null);
	});
	afterEach(teardown);
	const tick = (now) => {
		const run = frames.splice(0);
		run.forEach((cb) => cb?.(now));
	};

	it("onFrame gives time and dt, clamps a long pause, and stops on dispose", () => {
		const seen = [];
		const off = onFrame((f) => seen.push(f), { maxDelta: 0.1 });
		tick(1000);
		tick(1016);
		tick(5000); // the tab was hidden
		expect(seen.map((f) => f.frame)).toEqual([0, 1, 2]);
		expect(seen[0].dt).toBe(0);
		expect(seen[1].dt).toBeCloseTo(0.016);
		expect(seen[2].dt).toBe(0.1);
		off();
		tick(6000);
		expect(seen).toHaveLength(3);
	});

	it("onScroll runs at most once per frame, with the change and direction", () => {
		const fn = vi.fn();
		const el = win.document.createElement("div");
		const off = onScroll(el, fn);
		el.scrollTop = 10;
		el.dispatchEvent(new win.Event("scroll"));
		el.scrollTop = 30;
		el.dispatchEvent(new win.Event("scroll"));
		expect(fn).not.toHaveBeenCalled();
		tick(0);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn.mock.calls[0][0]).toMatchObject({ y: 30, dy: 30, direction: "down" });

		el.scrollTop = 5;
		el.dispatchEvent(new win.Event("scroll"));
		tick(0);
		expect(fn.mock.calls[1][0]).toMatchObject({ dy: -25, direction: "up" });
		off();
		el.dispatchEvent(new win.Event("scroll"));
		tick(0);
		expect(fn).toHaveBeenCalledTimes(2);
	});
});

describe("scrollTo", () => {
	beforeEach(() => {
		setup(`<div id="t"></div>`);
		win.scrollTo = vi.fn();
	});
	afterEach(teardown);

	it("resolves false for a missing element or an invalid selector, without throwing", async () => {
		expect(await scrollTo("#nope")).toBe(false);
		expect(await scrollTo("###")).toBe(false);
		expect(await scrollTo({})).toBe(false);
	});

	it("scrolls instantly with behavior: auto, and resolves true", async () => {
		expect(await scrollTo("#t", { behavior: "auto" })).toBe(true);
		expect(await scrollTo(0, { behavior: "auto" })).toBe(true);
	});
});

describe("copyText", () => {
	beforeEach(() => setup(`<input id="in" value="from input"><p id="p">  from text  </p>`));
	afterEach(teardown);
	const clipboard = (writeText) => Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText } }, configurable: true, writable: true });

	it("copies a string, an input's value or an element's text", async () => {
		const writeText = vi.fn().mockResolvedValue();
		clipboard(writeText);
		expect(await copyText("hi")).toBe(true);
		await copyText(win.document.getElementById("in"));
		await copyText(win.document.getElementById("p"));
		expect(writeText.mock.calls.map((c) => c[0])).toEqual(["hi", "from input", "from text"]);
	});

	it("reports a failure through onError, or throws with throwOnError, and never warns when quiet", async () => {
		clipboard(vi.fn().mockRejectedValue(new Error("denied")));
		win.document.execCommand = () => false;
		const onError = vi.fn();
		expect(await copyText("x", { onError })).toBe(false);
		expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "denied" }));
		await expect(copyText("x", { throwOnError: true, quiet: true })).rejects.toThrow("denied");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await copyText("x", { quiet: true });
		expect(warn).not.toHaveBeenCalled();
		await copyText("x");
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});

	it("falls back to execCommand when the Clipboard API is missing (http://)", async () => {
		Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true, writable: true });
		win.document.execCommand = vi.fn(() => true);
		expect(await copyText("hi")).toBe(true);
		expect(win.document.execCommand).toHaveBeenCalledWith("copy");
		expect(win.document.querySelector("textarea")).toBe(null); // cleaned up
	});
});

describe("fitCanvas and canvasPointer", () => {
	beforeEach(() => setup());
	afterEach(teardown);

	it("fitCanvas sizes the bitmap by devicePixelRatio and draws in CSS pixels", () => {
		win.devicePixelRatio = 2;
		const ctx = { setTransform: vi.fn() };
		const canvas = { width: 0, height: 0, getContext: () => ctx, getBoundingClientRect: () => ({ width: 200, height: 100 }) };
		const draw = vi.fn();
		const fit = fitCanvas({ current: canvas }, draw);
		expect([canvas.width, canvas.height]).toEqual([400, 200]);
		expect(ctx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
		expect(draw).toHaveBeenCalledWith({ ctx, width: 200, height: 100, dpr: 2 });
		fit.dispose();
		fit.refit();
		expect(draw).toHaveBeenCalledTimes(1);
	});

	it("fitCanvas does nothing for a missing or non-canvas target, and skips a zero-size canvas", () => {
		expect(fitCanvas(null).ctx).toBe(null);
		expect(fitCanvas({ current: {} }).ctx).toBe(null);
		const draw = vi.fn();
		fitCanvas({ current: { getContext: () => ({}), getBoundingClientRect: () => ({ width: 0, height: 0 }) } }, draw);
		expect(draw).not.toHaveBeenCalled();
	});

	it("canvasPointer reports down, move and up in canvas pixels, one pointer at a time", () => {
		const canvas = win.document.createElement("canvas");
		canvas.getBoundingClientRect = () => ({ left: 10, top: 20 });
		const log = [];
		const off = canvasPointer(canvas, {
			down: (p) => log.push(["down", p.x, p.y]),
			move: (p) => log.push(["move", p.dragging]),
			up: (p) => log.push(["up", p.cancelled])
		});
		const fire = (type, init) => {
			const e = new win.MouseEvent(type, { clientX: 15, clientY: 30, button: 0, bubbles: true, ...init });
			Object.assign(e, { pointerId: init?.pointerId ?? 1, pointerType: "mouse" });
			canvas.dispatchEvent(e);
		};
		fire("pointermove");
		fire("pointerdown");
		fire("pointerdown", { pointerId: 2 }); // a second pointer is ignored
		fire("pointermove");
		fire("pointerup");
		fire("pointermove");
		expect(log).toEqual([["move", false], ["down", 5, 10], ["move", true], ["up", false], ["move", false]]);
		off();
		fire("pointerdown");
		expect(log).toHaveLength(5);
	});
});
