# arcmoon-format

Formats ArcMoon `.arcm` files, like Prettier. The page stays the same; only the source layout changes.

```sh
npm install --save-dev arcmoon-format
npx arcmoon-format --write .
```

## In code

```js
import { format } from "arcmoon-format";

const text = await format(source, { tabWidth: 2 });
```

In a browser, `arcmoon-format` loads one file (`arcmoon-format/browser`, about 830 kB) that formats the markup and the JS and CSS blocks, like in Node.

## Commands

```sh
arcmoon-format page.arcm     # print the result
arcmoon-format --write src   # format a folder
arcmoon-format --check src   # list unformatted files, exit 1 if any
arcmoon-format --stdin --stdin-filepath page.arcm < page.arcm
```

Exit codes: `0` fine, `1` `--check` found files, `2` error. Folders skip `node_modules`, `dist` and dot-folders.

## Options

Put them in `.arcmoon-format.json` (found in the file's folder or above). Every key is optional:

```json
{ "tabWidth": 4, "printWidth": 80, "endTag": "named" }
```

| Option | Default | Meaning |
| --- | --- | --- |
| `tabWidth` | `2` | Spaces per indent |
| `useTabs` | `false` | Indent with tabs |
| `printWidth` | `100` | Line width for tags and text |
| `endTag` | `"keep"` | `"named"`: `[end:p]` everywhere. `"short"`: `[end]` everywhere |
| `textLayout` | `"inline"` | `"block"`: text of block tags (`p`, `div`, `li`…) moves onto its own lines |
| `textFill` | `false` | `true`: join text lines, then wrap them again |
| `blockTags` | `[]` | Your components that render a block, like `["Text"]` |
| `js`, `css` | `{}` | Prettier options for `${ }$` and `[style]`, or `false` to skip |

## Ignore

```ini
# arcmoon-format-ignore
[table]…[end]
```

Skips the next element or code block. A first line `# arcmoon-format-ignore-file` skips the file.

## API

```js
import { format } from "arcmoon-format";

const text = await format(source, { tabWidth: 2 });
```

Config files: `resolveConfig(filepath)` from `arcmoon-format/node`.
