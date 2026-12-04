# Arci Tabler Icons

6,563 prebuilt outline and filled ArcMoon icon components from `@tabler/icons` 3.53.0.

## Setup

Install the collection in your ArcMoon project:

```sh
npm install arci-icons-tabler
```

No config is needed. The package declares `"arcmoon": { "dir": "icons" }` in its `package.json`, so ArcMoon 1.2 and newer import its icons by the package name.

## Use an icon

Import the component and pass SVG attributes or ArcMoon styling props:

```ini
[import = OutlineHome: "arci-icons-tabler/outline/home.arcm" !]
[OutlineHome = width: 28, height: 28, color: "rebeccapurple", css.background-color: "#f3e8ff" !]
```

On first use, review and trust the package template with `arcm trust <dir>`.

License: [Tabler MIT](https://github.com/tabler/tabler-icons/blob/main/LICENSE). The package also includes Arci's MIT notice in `LICENSE-ARCI`.
