## Why

The plugin has no web page of its own. Its only public pages are the GitHub README (long reference material) and the npm listing. People who search for how to paste a screenshot into Claude Code or Codex running on a server over SSH, or how to upload a file from Tabby, have nothing to land on that answers the question in a few lines and shows how to install the plugin. The maintainer's other plugin already has a page at `tabby-bell-indicator.dariomarcelino.com`; this change gives this plugin a matching one at `tabby-drop-n-paste.dariomarcelino.com`.

## What Changes

- **New static site in `site/`**, hand-written, built by `npm run site` (a Node script with no dependencies) into `_site/`:
  - `/`: the landing page. What the plugin does, the demo GIF (`docs/demo.gif`, copied in at build time, not stored twice), how to install it, how it works, what the server needs, where it works, limits and privacy, a short FAQ, and links to the README sections for settings, the terminal-folder setup guide and troubleshooting.
  - `/paste-images-claude-code-ssh/`: a how-to page. Why a copied screenshot doesn't reach Claude Code or Codex on a server, the usual workarounds, how to do it in Tabby with this plugin, and a FAQ.
  - `404.html`, `sitemap.xml`, `robots.txt`.
- **Looks like dariomarcelino.com**: the stylesheet and header are the ones `tabby-bell-indicator` adapted from it (avatar linking to dariomarcelino.com, light and dark mode, no JavaScript). Pages carry a title, description, canonical URL, Open Graph tags and JSON-LD (`SoftwareApplication` on `/`, `FAQPage` built from the same data as each visible FAQ).
- **Build checks**: the build fails, naming the link, if a page links to a file or `#fragment` the site doesn't have.
- **Deploy**: a new `.github/workflows/pages.yml` builds the site and deploys it to GitHub Pages on pushes to `main` that touch the site or the GIF, and by hand. Pull requests don't deploy. Pages is set to deploy from Actions with the custom domain.
- **Docs**: README links to the site; AGENTS.md lists `npm run site` and adds the site to the places that document user-visible behaviour.

Out of scope: rendering the README into the site (it stays on GitHub and is linked), analytics, a blog, changes to the plugin, the npm `homepage` field (it changes with the next release).

## Capabilities

### New Capabilities
- `project-website`: the plugin's public site: its pages, where its content comes from, how it looks, its checks, and when and where it is deployed.

### Modified Capabilities
None.

## Impact

- New `site/` (template, stylesheet, page content, build script, social image), `.github/workflows/pages.yml`, `test/site.test.mts`.
- `package.json`: a `site` script. `files` is unchanged, so the npm package is unchanged (`npm run check:package`).
- `.gitignore`: `_site/`.
- `README.md`, `AGENTS.md`: a link and the site's command and rules.
- Outside the repo: a DNS record for `tabby-drop-n-paste.dariomarcelino.com`, GitHub Pages enabled (Actions, custom domain, HTTPS), and the repo's homepage URL.
- No new dependencies.
