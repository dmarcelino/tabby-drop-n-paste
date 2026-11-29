# Design

## Context

The reference is `dmarcelino/tabby-bell-indicator`, which went through the same change on 2026-11-26 (its archived `add-npm-release-pipeline` and its `doc/RELEASING.md`): its 0.1.0 was published by a tag-triggered workflow with a bootstrap token and installed from Tabby's plugin list on Windows. This design follows it, and only notes where this repo differs.

State of this repo (checked 2026-11-29):
- No `.github/` folder. The repo is public. GitHub already has a `Main branch` ruleset (no deletion, no force push; no required checks) and a `Release tags` ruleset on `refs/tags/v*` (no update, no deletion, admin bypass). There are no environments and no tags.
- `npm view tabby-drop-n-paste` returns 404: the name is free. (The old name `tabby-paste-plus` was never published either.)
- `package.json` already has version `0.1.0`, the `tabby-plugin` keyword, `author`, `main: dist/index.js` and `prepublishOnly: npm run typecheck && npm test` (`npm test` builds first). It has no `repository`, `homepage` or `bugs`. `files` is `[dist, README.md, LICENSE]`, and `typings` points at `dist/index.d.ts`.
- `npm pack --dry-run` today ships 24 files, 906 kB unpacked: `dist/index.js` (356 kB), `dist/index.js.map` (489 kB), `dist/THIRD-PARTY-LICENSES.txt`, and 18 `.d.ts` files.
- The version is written twice: `package.json` and `VERSION` in `src/log.ts` (used for the `loaded v…` log line and the "is active" notification).
- Tests run with `node --test` against the built bundle, need Node ≥ 22.18, and already skip the POSIX-only cases on Windows (`process.platform === 'win32'`). They have never run on Windows or macOS in CI. `test/module.test.mts` already asserts the bundle contains no `@angular`, `rxjs` or `tabby-` modules.
- How Tabby finds plugins and npm trusted publishing work is in the reference design's Context; nothing in this repo changes that. Tabby lists the plugin as `drop-n-paste` (it strips the `tabby-` prefix).

## Goals / Non-Goals

**Goals:**
- Same release shape as the reference, so both plugins are released the same way.
- Packaging mistakes show up on the pull request, not on release day.
- One place for the version, so a release is `npm version patch` + push.
- Automate every step Claude can do; leave the user only what needs their npm or GitHub login, 2FA or a running Tabby, each with exact steps.

**Non-Goals:**
- A project website or GitHub Pages (the reference has one).
- Automating npm account settings (token, trusted publisher, "disallow tokens"): they need the maintainer's npm login and 2FA.
- Testing on several Node versions: the plugin runs in Tabby's Electron.
- Required status checks on `main`: offered as an optional step once CI has run (task 7.3), not part of the spec.

## Decisions

### D1. Copy the reference's release workflow
Same trigger (push of `v*.*.*`), same three jobs and the same hardening:
1. **`verify`** (`contents: read`, no secrets, no cache): tag equals `v` + `package.json` version; npm ≥ 11.5.1; `npm ci`, typecheck, test, build; `npm pack`; package-contents check (D3); upload the `.tgz`.
2. **`publish`** (`needs: verify`, `environment: npm`, `id-token: write`): no checkout, no `npm ci`; download the tarball and run `npm publish <tgz> --provenance --access public` with `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` (empty once the secret is deleted, and npm then uses trusted publishing).
3. **`github-release`** (`needs: publish`, `contents: write`): `gh release create "$TAG" --verify-tag --generate-notes`, skipped if it exists.

Actions pinned to the same SHAs as the reference (checkout v7.0.1, setup-node v7.1.0, upload-artifact v7.0.2, download-artifact v8.0.2), `permissions: {}` at the top, `persist-credentials: false`, `package-manager-cache: false`, context passed through `env:`, SPDX headers, `concurrency: release-${{ github.ref }}` without cancelling. `--access public` is there from the start: the reference's first run failed without it.

*Why not something new:* the reference was proven end to end three days ago. Its reasoning (least privilege, publish the checked bytes, re-runnable release step) applies here unchanged.

