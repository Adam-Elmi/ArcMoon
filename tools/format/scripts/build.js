// ###################
// Build dist/browser.js: arcmoon-format for the browser, in one file with Prettier and its JS and CSS plugins
// ###################

import { build } from "esbuild";
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

await rm(`${root}dist/browser.js`, { force: true });

await build({
	absWorkingDir: root,
	entryPoints: ["src/index.js"],
	outfile: "dist/browser.js",
	bundle: true,
	format: "esm",
	platform: "browser",
	target: "es2022",
	minify: true,
	legalComments: "none",
	logLevel: "info",
	plugins: [
		{
			// the exact name only: "prettier/standalone" and the plugins are what the replacement imports
			name: "prettier-for-browser",
			setup(b) {
				b.onResolve({ filter: /^prettier$/ }, () => ({ path: `${root}src/prettier-browser.js` }));
			}
		}
	]
});

// ###################
// Check what was built: markup, JS and CSS must all be formatted (Prettier without its plugins skips code silently)
// ###################
const { format } = await import(`${root}dist/browser.js`);
const out = await format("[div]\n${\n const   x=1;\n  function f( a ){return a+1}\n}$\n[style]\n .a{color:red;margin:0}\n[end]\n[end]\n");
if (!out.includes("const x = 1;") || !out.includes("margin: 0;")) {
	throw new Error(`dist/browser.js does not format code blocks:\n${out}`);
}
console.log("dist/browser.js formats markup, JS and CSS");
