# {{title}}

A small multi-page [ArcMoon](https://github.com/Adam-Elmi/ArcMoon) site.

```bash
npm install        # once
npm run dev        # http://localhost:3000, reloads when you save
npm run build      # writes the site to dist/ (with sitemap.xml and robots.txt when "site" is set)
npm run preview    # serves dist/ like a host does (http://localhost:4000), to check it before you deploy
npm run check      # builds, then looks for broken links and other mistakes
```

- `pages/` has one `.arcm` file for each page: `index`, `about`, `contact`. Add a file to add a page.
- `src/layouts/Layout.arcm` is the frame every page uses: the head, the menu and the footer.
- The name of the site is the `siteName` default at the top of the layout. Change it there, and every page follows.
- `arcmoon.config.js` is the settings file. Set `site` to your public address to get `sitemap.xml` and `robots.txt`.