### D2. CI: the reference's matrix, plus the package check
`ci.yml` on `pull_request` and `push` to `main`; `ubuntu-latest`, `macos-latest`, `windows-latest`; `fail-fast: false`; Node 24 with npm cache; `npm ci`, typecheck, test, `npm run check:package`. No separate build step: `npm test` builds. Top-level `permissions: contents: read`, concurrency that cancels superseded PR runs only. Dependabot for `github-actions`, weekly, 7-day cooldown, grouped, as in the reference.

### D3. Package-contents check as a script shared by CI and release
`scripts/check-package.mjs` reads the JSON that `npm pack --json` prints, from stdin, and fails (listing each problem) unless the file list is exactly `package.json`, `README.md`, `LICENSE`, `dist/index.js`, `dist/THIRD-PARTY-LICENSES.txt`.
- CI and local: `npm run check:package`, defined as `npm pack --dry-run --json | node scripts/check-package.mjs`. A pipe works in both `sh` and `cmd.exe`, which npm uses for scripts on Windows.
- Release: `npm pack --json --pack-destination "$RUNNER_TEMP/pkg" > pack.json`, then `node scripts/check-package.mjs < pack.json`, on the tarball that is uploaded and published.

Exact list rather than "required files present, no `src/`": anything new in the package is then a deliberate change to the script.

*Alternative:* the reference's inline `tar -tzf | grep` in the release workflow only. It runs only on release day, and only on Linux.

That the bundle holds no Tabby, Angular, RxJS or Electron code stays the job of `test/module.test.mts`; its pattern gains `electron`/`@electron`, so it matches `EXTERNAL_PATTERNS` in full.

### D4. Ship only the bundle and the licence notice
`files` becomes `["dist/index.js", "dist/THIRD-PARTY-LICENSES.txt", "README.md", "LICENSE"]` and `typings` is removed.
- `THIRD-PARTY-LICENSES.txt` must ship: node-tar's BlueOak licence requires it, and the README's License section points to it.
- The source map (489 kB, more than the bundle) is dropped. The bundle isn't minified (`minimize: false`), so stack traces in `~/.tabby-drop-n-paste.log` and DevTools stay readable without it.
- The `.d.ts` files are dropped: nothing imports this plugin's types. `declaration` in `tsconfig.json` stays, so the local build is unchanged.

