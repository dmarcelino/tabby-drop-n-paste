## 1. Site

- [x] 1.1 Add `site/template.html` and `site/style.css`, adapted from `tabby-bell-indicator`'s (itself adapted from dariomarcelino.com), with the `aria-current` nav rule, a nav that wraps on narrow screens, and the few landing-page styles (call to action, figure, FAQ).
- [x] 1.2 Add `site/pages.mjs` (page list, metadata, FAQ data, JSON-LD) and the page bodies in `site/content/`: landing page, how-to page and 404 page. Base every statement about the plugin on `README.md`.
- [x] 1.3 Add `site/build.mjs` and the `site` script in `package.json`: render the pages, copy `docs/demo.gif`, the stylesheet and the social image, write `sitemap.xml` and `robots.txt`, check internal links and fragments, and remove the output on failure. Add `_site/` to `.gitignore`.
- [x] 1.4 Add `test/site.test.mts`, one test per requirement of the `project-website` spec that can be checked on the built files, including a broken link failing the build. Verify with `npm test` and `npm run typecheck`.

## 2. Deploy

- [x] 2.1 Add `.github/workflows/pages.yml`: build on pushes to `main` that touch the site, the GIF or the workflow, and on `workflow_dispatch`; upload and deploy with the actions pinned the same way as `ci.yml`.
- [x] 2.2 Outside the repo: point the domain's DNS at GitHub Pages, enable Pages with GitHub Actions as the source and the custom domain.
- [x] 2.3 After the first deploy: enforce HTTPS, check the HTTP redirect, and set the repo's homepage URL to the site.

## 3. Docs

- [x] 3.1 README: link to the site near the top. AGENTS.md: `npm run site`, the site's place among the docs that must match user-visible behaviour, and that the GIF is copied, not duplicated.
- [x] 3.2 `npm run check:package` still passes (the package is unchanged).

## 4. Manual checks

- [x] 4.1 Open the built site in a browser at desktop and 360px width, light and dark: layout, navigation, links, GIF, no sideways scroll. Record what was checked here.

## Manual check notes

- 2026-11-30, task 2.2: DNS record added and resolving; Pages enabled with GitHub Actions as the source and the custom domain set. HTTPS can only be enforced once GitHub has issued the certificate, after the first deploy (task 2.3).
- 2026-11-30, task 4.1: built with `npm run site`, served with `python3 -m http.server`, and screenshotted in headless Chrome: both pages at 1280px in light mode, the how-to page in dark mode, and both pages at 360px in light and dark mode (in a 360px iframe, because headless Chrome won't make a window that narrow). Checked: header and nav (wraps onto two lines at 360px, current page underlined), the GIF and its caption, the table, code wrapping, FAQ, footer. No sideways scroll at 360px. Links: checked by the build. Not checked: a real phone, keyboard-only navigation, a screen reader.
- 2026-11-30, task 2.3: first deploy (merge of #6) succeeded; HTTPS enforced, `http://` answers 301 to `https://`, and the repo's homepage URL is the site. Live checks: both pages, the GIF, `og-image.png`, `style.css`, `sitemap.xml` and `robots.txt` answer 200, and an unknown path answers 404 with the site's 404 page.
