# Changelog

All notable changes to ArcMoon. From 1.0.0, ArcMoon follows [semver](https://semver.org): what works in 1.0 keeps working in every 1.x.

## 1.2.0 — 2026-12-04 — ArcMoon-Zenith

### New features

#### `arcmoon create`
Start a project from a template.
```bash
npx arcmoon create my-site
```
- Templates: `starter` (one page, one component) and `site` (three pages, shared layout).
- Asks questions in a terminal only. In CI, pass the folder or `--yes`.
- Runs `npm install` only with `--install`, and `git init` only with `--git`.

#### `arcmoon check`
Finds mistakes in a built site or in your `.arcm` files. Runs no code and uses no network.
```bash
arcmoon check                  # the built site
arcmoon check --source pages   # the .arcm files
```
```
✗ dist/index.html:2:1  <a href="/team"> points to a page or file that isn't in the site  [broken-link]
```
- Errors: broken links, missing files, syntax, imports. Warnings: duplicate ids, empty links, missing `alt`, `lang` or `<title>`.
- Exit code 1 on errors (`--strict`: on warnings too). `--ignore <rule>` skips a rule.

#### `.arcm` packages on npm
Import a package's files by name. The package adds `arcmoon` to its `package.json`:
```json
{ "name": "arci-icons-tabler", "arcmoon": { "dir": "icons" } }
```
```lua
[import = Home: "arci-icons-tabler/outline/home.arcm" !]
```
- `true` is the package root. `{ "dir": "icons" }` is that folder.
- Existing imports don't change. Packages are still trusted with `arcmoon trust`.

#### `arcmoon search` and `arcmoon packages`
Find icons and components in installed packages.
```bash
arcmoon search outline copy arci-icons-tabler
```
```
arci-icons-tabler  1.0.0  13 matches  not trusted
  outline/copy.arcm  [import = OutlineCopy: "arci-icons-tabler/outline/copy.arcm" !]
```
- Reads file names only. Nothing runs, nothing goes online.
- Shows the import line and whether the package is trusted. `--trusted` and `--all` filter.

#### `arcmoon build --offline` and `--refresh`
Build-time `fetch` results are saved in `.arcmoon/cache/`.
```bash
arcmoon build pages --offline   # saved copies only
arcmoon build pages --refresh   # network only; replaces the copies
```
- If the network fails, a normal build uses the saved copy and warns.
- Requests with headers like `Authorization` are never saved.
- `arcmoon dev` always uses the network.

#### `site`: `sitemap.xml` and `robots.txt`
```js
export default { site: "https://example.com" };
```
- `arcmoon build <folder>` writes both files. Pages with `noindex` are left out.
- Files you wrote yourself are kept.

#### `arcmoon trust --pending`
Review blocked templates one by one: `Trust "fancy-ui"? [y/N]`.
- Only `y` or `yes` trusts. In CI it trusts nothing and exits 1.

#### `arcmoon dev` shows errors on the page
- Build errors show the message, `file:line:column` and the source lines (colored if `arcmoon-highlight` is installed).
- Errors in the page's code open an overlay. Only `dev` adds it.
- Fixed: a tab that lost its connection, or opened a page that didn't exist yet, stayed stale. It now reloads.

#### `arcmoon/utils`
Small browser helpers.
```js
runtime ${
  import { copyText, onKey } from "arcmoon/utils";
  onKey("mod+k", () => search.focus(), { prevent: true });
}$
```
- `copyText`, `delay`, `limit`, `onKey`, `onClickOutside`, `onFrame`, `onScroll`, `lockScroll`, `lockFocus`, `scrollTo`, `fitCanvas`, `canvasPointer`.
- Helpers that listen return `dispose`. In Node they do nothing.

#### `autoTrust: "no-code"`
Off by default. Set it in `arcmoon.config.js`: npm packages with an empty protector report build without `arcmoon trust`.

### Fixes
- `arcmoon trust <dir>` on a big package: 110 s → 2 s.
- Builds with a big package are faster (6,563 icons: 3.4 s → 1.0 s).
- `arcmoon audit <dir>` analyzes a package once.
- A package the protector couldn't fully read no longer shows "(no code)".
- An inline arrow in an event prop (`onclick: runtime ${ () => … }$`) could take another file's live value as the click handler, when two files had a live value at the same line and column. Each file now uses only its own.
- `compile()` bundled a page's runtime code on every call. It is now bundled once and reused with the new data (about 5 ms instead of 220 ms for a small page). A changed local file or script is bundled again.
- Browser build, Node stand-ins:
  - `path` is like Node's: `path.posix` is itself, and `path.win32` has `\` and `;` but its functions say they are not available.
  - `fs` has every Node function name. The ones that can't work throw "… is not available in the browser" when called, instead of "not a function".
  - `url`: `fileURLToPath` decodes `%20`, `pathToFileURL` encodes `#` and `?`, and a URL that isn't `file:` is refused, as in Node.
- `arcmoon/utils`:
  - `delay` and `limit` refuse a wait over 2147483647 ms. `setTimeout` ran it at once.
  - `lockScroll`: an old unlock could release a lock made after `lockScroll(false)`, and the page scrolled under an open dialog.
  - `lockFocus`: a dialog removed without `dispose()` blocked Tab for good. It is now skipped. An invalid selector no longer throws.
  - `fitCanvas` caps the canvas size (a large element at a high pixel ratio went blank), and works where `matchMedia` has no `addEventListener`.
  - `scrollTo(NaN)` returns `false`, and `canvasPointer` ignores a target without `style`.

## 1.1.0 — 2026-10-22

### New features

#### Live loops
A `[for-each]` whose list is `runtime ${ }$` keeps its rows in step with the list in the browser.
```ini
runtime ${
  import { signal } from "arcmoon/reactive";
  const todos = signal([{ id: 1, title: "Read a book" }]);
  const remove = (id) => todos(todos().filter((t) => t.id !== id));
}$

[ul]
  [for-each = runtime ${ todos() }$, as: "todo", key: "id"]
    [li]runtime ${ todo.title }$ [button = onclick: runtime ${ () => remove(todo.id) }$]Delete[end][end]
  [end]
[end]
```
- No DOM code: set the signal, and the list updates.
- With `key`, rows stay with their items, so an input keeps its focus while others are added or removed.

#### The first rows of a live loop are in the HTML
When the list starts as a literal or an exported value, ArcMoon writes its first rows at build time, and the browser adopts them.
```ini
runtime ${
  import { signal } from "arcmoon/reactive";
  const names = signal(["Cali", "Maryan"]);
}$

[ul][for-each = runtime ${ names() }$, as: "name"][li]runtime ${ i + 1 }$. runtime ${ name }$[end][end][end]
```
```html
<ul><li>1. Cali</li><li>2. Maryan</li> …</ul>   <!-- already in the page, before any script runs -->
```
- No empty list or jump while the script loads.
- Search engines and visitors without JavaScript see the rows.

#### await in runtime code
A runtime block can wait for data at its top level.
```ini
runtime ${
  import { signal } from "arcmoon/reactive";
  const books = signal(await (await fetch("/books.json")).json());
}$

[ul][for-each = runtime ${ books() }$, as: "book", key: "id"][li]runtime ${ book.title }$[end][end][end]
```
- Load data or a module in one line, without an async wrapper.
- Live values and events attach once the data is there.

#### Imports from a URL
Runtime code can import a module straight from a CDN; the browser loads it.
```ini
runtime ${ import confetti from "https://esm.sh/canvas-confetti@1"; }$
[button = onclick: runtime ${ () => confetti() }$]Party[end]
```
- No `npm install`, no `bundle` entry.
- `packages` in the config gives a short name to a URL: `packages: { dayjs: "https://esm.sh/dayjs@1" }`, then `import dayjs from "dayjs"`.

### Improvements

#### New warnings
ArcMoon now warns about easy mistakes that used to fail quietly in the browser.
```
⚠ "count" is a signal; read it with count()
⚠ [img] can't have content (<img> is a void element); write [img = … !]
⚠ arcm-rwa is not an ArcMoon directive, so it does nothing (did you mean arcm-raw?)
⚠ [for-each] needs a list, but got an object, so it shows nothing
⚠ the page has non-ASCII text (like "×") but no <meta charset="utf-8">
```
- You see the mistake when you build, with the fix in the message.
- Also: `[doctype!]` after content, props on `[slot]`, unknown props on `[for-each]`, and a name only another file's runtime code declares.

#### Smaller pages
A page whose only live values are events no longer ships the signals library.
```ini
[button = onclick: runtime ${ () => alert("Hi") }$]Say hi[end]
```
- That page's script is 2 kB instead of 5 kB.

### Bugs fixed
- `[A]` is written as `<a>`.
- `base: "/"` with `-o dist/blog` links to `/blog/assets/…`.
- The `[doctype]` error shows its file and line.
- The protector shows the full path of a template outside the project.

## 1.0.0 — 2026-10-15

The first stable release of ArcMoon.
