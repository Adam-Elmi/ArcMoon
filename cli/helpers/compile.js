// ###################
// Compile one file with the project config
// ###################

import path from "node:path";
import ArcMoon, { loadGraph, buildPages } from "../../node/compiler.js";
import { reportWarning } from "./report.js";

// file: a path, or { filename, name, props } for a page made from data
// target: the address the page is shown at (dev), so the rewrites that show it can be put in the page
const options = (file, config, dev = false, cwd = process.cwd(), fetchCache, target) => ({
	...(typeof file === "string" ? { filename: path.resolve(file) } : { filename: path.resolve(file.filename), name: file.name, props: file.props }),
	importAliases: config.importAliases ?? {},
	removeComments: config.removeComments ?? true,
	timeout: config.timeout ?? 5000,
	bundle: config.bundle ?? [],
	packages: config.packages ?? {},
	i18n: config.i18n,
	autoTrust: config.autoTrust,
	fetchCache,
	rewrites: config.rewrites,
	target,
	cwd,
	dev,
	onWarning: reportWarning
});

export const compile = (filename, config, dev, cwd, fetchCache, props, target) => new ArcMoon(options(props ? { filename, props } : filename, config, dev, cwd, fetchCache, target)).compile();
export const graph = (filename, config) => loadGraph(options(filename, config));

// ###################
// Many files at once: JS / CSS inside each page, or separate files
// ###################
export const build = (filenames, config, outDir, dev, fetchCache) =>
	buildPages(filenames.map((f) => options(f, config, dev, process.cwd(), fetchCache)), {
		cwd: process.cwd(),
		outDir,
		siteDir: config.outDir ?? "./dist",
		assetsDir: config.assetsDir ?? "assets",
		base: config.base,
		rewrites: config.rewrites,
		bundle: config.bundle ?? [],
		packages: config.packages ?? {},
		externalScripts: config.externalScripts ?? false,
		externalStyles: config.externalStyles ?? false,
		dev,
		onWarning: reportWarning
	});
