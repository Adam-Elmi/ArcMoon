<p align="center">
  <img src="assets/arcmoon-new-logo.svg" alt="ArcMoon logo" width="120">
</p>

<h1 align="center">ArcMoon</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/arcmoon"><img src="https://img.shields.io/npm/v/arcmoon?color=8b5cf6&label=npm" alt="npm version"></a>
  <a href="https://adam-elmi.github.io/ArcMoon-Site/docs/"><img src="https://img.shields.io/badge/docs-read-14b8a6" alt="Documentation"></a>
  <a href="https://adam-elmi.github.io/ArcMoon-Site/playground.html"><img src="https://img.shields.io/badge/playground-try%20it-f59e0b" alt="Try it in the playground"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.12-339933?logo=node.js&logoColor=white" alt="Node.js 22.12 or newer">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3b82f6" alt="MIT license"></a>
</p>

## What is ArcMoon?

ArcMoon is a template language for web pages. You write `.arcm` files, and ArcMoon compiles them to plain HTML. A page ships no JavaScript and no CSS unless you write some.

JavaScript runs in two places:

- **`${ }$` runs once, when you build.** Only what you print ends up in the page, so keys and database queries stay in your build.
- **`runtime ${ }$` runs in the visitor's browser.**

```ini
# Build time: runs once when you build. Only what you print ends up in the page.
${ const title = "Hello ArcMoon"; }$

# Browser: runs on the visitor's device.
runtime ${
  import { signal } from "arcmoon/reactive";
  const count = signal(0);
}$

[h1]${ title }$[end]
[button = onclick: runtime ${ () => count(count() + 1) }$]Clicked runtime ${ count() }$ times[end]
```

`count` is a signal. Clicking the button changes it, and the text updates by itself.

## What you can do with it

- **Components** with props, slots and styles that stay inside the component.

  ```ini
  # src/components/Card.arcm
  ${ const { title } = ArcMoon.props(); }$

  [div = class: "card"]
    [h2]${ title }$[end]
    [slot!]
  [end]

  [style]
    .card { border: 1px solid #ddd; padding: 1rem; }
  [end]
  ```

  ```ini
  # pages/card.arcm
  [import = Card: "@/components/Card.arcm" !]

  [Card = title: "Hello"]Any text you put here goes where the slot is.[end:Card]
  ```

- **Live values:** signals update text, attributes and lists in the browser.

  ```ini
  runtime ${
    import { signal } from "arcmoon/reactive";
    const todos = signal(["Learn ArcMoon"]);
  }$

  [ul]
    [for-each = runtime ${ todos() }$, as: "todo"]
      [li]runtime ${ todo }$[end]
    [end:for-each]
  [end]
  [button = onclick: runtime ${ () => todos([...todos(), "Build something"]) }$]Add[end]
  ```

- **Less JavaScript for common UI work,** written on the element: `onkeydown.enter`, `onclick.outside`, `@bind`, `@hide`, `@copy`, `@drop`, `@print` and more.

  ```ini
  runtime ${
    import { signal } from "arcmoon/reactive";
    const name = signal("");
  }$

  [input = @bind: runtime ${ name }$, onkeydown.escape: runtime ${ () => name("") }$ !]
  [p]Hello runtime ${ name() || "stranger" }$[end]
  [button = @copy: "npm i arcmoon"]Copy[end]
  ```

  The input and `name` follow each other, Escape clears the box, and the button copies its text. You write no event code.

- **Translation:** show your site in more than one language. You write the texts once for each language, mark the elements with `@translate`, and the visitor can switch. The page remembers the choice.

  **1. Name your languages** in `arcmoon.config.js`:

  ```js
  export default {
    i18n: { default: "en", languages: { en: "lang/en.json", zh: "lang/zh.json" } }
  };
  ```

  **2. Write the texts**, one JSON file for each language, with the same keys:

  ```json
  { "title": "Books", "hello": "Welcome" }
  ```

  ```json
  { "title": "书籍", "hello": "欢迎" }
  ```

  These are `lang/en.json` and `lang/zh.json`.

  **3. Use the keys** in a page:

  ```ini
  runtime ${ import { setLang } from "arcmoon/i18n"; }$

  [h1 = @translate: "title"][end]
  [p = @translate: "hello"][end]
  [button = onclick: runtime ${ () => setLang("en") }$]English[end]
  [button = onclick: runtime ${ () => setLang("zh") }$]中文[end]
  ```

  The page is built in English, so the text is already in the HTML. A click on "中文" changes the heading and the paragraph, and the visitor gets Chinese next time too. `@translate` works on attributes as well: `placeholder.translate: "search"`.

  A page with Chinese text needs `[meta = charset: "utf-8" !]` in its `[head]`, so browsers show it right. ArcMoon warns when it is missing.

- **Sites from data:** one template, one page for each item. Rewrites and a 404 page are in the config too.

  ```js
  // arcmoon.config.js
  const books = [
    { id: "git-basics", title: "Git Basics" },
    { id: "css-tips", title: "CSS Tips" }
  ];

  export default {
    pages: [{
      template: "templates/Book.arcm",
      name: "book/:id",          // writes book/git-basics.html and book/css-tips.html
      paths: () => books.map((b) => ({ id: b.id, props: { book: b } }))
    }]
  };
  ```

  ```ini
  # templates/Book.arcm
  ${ const { book } = ArcMoon.props(); }$

  [h1]${ book.title }$[end]
  ```

  The data can come from anywhere your config can import: a file, a database query, an API.

- **Tools:** `arcmoon dev` (reloads when you save, and can send some paths to your backend), `arcmoon preview`, and `arcmoon check` for broken links.

  ```bash
  arcmoon dev              # reloads when you save
  arcmoon preview          # serves dist/ the way a host does
  arcmoon check dist       # finds broken links
  ```

## Install

You need [Node.js](https://nodejs.org) 22.12 or newer.

```bash
npm install -g arcmoon
arcm -v                    # prints the version
```

`arcm` is the short name for `arcmoon`. To keep ArcMoon inside one project instead, run `npm install arcmoon` there and use `npx arcm`.

## Start a project

```bash
arcmoon create my-site     # asks a few questions; templates: starter and site
cd my-site
npm install
npm run dev                # http://localhost:3000, reloads when you save
npm run build              # writes the site to dist/
npm run preview            # serves dist/ the way a host does, to check it before you deploy
```

## Learn more

- [Documentation](https://adam-elmi.github.io/ArcMoon-Site/docs/)
- [Playground](https://adam-elmi.github.io/ArcMoon-Site/playground.html): try ArcMoon without installing anything
- [Changelog](CHANGELOG.md): what changed in each version

## License

MIT © Adam Elmi
