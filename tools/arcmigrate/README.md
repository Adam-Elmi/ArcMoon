# ArcMigrate

Convert an HTML project into ArcMoon files while keeping its existing assets.

## Install

```sh
npm install -g arcmigrate
```

## Migrate a project

```sh
arcmigrate ./old-site ./arcmoon-site
```

- `.html` and `.htm` files become `.arcm` files with the same relative paths.
- Other files, including CSS, JavaScript, images, and fonts, are copied unchanged.
- Inline `<style>` and `<script>` content is kept as it is.
- HTML comments become `### … ###` comments, in the same place. A build leaves them out of the page unless `removeComments` is `false`. Conditional comments (`<!--[if IE]>`) stay as raw HTML.
- Folders named `node_modules` and folders that start with a dot (like `.git`) are skipped.

For example, `old-site/index.html` becomes `arcmoon-site/index.arcm`, and `old-site/assets/site.css` is copied to `arcmoon-site/assets/site.css`.

## Options

| Option | What it does |
| --- | --- |
| `--dry-run` | List what would be converted and copied. Writes nothing. |
| `--force` | Write into an output folder that already has files. Without it, the command stops. |
| `--include <name>` | Also copy a skipped folder, like `node_modules`. Repeat it for more. |
| `-v`, `--version` | Print the version. |
| `-h`, `--help` | Print the help. |

The output folder must be outside the input folder.

## Warnings

A page with no `<!doctype html>` is converted with `<html>`, `<head>` and `<body>` added, and the warning says so. Other broken HTML is parsed the way a browser would, and each page that needed it gets a warning with the parser's reason.

ArcMigrate converts HTML structure. It does not redesign pages or translate framework templates.

## Exit codes

`0` done, `1` an error (a folder is missing, the output has files, two pages would become the same file), `2` the command was used wrongly.
