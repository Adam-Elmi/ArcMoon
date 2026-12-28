// ###################
// Build worker: runs a page's ${ }$ code in its own thread, so the build can stop it
// ###################

import { parentPort } from "node:worker_threads";
import { AsyncLocalStorage } from "node:async_hooks";
import { createCachedFetch } from "./fetch-cache.js";
import { evaluateInThread } from "./evaluator.js";
import { unsendable } from "../core/runtime.js";

// ###################
// Only plain data crosses back: exported values the browser can't take, and
// functions in props, become markers that give the usual errors later
// ###################
const mark = (message) => ({ __arcmUnsendable: message });

const makeSendable = (result) => {
	for (const use of result.uses) {
		for (const [name, value] of Object.entries(use.values)) {
			const problem = unsendable(value, name);
			if (problem) use.values[name] = mark(problem);
		}
	}
	const visit = (nodes) => {
		for (const node of nodes ?? []) {
			if (node.type !== "element") continue;
			for (const [key, value] of Object.entries(node.properties)) {
				if (typeof value === "function" || typeof value === "symbol") node.properties[key] = mark(`prop "${key}" on [${node.tagName}] is a ${typeof value}`);
			}
			visit(node.children);
		}
	};
	visit(result.tree.children);
	return result;
};

// ###################
// fetch in ${ }$ code: a run that asks for the cache (options.fetchCache) gets a caching fetch; every other run gets
// the real one. The choice follows the run through its awaits (AsyncLocalStorage), so runs can't affect each other.
// ###################
const realFetch = globalThis.fetch;
const perRun = new AsyncLocalStorage();
globalThis.fetch = (input, init) => (perRun.getStore()?.fetch ?? realFetch)(input, init);

// the graphs of the last templates, by key: a page of a template that came before is sent without its graph
const graphs = new Map();
const KEEP = 16;

parentPort.on("message", async ({ id, graph: sent, graphKey, options }) => {
	let graph = sent;
	if (graph && graphKey) {
		graphs.delete(graphKey);
		graphs.set(graphKey, graph);
		if (graphs.size > KEEP) graphs.delete(graphs.keys().next().value);
	} else if (!graph) {
		graph = graphs.get(graphKey);
		if (!graph) return parentPort.postMessage({ id, needGraph: true });
	}
	try {
		const cached = options.fetchCache
			? createCachedFetch({ ...options.fetchCache, fetch: realFetch, warn: (message) => parentPort.postMessage({ id, fetchWarning: message }) })
			: null;
		const run = () => evaluateInThread(graph, { ...options, timeout: 0, onRun: (file) => parentPort.postMessage({ id, running: file }) });
		let result;
		try {
			result = await (cached ? perRun.run(cached, run) : run());
		} finally {
			if (cached) parentPort.postMessage({ id, fetchStats: cached.stats }); // before the result, so the caller has it when the page is done
		}
		try {
			parentPort.postMessage({ id, result: makeSendable(result) });
		} catch (err) {
			parentPort.postMessage({ id, error: { name: "EvaluatorError", message: `${graph.entry}  can't send the page's result back from the build worker: ${err.message}`, source: graph.entry } });
		}
	} catch (err) {
		parentPort.postMessage({
			id,
			error: { name: err?.name ?? "Error", message: err?.message ?? String(err), source: err?.source, position: err?.position, stack: err?.stack }
		});
	}
});
