# AGENTS.md

This repo is `tabby-drop-n-paste`, a Tabby plugin: an Angular module that Tabby loads at runtime. It uploads pasted or dropped files, folders and screenshots to the SSH host and types their remote paths. What it does, how to set it up and how the source is laid out are in `README.md` (see "Development").
Upstream: https://github.com/Eugeny/tabby. Its docs are thin, so for APIs read its source (tabby-core, tabby-terminal, tabby-ssh, …) or the typings in `node_modules/tabby-*`.

## Commands
- Install: `npm ci` (`.npmrc` sets `legacy-peer-deps`)
- Build: `npm run build` (webpack → `dist/index.js` and `dist/THIRD-PARTY-LICENSES.txt`)
- Watch: `npm run watch`
- Test: `npm test`. This builds first, then runs `node --test "test/*.test.mts"` against `dist/index.js`. Needs Node ≥ 22.18. Coverage: `npm run test:coverage`
- Typecheck: `npm run typecheck` (`src/` and `test/`)
- Run in Tabby: link the repo into Tabby's user plugins folder as `plugins/node_modules/tabby-drop-n-paste`, then restart Tabby after each build.
  - macOS: `~/Library/Application Support/tabby/plugins/node_modules/` (`ln -s "$PWD" …`)
  - Linux: `~/.config/tabby/plugins/node_modules/` (`ln -s "$PWD" …`)
  - Windows: `%APPDATA%\tabby\plugins\node_modules\` (`New-Item -ItemType Junction`)
  - Remove any installed copy of the plugin, or of its old name `tabby-paste-plus`, first. Otherwise every paste is handled twice.
- Check that it loaded: `~/.tabby-drop-n-paste.log` gets a `loaded v<version>` line, and the first terminal tab shows a "tabby-drop-n-paste … is active" notification.
- Check the package: `npm run check:package` (after a build). It fails unless `npm pack` would ship exactly `package.json`, `README.md`, `LICENSE`, `dist/index.js` and `dist/THIRD-PARTY-LICENSES.txt`.
- Website: `npm run site` builds `site/` into `_site/` (open `_site/index.html` through a local web server, e.g. `python3 -m http.server -d _site`, since links start with `/`). `.github/workflows/pages.yml` deploys it to `tabby-drop-n-paste.dariomarcelino.com` on pushes to `main` that touch `site/` or `docs/demo.gif`. Pages and their FAQs are listed in `site/pages.mjs`, bodies are in `site/content/`. The demo GIF is copied from `docs/demo.gif` at build time; don't add a second copy. The build fails on a broken internal link or `#fragment`, or a duplicate `id`, and refuses an output folder that holds anything but an earlier build.
- Release: push a tag `vX.Y.Z` (`npm version patch` + `git push --follow-tags`); `.github/workflows/release.yml` publishes to npm. CI (`.github/workflows/ci.yml`) runs typecheck, tests and the package check on Linux, macOS and Windows. Steps and recovery: `docs/RELEASING.md`.
- Don't use `TABBY_PLUGINS`. Tabby splits it on `:`, which breaks Windows drive paths. Pointing it at a shared parent folder also loads every `tabby-*` checkout in that folder.

## Rules
- Everything matched by `EXTERNAL_PATTERNS` in `webpack.config.js` (`@angular/*`, `@ng-bootstrap/*`, `rxjs`, `tabby-*`, `electron`, `@electron/*`) comes from Tabby at runtime. Never bundle it, and list these packages in devDependencies only. Anything else you import gets bundled. The build then adds its licence to `dist/THIRD-PARTY-LICENSES.txt`, so only add a dependency with a permissive licence, and update the License section of `README.md`.
- Not every built-in Tabby plugin is shared with third-party plugins. tabby-core, tabby-terminal and tabby-settings are. tabby-ssh is not: a plain `require('tabby-ssh')` gets a second, unconnected copy or fails, so never import it. Use the tab's members instead.
- Use Tabby's public providers (`ConfigProvider`, `TerminalDecorator`, `SettingsTabProvider`, …), registered with `multi: true` in the `NgModule` in `src/index.ts`. Any Tabby or Electron member that Tabby's typings don't describe (e.g. `sshSession`, `openSessionChannel`) must be declared in `src/types.ts`, and feature-detected before use (as in `src/transport.ts`), so a Tabby update degrades to the normal paste instead of throwing.
- Angular (15) and RxJS (7) must match the Tabby release we target. Check upstream before upgrading either, or the `tabby-*` devDependencies.
- Config defaults live in `DropNPasteConfigProvider` (`src/settings.ts`, under `dropNPaste`). Code reads settings through `currentSettings()`, which falls back to the defaults for unknown values. Don't scatter fallbacks through the code.
- Keep the `tabby-` package name prefix, the `tabby-plugin` keyword and the `author` field in `package.json`. Tabby silently skips a plugin without `author`.
- On the client, the plugin must work on every OS Tabby runs on (Windows, macOS, Linux). Don't assume a POSIX shell, path separator or locally installed tool there. On the host it may assume only POSIX `sh`, `tar`, `mkdir`, `date`, `chmod`, `find`, `mv` and `id`. Adding a host requirement is a user-visible change. Quote anything sent to a shell with `src/quote.ts`.
- When a paste or drop can't be handled, fall back to Tabby's normal paste or drop and show a notification. Never lose the user's input, and never break the terminal (e.g. because of logging).
- Planned work goes through OpenSpec: `openspec/changes/`, using the `openspec-*` skills in `.agents/skills/`. Tick off tasks in the change's `tasks.md` as you finish them. The specs in `openspec/specs/` describe current behaviour.
- User-visible behaviour, settings and notification texts are documented in `README.md` and `docs/terminal-folder-setup.md`, and summarised on the website (`site/content/`, `site/pages.mjs`). Update them in the same change as the code.
- Public repo: no secrets, tokens, hostnames, internal URLs or personal paths in code, test fixtures, docs or commit messages.
- Don't bump the version or publish to npm unless asked. The version is written only in `package.json`; webpack passes it to the bundle.
- Never claim more than is true.

## Done means
`npm run typecheck` and `npm test` pass (this also builds), and the build shows no new warnings. New behaviour comes with tests in `test/*.test.mts`. These load the built bundle through `test/helpers/load-plugin.mts`, with Angular, Tabby and Electron replaced by `test/helpers/stubs/`, and use the fakes in `test/helpers/fakes.mts` and `test/helpers/fake-ssh.cts` instead of a running Tabby or a real SSH host.
State whether you tested the change in a running Tabby. If you did, record the results in `docs/TESTING.md`. If you couldn't, say so.
