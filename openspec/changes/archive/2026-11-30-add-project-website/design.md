# Design

Written after the site was built and deployed (2026-11-30), to record the decisions as they were made. See `proposal.md` for why and what, and `specs/project-website/spec.md` for the requirements.

## Context

- The repo had no site and no `.github/workflows/pages.yml`. CI (`ci.yml`) runs `npm test` on Linux, macOS and Windows for every pull request.
- The maintainer's other plugin, `tabby-bell-indicator`, already has a site styled like dariomarcelino.com. Its `site/style.css` and header are the starting point here.
- The README is the reference documentation, and `docs/demo.gif` is already in the repo for it.
- The site has two pages and a 404 page, and no plans for a blog or generated reference pages.

## Goals / Non-Goals

**Goals:**
- Nothing to install to build the site: no `npm ci`, no generator.
- One copy of each thing: the GIF stays in `docs/`, and each FAQ is written once and used for both the visible page and its JSON-LD.
- Mistakes that would ship a broken page fail the build, and so fail CI on the pull request.

**Non-Goals:**
- A theme or layout of its own: it follows dariomarcelino.com.
- Rendering the README or `docs/` into the site.
- Previews of pull requests.

## Decisions

### D1. Hand-written HTML and a small Node build script
Page bodies are HTML files in `site/content/`, the layout is `site/template.html`, and `site/pages.mjs` lists each page with its title, description, JSON-LD and FAQ. `site/build.mjs` (Node standard library only) fills the template, copies the assets and writes `sitemap.xml` and `robots.txt` into `_site/`.

*Alternatives:* a static site generator (Hugo, Jekyll, Eleventy, Astro). Each adds a toolchain or dependencies for two pages, and the copy needs careful wording more than templating. GitHub Pages' built-in Jekyll would also process the repo's other Markdown files.

### D2. A copy of the stylesheet, avatar and favicon from dariomarcelino.com
`site/style.css` is `tabby-bell-indicator`'s copy, with a header comment saying where it comes from, plus the few rules this site needs (lede, buttons, the demo figure, a scrolling table, FAQ headings, `aria-current` in the nav, a nav that wraps). The avatar and favicon are loaded from dariomarcelino.com, and the header avatar links there.

*Alternative:* linking dariomarcelino.com's stylesheet directly. A change there could then break this site without anyone noticing. The cost of the copy is that it doesn't follow later changes to dariomarcelino.com.

### D3. The GIF is copied from `docs/demo.gif` at build time
The build copies it to `/demo.gif`, and the workflow runs when it changes. The README and the site always show the same GIF, and the repo holds one copy. `site/og-image.png` is one frame of it, stored separately because social previews need a still image.

### D4. Page data in one place, FAQs rendered twice from it
Each page's FAQ is a list of question and answer (HTML) in `pages.mjs`. The build renders it into the page where the content has `{{faq}}`, and turns the same list into `FAQPage` JSON-LD, with the HTML stripped. The build fails if a page has a FAQ but no `{{faq}}`, or the other way round. `<` is escaped in the JSON-LD so no text can end its `<script>` element.

### D5. The build checks its own output
After writing the pages, the build checks every `href` and `src` that points into the site: the file must exist (a folder only counts through its `index.html`) and a `#fragment` must be an `id` on the target page. It also fails on an empty or repeated `id`. On failure it deletes the output, so a broken site can't be deployed by mistake.

The build deletes its output folder first, so it refuses a folder that is the repo or above it, or that isn't empty and holds no earlier build (no `sitemap.xml`).

`test/site.test.mts` builds the site into a temporary folder and checks the spec's requirements on the result. It runs in the existing CI, so pull requests check the site without a workflow of their own.

### D6. Deployed by GitHub Actions, not from a branch
`pages.yml` builds on pushes to `main` that touch `site/`, `docs/demo.gif` or the workflow (or by hand), uploads `_site/` with `actions/upload-pages-artifact`, and deploys it with `actions/deploy-pages`. Pages is set to "GitHub Actions" as its source, with the custom domain set in the repo's settings, so no `CNAME` file is needed.

As in `release.yml`: actions pinned to commit SHAs, `permissions: {}` at the top with each job given only what it needs (`contents: read` to build; `pages: write` and `id-token: write` to deploy), `persist-credentials: false`, no npm cache. One `pages` concurrency group covers the whole workflow and doesn't cancel, so an older build can't deploy after a newer one.

*Alternatives:* a `gh-pages` branch (built files committed to the repo, and a token that can push) or serving `/docs` from `main` (Jekyll, and the site would sit next to the docs it doesn't render).

### D7. No JavaScript, root-relative links
The pages have no scripts other than JSON-LD and no inline event handlers, as on dariomarcelino.com; light and dark mode follow `prefers-color-scheme`. Links between pages start with `/`, which matches the live site's URLs but means a local preview needs a web server (`python3 -m http.server -d _site`), as AGENTS.md says.

## Risks / Trade-offs

- [Facts on the site drift from the README when the plugin changes] → AGENTS.md lists the site among the places to update with user-visible behaviour, and `test/site.test.mts` checks key facts (limits, upload folder, server tools, cleanup age) against the README.
- [The how-to page describes how Claude Code and Codex handle pasted images, which can change upstream] → It describes what the plugin does (types the uploaded path) more than the tools' internals; re-check it when either tool changes how it accepts images.
- [The avatar and favicon depend on dariomarcelino.com] → They are decoration; the page works without them, and the avatar has a size so the layout doesn't move.
- [The footer year is the year of the last build] → It can be a year behind if the site doesn't change for a year. Kept, as on dariomarcelino.com.
- [The stylesheet copy diverges from dariomarcelino.com] → Accepted (D2); the header comment says where it came from.

## Migration Plan

Merging to `main` runs the first deploy. After it: enforce HTTPS once GitHub has issued the certificate, check that `http://` redirects, and set the repo's homepage URL (task 2.3). To roll back, revert the change on `main` and run the workflow, or unpublish the site in the repo's Pages settings. The plugin and its npm package are unaffected either way.
