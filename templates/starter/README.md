# {{title}}

A small [ArcMoon](https://github.com/Adam-Elmi/ArcMoon) site.

```bash
npm install        # once
npm run dev        # http://localhost:3000, reloads when you save
npm run build      # writes the site to dist/
npm run preview    # serves dist/ like a host does (http://localhost:4000), to check it before you deploy
npm run check      # builds, then looks for broken links and other mistakes
```

- `pages/index.arcm` is the page.
- `src/components/Card.arcm` is a component the page uses.
- The name of the site is the `siteName` line at the top of `pages/index.arcm`.
- `arcmoon.config.js` is the settings file.
