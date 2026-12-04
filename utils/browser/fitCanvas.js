const resolveEl = (target) => {
	if (!target) return null;
	if (typeof Node !== "undefined" && target instanceof Node) return target;
	if (typeof target === "function") return target();
	return target.current ?? target.el ?? null;
};

// ###################
// A canvas bigger than this goes blank in browsers (and a huge one needs gigabytes of memory),
// so a big element at a high pixel ratio is drawn with fewer pixels
// ###################
const MAX_SIDE = 16384;
const MAX_AREA = 268435456;

// ###################
// fitCanvas(target, draw?, options?) -> { ctx, refit, dispose }
// ###################
export function fitCanvas(target, draw, options = {}) {
	const noop = { ctx: null, refit: () => {}, dispose: () => {} };
	if (typeof window === "undefined") return noop;

	const canvas = resolveEl(target);
	if (!canvas || typeof canvas.getContext !== "function") return noop;

	const ctx = canvas.getContext(options.type ?? "2d", options.context);
	if (!ctx) return noop;

	let disposed = false;
	let dprQuery = null;

	const refit = () => {
		if (disposed) return;
		const rect = canvas.getBoundingClientRect();
		const width = Math.round(rect.width);
		const height = Math.round(rect.height);
		if (width === 0 || height === 0) return;

		let dpr = window.devicePixelRatio || 1;
		const scale = Math.min(1, MAX_SIDE / (width * dpr), MAX_SIDE / (height * dpr), Math.sqrt(MAX_AREA / (width * dpr * height * dpr)));
		if (scale < 1) dpr *= scale; // draw() gets the pixel ratio actually used
		const pw = Math.min(MAX_SIDE, Math.floor(width * dpr + 1e-6));
		const ph = Math.min(MAX_SIDE, Math.floor(height * dpr + 1e-6));

		// Assigning width/height clears the canvas
		if (canvas.width !== pw || canvas.height !== ph) {
			canvas.width = pw;
			canvas.height = ph;
		}
		if (ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		if (typeof draw === "function") draw({ ctx, width, height, dpr });
	};

	// ###################
	// devicePixelRatio has no event
	// ###################
	const watchDpr = () => {
		if (!window.matchMedia) return;
		const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
		if (typeof query?.addEventListener !== "function") return; // older Safari: no pixel-ratio watching
		dprQuery = query;
		dprQuery.addEventListener("change", onDprChange, { once: true });
	};
	const onDprChange = () => {
		refit();
		watchDpr();
	};

	let observer = null;
	if (typeof ResizeObserver !== "undefined") {
		observer = new ResizeObserver(refit);
		observer.observe(canvas);
	}
	watchDpr();
	refit();

	return {
		ctx,
		refit,
		dispose() {
			disposed = true;
			observer?.disconnect();
			dprQuery?.removeEventListener("change", onDprChange);
		}
	};
}