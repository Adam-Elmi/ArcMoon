// ###################
// The error overlay for pages served by `arcmoon dev`: shows errors thrown in the browser.
// It is a self-contained function (no imports, no outer variables): the dev server sends it as
// text inside a <script>. `arcmoon build` never includes it. Everything is set with textContent.
// ###################

export function runtimeOverlay() {
	if (window.__arcmoonOverlay) return;
	window.__arcmoonOverlay = true;
	let box = null;
	const show = (title, detail) => {
		if (!box) {
			box = document.createElement("div");
			box.setAttribute("role", "alert");
			box.setAttribute("data-arcmoon-overlay", "");
			box.style.cssText = "position:fixed;inset:0;z-index:2147483647;overflow:auto;padding:24px;background:rgba(13,14,16,.94);color:#e6e8eb;font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace";
			const bar = document.createElement("div");
			bar.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;color:#ff8888;font-weight:600;letter-spacing:.08em";
			bar.append(Object.assign(document.createElement("span"), { textContent: "ARCMOON · RUNTIME ERROR" }));
			const close = Object.assign(document.createElement("button"), { type: "button", textContent: "Dismiss" });
			close.style.cssText = "font:inherit;color:#e6e8eb;background:#292b2f;border:1px solid #3a3d42;border-radius:6px;padding:4px 12px;cursor:pointer";
			close.addEventListener("click", () => {
				box.remove();
				box = null;
			});
			bar.append(close);
			box.append(bar);
			(document.body ?? document.documentElement).append(box);
		}
		const item = document.createElement("div");
		item.style.cssText = "margin:0 0 16px;padding:14px 16px;border:1px solid #303238;border-radius:6px;background:#0e0f11";
		const head = Object.assign(document.createElement("div"), { textContent: title });
		head.style.cssText = "color:#ff9b91;font-weight:600;white-space:pre-wrap;overflow-wrap:anywhere";
		item.append(head);
		if (detail) {
			const pre = Object.assign(document.createElement("pre"), { textContent: detail });
			pre.style.cssText = "margin:8px 0 0;color:#a5a7ae;white-space:pre-wrap;overflow-wrap:anywhere";
			item.append(pre);
		}
		box.append(item);
	};
	window.addEventListener("error", (e) => {
		// failed <img>/<script> loads don't bubble here; only code errors do
		const at = e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : "";
		show(String(e.error?.message ?? e.message ?? "Error"), [at, e.error?.stack].filter(Boolean).join("\n\n"));
	});
	window.addEventListener("unhandledrejection", (e) => {
		const r = e.reason;
		show(`Unhandled promise rejection: ${String(r?.message ?? r)}`, r?.stack ?? "");
	});
}

export const overlayScript = `<script>(${runtimeOverlay})()</script>`;
