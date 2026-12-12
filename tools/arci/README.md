# Arci

Arci turns SVG icon files into reusable ArcMoon components.

## Setup

Install Arci once, for the `arci` command:

```sh
npm install -g @adam-elmi/arci
```

Arci builds `.arcm` component files in `./arcmoon-icons`, so you can use those icons as ArcMoon components. Add this alias to the project's `arcmoon.config.js` so ArcMoon can find them:

```js
export default {
	importAliases: {
		"@icons": "./arcmoon-icons"
	}
};
```

Keep any other settings already in your config. ArcMoon reads this file from the directory where you run `arcm`.

## Use Arci's built-in Lucide icons

These icons are files in the package, so install it in your project too (`npm install -D @adam-elmi/arci`). No config is needed. This package declares `"arcmoon": { "dir": "icons" }` in its `package.json`, so ArcMoon 1.2 and newer import the icons by the package name:

```ini
[import = ArrowLeft: "@adam-elmi/arci/lucide/arrow-left.arcm" !]
[ArrowLeft = width: 30, height: 30, color: "purple" !]
```

On first use, review and trust the imported package template with `arcm trust <dir>`.

The bundled icons come from `lucide-static` 1.82.0. See [LICENSE.md](LICENSE.md) for the license terms.

## Use an icon component

Each icon component renders an SVG element. Pass ArcMoon props directly to that SVG, including SVG attributes such as `width` and `color`, the `style` prop, or `css.*` properties:

```ini
[button = type: "button"]
  [ArrowLeft = width: 20, height: 20, color: "purple", style: "margin-right: 8px", css.background-color: "#f3e8ff" !]
  Go back
[end]
```

A prop for something the icon already sets on its `<svg>` (like `stroke-width`, `stroke` or `fill`) is ignored, and the build warns. Use `css.*` instead: `[ArrowLeft = css.stroke-width: 1 !]`.

## Convert one SVG

```sh
arci convert logo.svg
```

This writes `logo.arcm` next to the SVG. `--out FILE` writes somewhere else, and `--force` replaces a file that already exists. `arci convert - < logo.svg` reads SVG text from stdin and prints the `.arcm` text.

From code: `import { svgToArcMoon } from "@adam-elmi/arci"`, then `svgToArcMoon(svgText)` returns the `.arcm` text.

## In the browser build

Using ArcMoon in a web page (`new ArcMoon({ ... })`)? Fetch the icons you use and pass them in `files`:

```js
const icon = await (await fetch(
	"https://cdn.jsdelivr.net/npm/@adam-elmi/arci@1.2.0/icons/lucide/arrow-left.arcm"
)).text();

new ArcMoon({
	src: `[import = ArrowLeft: "@adam-elmi/arci/lucide/arrow-left.arcm" !][ArrowLeft !]`,
	files: {
		"node_modules/@adam-elmi/arci/package.json": `{ "arcmoon": { "dir": "icons" } }`,
		"node_modules/@adam-elmi/arci/icons/lucide/arrow-left.arcm": icon
	}
});
```

Or host the files yourself and set `baseUrl: "https://your-site.com/"`. ArcMoon then fetches `https://your-site.com/node_modules/@adam-elmi/arci/icons/lucide/arrow-left.arcm`. Import with the full path `@adam-elmi/arci/icons/lucide/arrow-left.arcm`.

## Convert another icon package

Install an npm package that contains SVG files, then build its icons:

```sh
npm install lucide-static
arci build lucide-static
```

Arci writes components to `./arcmoon-icons/lucide-static`. Import an icon using the `@icons` alias:

```ini
[import = ArrowLeft: "@icons/lucide-static/arrow-left.arcm" !]
[ArrowLeft = width: 30, height: 30, color: "purple" !]
```

Arci automatically looks for SVGs in the package's `icons`, `svg`, or `svgs` folder. If they are somewhere else, pass that folder's path relative to the installed package:

```sh
arci build @fortawesome/fontawesome-free --svg-dir svgs/solid
```

This converts only the SVGs in `node_modules/@fortawesome/fontawesome-free/svgs/solid`. You can also change the output folder with `--out DIR`.

## Other ready-to-use icon collections

Install only the collection you want; these do not need `arci build`:

```sh
npm install arci-icons-tabler
npm install arci-icons-fontawesome-free
```

```ini
[import = OutlineHome: "arci-icons-tabler/outline/home.arcm" !]
[import = House: "arci-icons-fontawesome-free/house.arcm" !]
```

**Licenses:** 

- [Arci MIT](LICENSE-ARCI)

- [Lucide ISC](icons/lucide/LICENSE)

- [Tabler MIT](https://github.com/tabler/tabler-icons/blob/main/LICENSE)

- [Font Awesome Free](https://fontawesome.com/license/free)
