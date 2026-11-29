# Proposal

## Why

Tabby's plugin manager (Settings → Plugins) only lists plugins that are on npm. tabby-drop-n-paste has never been published, so today the only way to install it is to build it and copy or link it into Tabby's plugin folder by hand. Nothing checks pull requests either: typecheck and tests only run when someone runs them locally, and never on Windows or macOS, although the plugin must work on both.

## What Changes

- Add a CI workflow (`.github/workflows/ci.yml`) that runs typecheck, tests, build and a package-contents check on Linux, macOS and Windows for every pull request and every push to `main`.
- Add a release workflow (`.github/workflows/release.yml`) that, when a tag `vX.Y.Z` is pushed, checks that the tag matches `package.json`, runs the same checks, packs the package, checks its contents, publishes exactly that tarball to npm with provenance, and creates a GitHub Release with generated notes.
- Publish the first version as **0.1.0** (the version `package.json` already has), bootstrapped with a short-lived npm token. Releases after 0.1.0 use npm trusted publishing, with no stored token.
- Add `repository`, `homepage` and `bugs` to `package.json`, so the npm page links back to GitHub and npm accepts provenance.
- Narrow the published files to what Tabby needs and the licences require: `dist/index.js`, `dist/THIRD-PARTY-LICENSES.txt`, `README.md`, `LICENSE`, `package.json`. Source maps and `.d.ts` files are no longer shipped, and `typings` is removed.
- Make `package.json` the only place the version is written: the bundle gets it at build time instead of from the hand-kept `VERSION` constant in `src/log.ts`, so `npm version patch` is all a release needs.
- Add Dependabot updates for the GitHub Actions used by the workflows.
- **README**: replace the manual install with installing from Tabby → Settings → Plugins (search `drop-n-paste`). Keep a shorter "Install from source" for development, which links the repo the way `AGENTS.md` describes.
- Add `docs/RELEASING.md` for the maintainer (one-time setup, first release, each release, recovery) and `docs/TESTING.md` to record the install test in a running Tabby.

Out of scope: a project website (the reference plugin has one), publishing to any registry other than npm, and changes to the plugin's behaviour.

## Capabilities

### New Capabilities
- `plugin-release`: how the plugin is checked, packaged and published to npm, so Tabby's plugin manager can list and install it and every published version can be traced to its commit.

### Modified Capabilities
None. No paste, drop or settings behaviour changes.

## Impact

- New: `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/dependabot.yml`, `scripts/check-package.mjs`, `docs/RELEASING.md`, `docs/TESTING.md`.
- Changed: `package.json` (metadata, `files`, `typings`, a `check:package` script), `webpack.config.js` (injects the version), `src/log.ts` (reads the injected version), `README.md` (Install, Development), `AGENTS.md` (version rule, release pointer), tests for the version line.
- GitHub settings (by the maintainer, or by Claude after confirmation): an `npm` environment limited to `v*` tags. The `v*` tag ruleset already exists.
- npm (by the maintainer only): the `tabby-drop-n-paste` package, a short-lived bootstrap token, then trusted publishing.
- CI runs the tests on Windows and macOS for the first time; tests that turn out to depend on the developer's machine are fixed in this change.
