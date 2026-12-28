# Changelog

All notable changes to ArcMoon. From 1.0.0, ArcMoon follows [semver](https://semver.org): what works in 1.0 keeps working in every 1.x.

## 1.3.0

### New features

#### UI props: less JavaScript for common UI work
Written on the element. No `runtime` block is needed to set them up.
```js
[input  = onkeydown.enter: runtime ${ add }$, oninput.delay.300: runtime ${ search }$ !]
[div    = onclick.outside: runtime ${ close }$, @hide: runtime ${ !open() }$]Menu[end]
[li     = class: "tab", class.active: runtime ${ tab() === "home" }$]Home[end]
[input  = @bind: runtime ${ name }$ !]
[button = @copy: "npm i arcmoon"]Copy[end]
[img    = src: ${ book.cover }$, @fallback-src: "/no-cover.png" !]
```
- **Event modifiers:** `.prevent` `.stop` `.once` `.outside` `.window`, and `.delay` / `.limit` (300 ms, or `.delay.500`; the same as `delay` and `limit` in `arcmoon/utils`). A misspelled modifier warns with a hint. `.window` is not in a live `[for-each]` row yet.
- **Key shortcuts:** on keyboard events (`onkeydown`, `onkeyup`): `.enter` `.escape` `.space` `.tab` `.up` `.down` `.left` `.right` `.backspace` `.delete`, any letter or digit, and the words `.slash` `.comma` `.period` `.question` `.plus` `.minus`. Add `.ctrl` `.shift` `.alt` `.meta` or `.mod` (Cmd on a Mac, Ctrl elsewhere): the ones you write must be held, and no others. `onkeydown.enter` does not run while Ctrl, Alt or Cmd is held. A plain letter or `.slash` does not run while the user types in a field.
- **`.busy`:** if the handler gives back a promise, the element is disabled and has `aria-busy` and `data-busy` until it finishes, and the same event is ignored meanwhile. On a form, only the submit buttons are disabled.
- **`onvisible`:** runs when the element scrolls into view; `.once` runs it one time.
- **`class.name`:** adds or removes only that class. A normal `class` stays.
- **`@hide`:** hides the element even when your CSS sets `display`. `hidden:` still works.
- **`@copy`:** a click copies the text and sets `data-copied` for one second.
- **`@fallback-src`:** a failed image loads this one instead. It is plain HTML, so it works before any script runs.
- **`@modal`:** a `<dialog>` follows a signal. The signal becomes false when the user closes it. Not in a live row yet.
- **`@print`:** a click prints the page. `@print: "#invoice"` prints only that element: the other parts are hidden for the print and shown again afterwards.
- **`@autosize`:** a `<textarea>` as tall as its text. `rows` is the smallest height, and a CSS `max-height` stops it. Written without a value.
- **Every `@name` also works as `arcm-name`** (`arcm-hide`, `arcm-bind`, ...). A page that uses none of these gets none of their code.

#### `@bind`: fields and signals
The field and the signal follow each other.
```ini
[input = type: "checkbox", value: "css", @bind: runtime ${ tags }$ !]     # tags = signal(["css"])
[input = type: "email", @bind.trim: runtime ${ email }$ !]
[input = type: "file", multiple: true, @bind: runtime ${ files }$ !]
[div = @drop: runtime ${ files }$]Drop files here[end]
```
- **Works on** text, number, checkbox, radio, select and file fields, and `textarea`. Not in a live `[for-each]` row yet.
- **Lists:** a checkbox with a `value`, and a `select multiple`, hold a list. Ticking adds the value (never twice), unticking removes it. The signal gets a new list each time. Values are compared as text.
- **`@bind.trim`:** the signal gets the text without spaces at the start and end. The field is trimmed when the user leaves it, not while typing.
- **`@bind.lazy`:** the signal changes when the user leaves the field or presses Enter, not on every key. For text fields, `number` and `range`.
- **File fields:** the signal holds the list of chosen `File`s. `[]` from code clears the field (which also lets the same file be chosen again).
- **`@drop`:** files dropped on the element go into the signal (they replace the list). The element has `data-over` while a file is dragged over it, so CSS can style it. Share one signal with a file field so click and drop fill the same list.
- To resize images, use a library (`compressorjs`, `pica`) and list it in `bundle`.

#### `arcmoon/reactive`: `mediaQuery` and `resource`
```js
runtime ${
  import { mediaQuery, resource } from "arcmoon/reactive";
  const narrow = mediaQuery("(max-width: 400px)");              // narrow() is true or false
  const shelf = resource("/api/shelf");                          // shelf.data()  .loading()  .error()  .reload()
  const found = resource(() => query() ? "/api/search?q=" + query() : null);
}$
```
- **`mediaQuery`:** a signal that only reads, and changes with the window. `false` at build time. For how things look, use `@media` in `[style]`.
- **`resource`:** data from the server (GET and JSON). A function as the address asks again when a signal in it changes, and `null` means "do not fetch". A bad status is an error. Only the newest request counts, so a late answer never replaces a newer one.

#### Translation: `@translate` and `arcmoon/i18n`
```js
// arcmoon.config.js (or arcmoon.config.json)
i18n: { default: "en", languages: { en: "lang/en.json", so: "lang/so.json" } }
```
```js
[h1 = @translate: "nav.books"][end]
[input = placeholder.translate: "search" !]
[button = onclick: runtime ${ () => setLang("so") }$]Somali[end]
runtime ${ import { t, lang, setLang, languages } from "arcmoon/i18n"; }$
```
- **Setup:** one JSON file per language. Nested keys are written with dots: `nav.books`.
- **`@translate: "key"`** gives an element its text from the dictionary. `name.translate: "key"` does the same for any attribute. A key from code works too: `@translate: runtime ${ "status." + status() }$`.
- **No script per element:** the page is built in the default language, so the text is in the HTML before any script runs. The browser changes all marked elements in one loop when the language changes.
- **Checked at build:** a key that is not in the default dictionary is an error with a "did you mean" hint. A key missing from another language is a warning (that language shows the default text).
- **In code:** `t("hello", { name })` (`{name}` is replaced, `{{` is a plain `{`), `lang()`, `setLang(code)` and `languages`. They update where they are read.
- **The page** remembers the chosen language and sets `<html lang>` and `<html dir>` (`rtl` for Arabic, Hebrew, Persian, Urdu and others).
- **Size:** a page carries only the keys it uses. A page that imports `arcmoon/i18n` or uses a key from code carries every key.
- Not in the in-browser compiler (it has no config file). Not in this version: plurals, number and date formats, browser-language detection.

Translations from a server:
```js
i18n: { default: "en", languages: {
  en: "lang/en.json",                                                      // a file, in the page
  so: async () => (await fetch("https://api.example.com/lang/so")).json(), // a function: a server, at build time
  ar: { file: "lang/ar.json", lazy: true },                                // a file the browser loads when chosen
  fr: { url: "https://api.example.com/lang/fr" }                           // a server the browser asks when chosen
}}
```
- **A function** gives the dictionary (or a promise of it) and is called once. It is checked like a file. Only in `arcmoon.config.js`.
- **`{ file, lazy: true }`** is checked at build but kept out of the pages. It is written once as `assets/lang/ar.<hash>.json`. In `arcmoon dev` the language is put in the page instead.
- **`{ url }`** is not read at build, so its keys are not checked. The default language can't be a `{ url }` or lazy.
- **`setLang(code)` gives a promise.** The old language stays until the new one has loaded, and the last call wins. A failure rejects with the address and why; the language and the saved choice stay. Use `onclick.busy` on the language button to disable it while loading.

#### Components in a live loop
A row of a live `[for-each]` can be a component. Give it each live value as a prop; the component writes it into text or an attribute, and it stays live.
```js
[import = Book: "./components/Book.arcm" !]

[for-each = runtime ${ books() }$, as: "book", key: "id"]
  [Book = title: runtime ${ book.title }$, n: runtime ${ i + 1 }$ !]
[end]
```
- A component outside a loop can also write a live prop into text now (only attributes worked before).
- Computing with a live prop (`title.toUpperCase()`) is an error that says why: do the computing where the value is made.
- Not supported yet, with clear errors: a component with content, a component with its own `runtime` code, and a live `[for-each]` inside a component in a row.

#### Pages made from data
One template, one page for each item of your data, with plain `arcmoon build`.
```js
// arcmoon.config.js
import { books } from "./data/books.js";

export default {
  pages: [{
    template: "templates/Book.arcm",
    name: "book/:id",                      // writes book/somali-stories.html, book/git-tips.html ...
    paths: () => books.map((b) => ({ id: b.id, props: { book: b } }))
  }]
};
```
Inside `Book.arcm` read the data with `ArcMoon.props()`.
- `:id` is filled from the item, and `props` goes to the page. An item can give its own `name`, for a list cut into pages: `"books"`, `"books/2"`. `paths` can be `async`.
- It runs when you build a folder (`arcmoon build pages`). These pages are in `arcmoon.json`, in the sitemap and in the dev server.
- A mistake stops the build before anything is written, and says where: `pages[0].paths()[3] has no "id"`.
- `arcmoon dev` works the pages out again after a change. Data that your config imports is read again only when you save the config file or restart.

#### Rewrites, a 404 page and `arcmoon.json`
```js
// arcmoon.config.js
export default {
  rewrites: [{ from: "/u/:handle", to: "/profile.html" }],   // /u/sahra shows profile.html
  notFound: "404.html"
};
```
- `:handle` is one part of the path. A last `*` takes the rest. `to` and `notFound` must be pages of the build, or the build stops before writing anything.
- `arcmoon dev` uses both: a rewrite shows its page with 200, and an unknown path shows the 404 page with 404. Real pages and files come first.
- `arcmoon build <folder>` writes `dist/arcmoon.json` (the pages, the pages that ask for `noindex`, the rewrites and `notFound`), so a server can read it instead of keeping its own list. It is written only when `rewrites`, `notFound` or `pages` is set, and an old one is removed when you remove them.
- **`ArcMoon.params()`:** a page that a rewrite shows reads which address was opened:
  ```ini
  # rewrites: [{ from: "/read/:id", to: "/read.html" }]; read.html opened as /read/git-tips.html
  runtime ${ const { id } = ArcMoon.params(); }$      # { id: "git-tips" }
  ```
  `.html` is taken off, so `/read/git-tips` and `/read/git-tips.html` give the same `id`. It is `{}` when nothing matches.
- **`arcmoon/routes`**, for your own Node server, with the same rules and without loading the compiler:
  ```js
  import { routeOf } from "arcmoon/routes";
  routeOf(manifest, "/read/git-tips.html");   // { file: "read.html", status: 200, params: { id: "git-tips" } }
  ```
  A built page comes first, then a rewrite, then the `notFound` page (status 404). `matchRewrite`, `matchPage` and `routesFor` are exported too.
- `arcmoon check` follows `rewrites`: a link that a rewrite answers is not reported as broken.

#### `arcmoon preview`
Serve the built folder the way a host does, to check it before you deploy.
```bash
arcmoon build pages
arcmoon preview            # serves ./dist on http://localhost:4000
```
- `/about` shows `about.html`, and `/docs/` shows `docs/index.html`. Rewrites and the 404 page come from `dist/arcmoon.json`.
- No compiling and no reload: it serves what is in the folder. `--port` and `--host` work as in `arcmoon dev`.
- `arcmoon dev` and `arcmoon preview` also answer range requests (`Range: bytes=...`), so audio and video can jump around.
- New projects from `arcmoon create` get an `npm run preview` script, and both templates mention it in their README.

#### Backend proxy in `arcmoon dev` and `arcmoon preview`
Send some paths to your backend. A page can call `fetch("/api/me")` with no CORS setup.
```js
// arcmoon.config.js
export default { dev: { proxy: { "/api": "http://localhost:3000" } } };
```
- Any method works, and the answer is passed back as it is. `/api` matches `/api` and `/api/me`, not `/apiary`.
- If the backend is not running, the page gets a 502 that names it, and the terminal says it once.
- A wrong setting stops the start and names the entry.

#### `arcmoon.config.json`
Settings as plain data, with no code, so any tool can read them.
```json
{ "site": "https://example.com", "rewrites": [{ "from": "/u/:handle", "to": "/profile.html" }], "notFound": "404.html" }
```
- Used when there is no `arcmoon.config.js`. With both files, it stops and asks you to keep one.
- A mistake gets the line and column. `arcmoon dev` reads the file again when you change it.
- `pages` and `afterBuild` need a function, so they stay in `arcmoon.config.js`.

#### `publicDir`: plain files copied as they are
Files that nothing points at (`favicon.svg`, a PDF viewer's `.wasm` files) were never copied. Put them in a folder and name it:
```js
export default {
  publicDir: [
    "./public",                                                              // public/favicon.svg -> dist/favicon.svg
    { from: "node_modules/@embedpdf/snippet/dist", to: "assets/viewer", only: /\.(js|wasm)$/ }
  ]
};
```
- Same path, no hash. `to` is the folder in the site (default: the root). `only` and `skip` are tested on the path inside `from` (a RegExp, or its text in a JSON config).
- `arcmoon build <folder>` copies them and `arcmoon dev` serves them. A file that starts with a dot stays out.
- The build stops and names the problem if two folders write the same path, if a public file has the name of a page or a file the build writes, or if a folder holds `outDir` or the pages.

#### `afterBuild`: files that need code
A function in `arcmoon.config.js` that runs once after `arcmoon build <folder>`, for files that code makes (a search index, a favicon drawn by a script):
```js
export default {
  afterBuild: async ({ outDir, pages, write }) => {
    await write("search-index.json", JSON.stringify(buildIndex(books)));
  }
};
```
- `pages` has the page names that were built. `write(path, text)` writes a file in `outDir`; a path that leaves it is refused. If the function throws, the build stops with `afterBuild: <message>`.
- `arcmoon dev` runs it too, but keeps the files in memory. It gets `dev: true` there. It does not run when you build one file.

#### Short names: `@ref`, `@shared-ref` and `@raw`
A short way to write `arcm-ref`, `arcm-shared-ref` and `arcm-raw`. Both ways work and mean the same:
```ini
[button = @ref: "go"]Go[end]              # arcm-ref: "go"
[pre = @raw]<b> as written[end]            # arcm-raw: true
```
- `arcm-raw` is true or false, so it can be written without a value, and then it is true. The other two need a value: `[b = @ref]` says `@ref needs a value: a quoted name, like @ref: "name"`.
- The value type of each directive is checked and warned about (`arcm-raw: "yes"` used to be silently not raw).
- Other `@` names, like `@click` for a script library, stay ordinary properties. A near-miss of a real one (`@hid`) warns with a hint.
- `arcmoon-format` keeps the body of a `@raw` block as written (it needs this version of `arcmoon`).
- **Removed:** `arcm-syntax` (experimental in 1.2.0) is gone, because nothing used it. Writing it warns `arcm-syntax was removed: nothing used it. Delete it`.

### Improvements

#### Builds
- **Pages from one template build about twice as fast.** Inside one build the files are read and parsed once, the template is checked once, its code is compiled once, and the worker thread gets it once. The output is the same. 100 data pages from one template went from 48 s to 24 s.
- **Big sites build in less memory.** Each page is kept as HTML text as soon as it is made, and pages with the same styles are bundled once. For 343 pages the memory held fell from 543 MB to 58 MB, and esbuild's peak from 1,151 MB to 121 MB.
- **Identical CSS and JS files are written once.** Pages made from one template link to one file, so 1,000 pages write 3 asset files, not 2,001. It happens when `externalStyles` or `externalScripts` is on, and only files with exactly the same content are merged. `buildPages()` also returns `merged`, the number of files left out.
- **Template packages are checked once per build,** not once per page. On the site's 49 docs pages the check takes 1.4 s, not 13.5 s. A package that is not trusted, or has changed since you trusted it, still stops the build.

#### Files and links
- **`src` and `href` files are copied.** `[img = src: "img/logo.svg" !]` used to be left as written, and the file never reached `dist`. Now a relative path to a file that exists next to the `.arcm` file is copied to `assets` with a hash, and the attribute gets the new path (`<img src="./assets/logo-401D841E.svg">`). This covers `src` on `img`, `source`, `video`, `audio` and `track`, `poster` on `video`, and `href` on `link`. Several pages that use one file share one copy. Addresses (`http:`, `//`, `data:`), paths that start with `/` (see `publicDir`), `#`, `?`, missing files and `[a = href: ...]` links stay as written.
- **`check.ignoreLinks`:** a link to `/data/book.pdf` or `/auth/google` is no file in `dist`, so `arcmoon check` called it broken. Name the paths that a server answers: `check: { ignoreLinks: ["/data/", "/auth/"] }`. Every other broken link is still reported.
- **`arcmoon build <folder> --recursive` (or `-r`)** also builds the pages in folders inside it, like `arcmoon dev` does. `pages/admin/books.arcm` becomes `dist/admin/books.html`. Without the flag nothing changes.

#### The command line
- **Times are in seconds,** always with `s`: `8.9 s`, `0.3 s`, and `<0.1 s` for anything shorter. They showed `ms` before.
- **Colors:** the start-up lines of `arcmoon dev` and `arcmoon preview`, the dev server's `changed` and `compiled` lines, `help`, `init`, `trust` and `search` are colored. The text is the same. Set `NO_COLOR` to turn colors off. They are also off when output goes to a file or pipe, except in CI logs and on Windows, where they stay on. `show config`, `--lex`, `--parse` and `--version` stay plain.
- **Dev hint:** with `pages` set, `arcmoon dev` says once, when a `.json` or `.js` file changes, that data the config imports is loaded once, so restart `dev` to read it again.

### Fixes

- **`aria-*` with `true` and `false`:** `aria-expanded: runtime ${ open() }$` now writes `"true"` and `"false"`, on the page and live. Before, `true` wrote an empty attribute and `false` wrote nothing, which screen readers read as a different state. Other attributes are unchanged (`disabled: true` is still empty, `hidden: false` is still missing).

## 1.2.0 — 2026-12-04 — ArcMoon-Zenith

### New features

#### `arcmoon create`
Start a project from a template: `starter` or `site`.
```bash
npx arcmoon create my-site
```
- Asks questions in a terminal only. In CI, pass the folder or `--yes`.
- Runs `npm install` only with `--install`, and `git init` only with `--git`.

#### `arcmoon check`
Find broken links, missing files and other mistakes in a built site, or in your `.arcm` files with `--source`. Runs no code.
```bash
arcmoon check
arcmoon check --source pages
```
- Exit code 1 on errors. `--strict` also for warnings. `--ignore <rule>` skips a rule.

#### `.arcm` packages on npm
A package adds `arcmoon` to its `package.json`, and its files import by name:
```json
{ "name": "arci-icons-tabler", "arcmoon": { "dir": "icons" } }
```
```lua
[import = Home: "arci-icons-tabler/outline/home.arcm" !]
```
- Existing imports don't change. `arcmoon trust` still applies.

#### `arcmoon search` and `arcmoon packages`
Find icons and components in installed packages.
```bash
arcmoon search outline copy
```
- Shows the import line and whether the package is trusted. Reads file names only.

#### `arcmoon build --offline` and `--refresh`
Build-time `fetch` results are saved in `.arcmoon/cache/`.
- `--offline` uses only saved copies. `--refresh` fetches again.
- If the network fails, a normal build uses the saved copy and warns.
- Requests with headers like `Authorization` are never saved.

#### `site`: `sitemap.xml` and `robots.txt`
```js
export default { site: "https://example.com" };
```
- `arcmoon build <folder>` writes both files. Files you wrote yourself are kept.

#### `arcmoon trust --pending`
Review blocked templates one by one. In CI it trusts nothing.

#### `arcmoon dev`
Serve pages with live reload.
```bash
arcmoon dev pages --port 4000
```
- Errors show on the page with the source lines, and an overlay shows errors from the page's code.
- `host=true` opens it to your network.

#### `arcmoon repl`
Type ArcMoon code, see the HTML. `.help` lists the commands.

#### `arcmoon/utils`
Small browser helpers: `copyText`, `delay`, `limit`, `onKey`, `onClickOutside`, `onFrame`, `onScroll`, `lockScroll`, `lockFocus`, `scrollTo`, `fitCanvas`, `canvasPointer`.
```js
runtime ${
  import { onKey } from "arcmoon/utils";
  onKey("mod+k", () => search.focus(), { prevent: true });
}$
```

#### `autoTrust: "no-code"`
Off by default. Packages with an empty protector report build without `arcmoon trust`.

### Improvements
- `arcmoon trust <dir>` on a big package: 110 s → 2 s.
- Builds with a big package: 3.4 s → 1.0 s.
- `arcmoon audit <dir>` analyzes a package once.
- `compile()` reuses a page's bundled runtime code: 5 ms instead of 220 ms.

### Fixes
- `arcmoon trust ../folder` for templates outside the project asked again after every build.
- A component used on several pages was copied into every page's JavaScript. It is now shared.
- An inline arrow in an event prop could take another file's live value as the click handler.
- A package the protector couldn't fully read no longer shows "(no code)".
- Browser build: `path`, `fs` and `url` now behave like Node's, or say they are not available.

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
