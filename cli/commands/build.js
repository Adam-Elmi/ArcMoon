// ###################
// build: .arcm files to .html files, plus bundled JS / CSS files
// ###################

import path from "node:path";
import { readFile, copyFile, mkdir, rm } from "node:fs/promises";
import { arcmFiles, createFile, isDirectory } from "../helpers/file.js";
import { loadConfig } from "../helpers/config.js";
import { compile, build } from "../helpers/compile.js";
import { cleanAssets } from "../helpers/clean.js";
import { cliError } from "../helpers/errors.js";
import { success, size, dim, seconds } from "../helpers/report.js";
import { normalizeSite, siteFiles, isNoindex } from "../../node/site.js";
import { normalizeRoutes, manifestFile } from "../../node/routes.js";
import { normalizePagesSetting, expandPages } from "../../node/datapages.js";
import { createCachedFetch } from "../../node/fetch-cache.js";
import { normalizeAfterBuild, runAfterBuild } from "../helpers/afterbuild.js";
import { publicEntries, publicFiles, publicClashes } from "../helpers/publicdir.js";

const bytes = (text) => Buffer.byteLength(text);

export async function runBuild(args) {
	const target = args.find((a, i) => !a.startsWith("-") && args[i - 1] !== "-o");
	const print = args.includes("-p") || args.includes("--print");
	const dev = args.includes("--dev");
	const offline = args.includes("--offline");
	const refresh = args.includes("--refresh");
	const recursive = args.includes("-r") || args.includes("--recursive");
	if (offline && refresh) cliError("--offline and --refresh can't be used together: one uses only the saved copies, the other only the network");
	const outIndex = args.indexOf("-o");
	if (!target) cliError("missing file or folder: arcmoon build <file|dir>");
	if (outIndex !== -1 && !args[outIndex + 1]) cliError("missing folder after -o");

	try {
		const config = await loadConfig();
		// the build-time fetch cache (§14.3): checked here, so a bad `fetchCache` setting stops before anything is built
		const fetchCache = { mode: offline ? "offline" : refresh ? "refresh" : "default", dir: path.resolve(".arcmoon/cache"), headers: config.fetchCache?.headers ?? [], stats: { network: 0, cache: 0 } };
		createCachedFetch(fetchCache);
		const files = await arcmFiles(target, { recursive });
		if (recursive && !(await isDirectory(target))) throw new Error("--recursive needs a folder: arcmoon build <dir> --recursive");
		// a bad `site` stops before anything is built
		const site = config.site === undefined || config.site === null ? null : normalizeSite(config.site);
		// the same for `rewrites` and `notFound`: the shape is checked now, and that they name built pages once the pages exist
		normalizeRoutes(config);
		normalizePagesSetting(config.pages);
		const afterBuild = normalizeAfterBuild(config.afterBuild);
		if (print && files.length > 1) cliError("-p prints one file; pass a .arcm file, not a folder");
		const outDir = outIndex !== -1 ? args[outIndex + 1] : config.outDir ?? "./dist";
		const wholeFolderEarly = !print && await isDirectory(target);
		const publicDirs = wholeFolderEarly ? await publicEntries(config, { outDir, pagesDir: target }) : [];
		const started = performance.now();

		// ###################
		// -p: print one page, JS and CSS inside
		// ###################
		if (print) {
			console.log(await compile(files[0], config, dev, process.cwd(), fetchCache));
			return;
		}

		// ###################
		// HTML files; JS / CSS inside each page by default,
		// separate files with externalScripts / externalStyles; url() files copied
		// ###################
		// pages made from data (the `pages` setting): only when a whole folder is built, so the names can be checked against its pages
		const wholeFolder = await isDirectory(target);
		const dataPages = wholeFolder ? await expandPages(config.pages, { cwd: process.cwd() }) : [];
		// a page in a folder inside the pages folder (--recursive) is named by its path: pages/admin/books.arcm -> admin/books
		const nameOf = (f) => (recursive ? path.relative(target, f).split(path.sep).join("/").replace(/\.arcm$/, "") : path.basename(f, ".arcm"));
		const fileNames = new Set(files.map(nameOf));
		if (recursive && fileNames.size !== files.length) throw new Error(`two files make one page name in ${target}: ${files.map(nameOf).find((n, i, all) => all.indexOf(n) !== i)}`);
		for (const page of dataPages) if (fileNames.has(page.name)) throw new Error(`the page name "${page.name}" is made by ${page.from} and also by a file in ${target}`);
		const result = await build([...files.map((f) => (recursive ? { filename: f, name: nameOf(f) } : f)), ...dataPages.map((p) => ({ filename: p.template, name: p.name, props: p.props }))], config, outDir, dev, fetchCache);
		const routes = wholeFolder ? normalizeRoutes(config, result.pages.map((page) => `${page.name}.html`)) : null;
		for (const [i, page] of result.pages.entries()) {
			const out = `${page.name}.html`; // a name can have a folder: "book/dune"
			await createFile(path.join(outDir, path.dirname(out)), path.basename(out), page.html);
			if (i >= files.length) continue; // pages from data are counted below, not listed one by one
			const script = /<script type="module">([\s\S]*?)<\/script>/.exec(page.html);
			const extra = script ? `  ${dim(`(script ${size(bytes(script[1]))})`)}` : "";
			success(`${files[i]} → ${path.join(outDir, `${page.name}.html`)}  ${size(bytes(page.html))}${extra}`);
		}
		for (const [from, count] of Object.entries(Object.groupBy(dataPages, (p) => p.from)).map(([k, v]) => [k, v.length])) {
			const template = dataPages.find((p) => p.from === from).template;
			success(`${path.relative(process.cwd(), template)} → ${count} page${count === 1 ? "" : "s"} in ${outDir}  ${dim(`(${from})`)}`);
		}
		if (!wholeFolder && config.pages?.length) console.log(`  ${dim("pages is set, but one file was built: pages made from data are built when you build a folder")}`);
		for (const f of result.files) {
			await createFile(path.dirname(f.path), path.basename(f.path), f.contents);
			const kind = f.path.endsWith(".js") ? "js" : f.path.endsWith(".css") ? "css" : "file";
			console.log(`  ${dim(kind)} ${path.relative(process.cwd(), f.path)}  ${size(bytes(f.contents))}`);
		}
		// ###################
		// site: sitemap.xml and robots.txt. Only for a whole folder: one page would give a sitemap of one page.
		// A file without the "generated by ArcMoon" line is yours and stays.
		// ###################
		if (site && !wholeFolder) {
			console.log(`  ${dim("site is set, but one file was built: sitemap.xml and robots.txt are written when you build a folder")}`);
		} else if (site) {
			const existing = {};
			for (const name of ["sitemap.xml", "robots.txt"]) {
				const text = await readFile(path.join(outDir, name), "utf8").catch(() => null);
				if (text !== null) existing[name] = text;
			}
			const made = siteFiles({ site, pages: result.pages, existing });
			for (const f of made.files) {
				await createFile(outDir, f.path, f.contents);
				console.log(`  ${dim("site")} ${path.join(outDir, f.path)}${f.path === "sitemap.xml" ? `  ${dim(`(${result.pages.length - made.left.length} of ${result.pages.length} pages)`)}` : ""}`);
			}
			for (const f of made.skipped) console.log(`  ${dim("site")} ${path.join(outDir, f.path)} ${dim("kept: it isn't generated by ArcMoon")}`);
			if (made.left.length) console.log(`  ${dim("left out of sitemap.xml (noindex):")} ${made.left.join(", ")}`);
		}
		// ###################
		// arcmoon.json: the pages, the 404 page, the noindex pages and the rewrites, for a server to read. Only for a whole folder.
		// ###################
		if (wholeFolder && (routes.rewrites.length || routes.notFound || dataPages.length)) {
			await createFile(outDir, "arcmoon.json", manifestFile({ pages: result.pages, ...routes, isNoindex }));
			console.log(`  ${dim("manifest")} ${path.join(outDir, "arcmoon.json")}  ${dim(`(${result.pages.length} pages${routes.rewrites.length ? `, ${routes.rewrites.length} rewrite${routes.rewrites.length === 1 ? "" : "s"}` : ""}${routes.notFound ? `, 404 page ${routes.notFound}` : ""})`)}`);
		} else if (wholeFolder) {
			await rm(path.join(outDir, "arcmoon.json"), { force: true }); // an old one would still list rewrites that are not in the config any more
		} else if (config.rewrites || config.notFound) {
			console.log(`  ${dim("rewrites or notFound is set, but one file was built: arcmoon.json is written when you build a folder")}`);
		}
		if (result.merged) console.log(`  ${dim("merged")} ${result.merged} identical CSS or JS file${result.merged === 1 ? "" : "s"} into the ones other pages use`);
		// ###################
		// publicDir: plain files copied as they are. Only for a whole folder.
		// ###################
		if (publicDirs.length) {
			const files = await publicFiles(publicDirs);
			const built = [...result.pages.map((p) => `${p.name}.html`), ...result.files.map((f) => path.relative(outDir, f.path)), "arcmoon.json", ...(site ? ["sitemap.xml", "robots.txt"] : [])];
			const clash = publicClashes(files, built);
			if (clash.length) throw new Error(`publicDir has ${clash.map((f) => `"${f}"`).join(", ")} twice, or the build also writes it. Rename the file, or use "to" to put a folder somewhere else`);
			for (const f of files) {
				await mkdir(path.dirname(path.join(outDir, f.to)), { recursive: true });
				await copyFile(f.from, path.join(outDir, f.to));
			}
			for (const entry of publicDirs) {
				const count = files.filter((f) => f.entry === entry).length;
				console.log(`  ${dim("public")} ${count} file${count === 1 ? "" : "s"} from ${path.relative(process.cwd(), entry.dir) || "."}${entry.to ? ` to ${entry.to}/` : ""} copied to ${outDir}`);
			}
		} else if (config.publicDir && !wholeFolder) {
			console.log(`  ${dim("publicDir is set, but one file was built: its files are copied when you build a folder")}`);
		}
		const removed = await cleanAssets(outDir, config.assetsDir ?? "assets", result.files.map((f) => f.path));
		if (removed.length) console.log(`  ${dim("removed")} ${removed.length} old file${removed.length === 1 ? "" : "s"} from ${path.join(outDir, config.assetsDir ?? "assets")}`);
		// ###################
		// afterBuild: the function from the config, once, when everything else is written. Only for a whole folder.
		// ###################
		if (afterBuild && wholeFolder) {
			const made = await runAfterBuild(afterBuild, { outDir, pages: result.pages.map((p) => p.name), built: result.files.map((f) => path.relative(outDir, f.path).split(path.sep).join("/")) });
			console.log(`  ${dim("afterBuild")} ${made.length} file${made.length === 1 ? "" : "s"} written${made.length ? `: ${made.slice(0, 3).join(", ")}${made.length > 3 ? ` +${made.length - 3} more` : ""}` : ""}`);
		} else if (afterBuild) {
			console.log(`  ${dim("afterBuild is set, but one file was built: it runs when you build a folder")}`);
		}
		if (fetchCache.stats.network || fetchCache.stats.cache) console.log(dim(`  fetch  ${fetchCache.stats.network} from the network, ${fetchCache.stats.cache} from the cache`));
		console.log(dim(`  ${seconds(performance.now() - started)}`));
	} catch (err) {
		cliError(err);
	}
}