Result: about 390 kB unpacked instead of 906 kB, and nothing else from a local `dist/` (webpack doesn't clean it) can slip into a manual publish.

### D5. Version injected from `package.json` at build time
`webpack.config.js` reads `version` from `package.json` and passes it with `DefinePlugin` as `__PLUGIN_VERSION__`; `src/log.ts` exports `VERSION = __PLUGIN_VERSION__`, declared in `src/types.ts`. `npm version patch` then changes everything that needs to change; the release's tag check (D1) covers the rest.

*Alternatives:*
- Keep the constant and also check it in `verify`: every release needs a manual edit `npm version` doesn't do, and forgetting it fails the release after the tag exists (the tag ruleset then forces a new version number).
- `import { version } from '../package.json'`: needs `resolveJsonModule` and breaks `rootDir: src`; webpack would also bundle the whole `package.json`.

`AGENTS.md`'s rule "Don't bump the version (`package.json` and `VERSION` in `src/log.ts`)" becomes "(`package.json`)", and it points to `docs/RELEASING.md`.

### D6. `package.json` metadata
- `repository`: `{ "type": "git", "url": "git+https://github.com/dmarcelino/tabby-drop-n-paste.git" }` (exact case; npm's provenance check compares it to the repo).
- `homepage`: `https://github.com/dmarcelino/tabby-drop-n-paste#readme`.
- `bugs`: `{ "url": "https://github.com/dmarcelino/tabby-drop-n-paste/issues" }`.
- `prepublishOnly` stays `npm run typecheck && npm test`: it already builds, and is stricter than the reference's `npm run build`.
- No `publishConfig`: provenance and access are passed on the command line (reference D3, D9), so a manual local publish still works.

### D7. 0.1.0 bootstrap with a short-lived token, then trusted publishing
As in the reference (its D4): npm can only set up trusted publishing for an existing package, so 0.1.0 is published by the workflow with a granular token stored as the `npm` environment's secret `NPM_TOKEN`. The secret is deleted and the token revoked right after `publish` passes. Before 0.1.1 the maintainer runs `npm trust github tabby-drop-n-paste --file release.yml --repo dmarcelino/tabby-drop-n-paste --env npm --allow-publish` and turns on "Require two-factor authentication and disallow tokens". npm says token publishing ends in January 2027, so the bootstrap must happen before then.

*Alternative:* the maintainer runs `npm publish` locally with 2FA for 0.1.0. No token to create and revoke, but 0.1.0 would have no provenance and the workflow would first publish at 0.1.1. Kept as the fallback if the bootstrap can't be done before npm drops token publishing.

### D8. Who does what
Claude does everything in the repo, and, each only after the user confirms it in the conversation: push the branch and open the PR, create the `npm` environment and its `v*` tag rule with `gh api`, push the `v0.1.0` tag, watch the runs, delete the secret, and check npm and the GitHub Release. The user does what needs their npm login, 2FA or a pasted secret, or a running Tabby: npm 2FA check, create and revoke the token, `gh secret set` (typed by them so the token never passes through Claude), merge the PR, `npm trust` before 0.1.1, and the install test in Tabby. `tasks.md` marks these **[user]** with exact steps; `docs/RELEASING.md` holds the same steps for later.

### D9. README
- **Install**: Tabby → Settings → Plugins, search `drop-n-paste`, Install, restart; check for the "tabby-drop-n-paste … is active" notification. Note that a new release can take a while to show up (npm's search index). Keep the `tabby-paste-plus` upgrade note.
- **Install from source** (replaces the `npm pack` / copy instructions): build, then link the repo as `plugins/node_modules/tabby-drop-n-paste` per OS, as in `AGENTS.md`, creating `plugins/node_modules` first; uninstall the plugin-manager copy first, because both use the same folder.
- **Development**: one line on CI, and a pointer to `docs/RELEASING.md`.

## Risks / Trade-offs

- **[Risk] Tests fail on Windows or macOS CI**, where they have never run. → Fix them in this change when the failure is the test's own assumption (paths, temp folders, line endings). If CI shows a real plugin bug on an OS, stop and ask the user before fixing it: that is a behaviour change outside this proposal.
- **[Risk] `npm pack --json` output differs between npm versions or prints notices to stdout.** → The script parses only the JSON array and fails with the raw output if it can't. CI runs it on all three OSes with the npm that ships with Node 24, the same npm the release uses.
- **[Risk] Dropping the source map makes a user's stack trace harder to read.** → The bundle is not minified; module paths and names stay. Easy to add back in `files` if it turns out to matter.
- **[Risk] The bootstrap token leaks or outlives its use.** → Granular, publish-only, shortest expiry, stored only in the tag-only `npm` environment, entered by the user directly into `gh`, deleted and revoked right after `publish`.
- **[Risk] `repository.url` or the trusted-publisher fields don't match.** → Exact values above and in `docs/RELEASING.md`; the 0.1.0 run already exercises the provenance check. Recovery is the reference's (fix the setup, re-run failed jobs).
- **[Trade-off] No approval gate between the tag and npm.** The tag push is the approval; the tag ruleset and the tag-only environment limit what can trigger it.
- **[Trade-off] Tabby's listing isn't checked automatically.** It depends on npm's search index; the user checks it after a release and it is recorded in `docs/TESTING.md`.

## Migration Plan

1. Implement on a branch; local gate passes (typecheck, test, `check:package`, `openspec validate --strict`, `actionlint`/`zizmor` if available).
2. Push and open the PR (after confirmation); CI passes on all three OSes; no release runs. User merges.
3. GitHub: create the `npm` environment with the `v*` tag rule (Claude, after confirmation). The tag ruleset already exists; Claude re-checks it.
4. npm: user creates the bootstrap token and stores it with `gh secret set NPM_TOKEN --env npm`.
5. Claude tags the merge commit `v0.1.0` and pushes it (after confirmation), watches the run.
6. Right after `publish` passes: Claude deletes the secret; the user revokes the token on npmjs.com.
7. Checks: `npm view`, provenance on npmjs.com, GitHub Release; the user installs from Tabby → Settings → Plugins on their OS; results go to `docs/TESTING.md`.
8. Before 0.1.1 (follow-up, not in this change's tasks): `npm trust …` and "disallow tokens".

Rollback: before the tag, revert the PR. After publishing, a version can't be withdrawn for reuse: fix forward with a patch release and `npm deprecate` the bad one.
