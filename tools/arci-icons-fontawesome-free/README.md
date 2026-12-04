# Arci Font Awesome Free Icons

2,001 prebuilt Font Awesome Free solid icons as ArcMoon components, from version 7.3.1.

## Setup

Install the collection in your ArcMoon project:

```sh
npm install arci-icons-fontawesome-free
```

No config is needed. The package declares `"arcmoon": { "dir": "icons" }` in its `package.json`, so ArcMoon 1.2 and newer import its icons by the package name.

## Use an icon

Import the component and pass SVG attributes or ArcMoon styling props:

```ini
[import = House: "arci-icons-fontawesome-free/house.arcm" !]
[House = width: 28, height: 28, color: "rebeccapurple", style: "margin-right: 8px" !]
```

On first use, review and trust the package template with `arcm trust <dir>`.

## In the browser build

Using ArcMoon in a web page (`new ArcMoon({ ... })`)? Fetch the icons you use and pass them in `files`:

```js
const icon = await (await fetch(
	"https://cdn.jsdelivr.net/npm/arci-icons-fontawesome-free@1.1.0/icons/house.arcm"
)).text();

new ArcMoon({
	src: `[import = House: "arci-icons-fontawesome-free/house.arcm" !][House !]`,
	files: {
		"node_modules/arci-icons-fontawesome-free/package.json": `{ "arcmoon": { "dir": "icons" } }`,
		"node_modules/arci-icons-fontawesome-free/icons/house.arcm": icon
	}
});
```

Or host the files yourself and set `baseUrl: "https://your-site.com/"`. ArcMoon then fetches `https://your-site.com/node_modules/arci-icons-fontawesome-free/icons/house.arcm`. Import with the full path `arci-icons-fontawesome-free/icons/house.arcm`.

License: [Font Awesome Free](https://fontawesome.com/license/free). Arci's own MIT notice is included in `LICENSE-ARCI`.
