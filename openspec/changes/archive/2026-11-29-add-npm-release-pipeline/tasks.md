# Tasks

Steps marked **[user]** need the maintainer's npm or GitHub login, 2FA, a secret or a running Tabby. Claude asks for each with these exact steps when it is reached, and waits. Steps marked *(after confirmation)* change something outside the repo; Claude shows what it will run and waits for a yes.

## 1. Version from package.json

- [x] 1.1 In `webpack.config.js`, read `version` from `package.json` and pass it with `DefinePlugin` as `__PLUGIN_VERSION__`. Declare `__PLUGIN_VERSION__: string` in `src/types.ts`; in `src/log.ts`, set `VERSION = __PLUGIN_VERSION__` (design D5). Add a test in `test/module.test.mts` that the bundle's `loaded v…` log line and the "is active" notification use `package.json`'s version. Verify: `npm run typecheck` and `npm test` pass; `grep -n "0.1.0" src/` finds nothing.
- [x] 1.2 In `AGENTS.md`, change the version rule to name only `package.json`, and add a pointer to `docs/RELEASING.md` under Commands. Verify: `grep -n "src/log.ts" AGENTS.md` finds no version rule.

## 2. Package metadata and contents

- [x] 2.1 In `package.json` (design D4, D6): add `repository`, `homepage` and `bugs` with the exact URLs; set `files` to `dist/index.js`, `dist/THIRD-PARTY-LICENSES.txt`, `README.md`, `LICENSE`; remove `typings`; add `scripts.check:package` = `npm pack --dry-run --json | node scripts/check-package.mjs`. Keep `name`, `version` (0.1.0), `keywords`, `author`, `main` and `prepublishOnly`. Verify: `npm pkg get repository.url homepage bugs.url` prints the three GitHub URLs.
- [x] 2.2 Add `scripts/check-package.mjs` (design D3): read `npm pack --json` output from stdin, fail with one line per problem unless the file list is exactly `package.json`, `README.md`, `LICENSE`, `dist/index.js`, `dist/THIRD-PARTY-LICENSES.txt`; fail with the raw input if it isn't that JSON. SPDX header. Verify:
  - `npm run build && npm run check:package` passes;
  - with `"dist"` put back in `files` it fails and names `dist/index.js.map`;
  - with `"dist/THIRD-PARTY-LICENSES.txt"` removed from `files` it fails and names it (npm always adds `LICENSE`, `README.md`, `package.json` and `main`, so removing those from `files` changes nothing); fed a file list without `LICENSE`, it names `LICENSE`;
  - `echo nope | node scripts/check-package.mjs` fails.
- [x] 2.3 In `test/module.test.mts`, extend the "no bundled externals" pattern to `electron` and `@electron` (design D3). Verify: `npm test` passes.
- [x] 2.4 Check the manual publish path: after `rm -rf dist`, `npm publish --dry-run` runs typecheck, tests and build first, and lists only the five files. Verify by its output.

## 3. CI workflow

- [x] 3.1 Add `.github/workflows/ci.yml` (design D2): `pull_request` and `push` to `main`; ubuntu, macOS, Windows, `fail-fast: false`; Node 24 with npm cache; `npm ci`, `npm run typecheck`, `npm test`, `npm run check:package`; `permissions: contents: read`; concurrency cancelling only superseded PR runs; actions pinned to the reference's SHAs; checkout with `persist-credentials: false`; SPDX header. Verify: `actionlint` and `zizmor` report no findings (ask before installing either if missing).
- [x] 3.2 Add `.github/dependabot.yml` for `github-actions`: weekly, 7-day cooldown, one group, SPDX header. Verify against GitHub's dependabot.yml schema (actionlint doesn't cover it).

  Done: the schema validator download was not permitted in this session. Checked instead that the file is identical to tabby-bell-indicator's, which GitHub accepts, and `zizmor` parses it with no findings. After merge, check Insights → Dependency graph → Dependabot.
- [x] 3.3 In `README.md` Development, add one line: CI runs typecheck, tests and the package check on Linux, macOS and Windows for every PR, plus a link to `docs/RELEASING.md` (written in 4.4). Verify: the link resolves once 4.4 is done.

## 4. Release workflow and maintainer docs

- [x] 4.1 Add `.github/workflows/release.yml` with the `verify` job (design D1, D3): trigger `push` of tags `v*.*.*`; top-level `permissions: {}`; `concurrency: release-${{ github.ref }}`, no cancel; `defaults.run.shell: bash`; no cache; tag (via `env`) equals `v` + `package.json` version; npm ≥ 11.5.1; `npm ci`, typecheck, test; `npm pack --json --pack-destination "$RUNNER_TEMP/pkg"` into a file, then `node scripts/check-package.mjs` on it; upload the one `.tgz` (7-day retention). Verify:
  - `actionlint` and `zizmor` report no findings;
  - running the tag-check commands locally fails for `GITHUB_REF_NAME=v9.9.9` and passes for `v0.1.0`.
- [x] 4.2 Add the `publish` job (design D1): `needs: verify`; `environment: { name: npm, url: https://www.npmjs.com/package/tabby-drop-n-paste }`; permissions `contents: read`, `id-token: write`; setup-node with `registry-url: https://registry.npmjs.org` and `package-manager-cache: false`; npm version check; download the artifact; exactly one `.tgz`, published by absolute path with `npm publish "<tgz>" --provenance --access public` and `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`; no checkout, no `npm ci`. Verify: `actionlint` and `zizmor` report no findings; the job runs no repo code.
- [x] 4.3 Add the `github-release` job: `needs: publish`, `permissions: contents: write`; skip if `gh release view "$TAG"` succeeds, else `gh release create "$TAG" --verify-tag --generate-notes --title "$TAG"`. Verify: `actionlint` and `zizmor` report no findings; `grep -L SPDX-License-Identifier .github/workflows/*.yml .github/dependabot.yml` lists nothing.
- [x] 4.4 Add `docs/RELEASING.md`, adapted from the reference's `doc/RELEASING.md` without its project-page parts: how a release runs (three jobs, the re-run rules); one-time setup (npm 2FA, `npm` environment with its `v*` tag rule, the existing tag ruleset); first release 0.1.0 (bootstrap token, `gh secret set NPM_TOKEN --env npm`, tag, delete and revoke); before 0.1.1 (`npm trust github tabby-drop-n-paste --file release.yml --repo dmarcelino/tabby-drop-n-paste --env npm --allow-publish`, its 2-day window, "disallow tokens"); each release (`npm version patch|minor|major`, `git push --follow-tags`); after each release (npm version, provenance, GitHub Release, Tabby listing, `docs/TESTING.md`); when something fails (`verify`, `publish`, `github-release`, bad version → `npm deprecate`). Verify: every name, file and environment matches the workflows; `npm help trust` (local npm 11.19.1) shows the flags used; no secret, token or personal path in the file.

## 5. README install from Tabby

- [x] 5.1 Rewrite `README.md` Install (design D9): Tabby → Settings → Plugins → search `drop-n-paste` → Install → restart; check for the "tabby-drop-n-paste … is active" notification; a new release can take a while to be listed. Keep the `tabby-paste-plus` upgrade note. Verify: the steps match the listing name (`tabby-` prefix stripped, keyword `tabby-plugin`).
- [x] 5.2 Replace the manual `npm pack` / copy instructions with "Install from source": `npm ci && npm run build`, then the per-OS `mkdir -p` + link commands from `AGENTS.md`, and a warning to uninstall the plugin-manager copy first (same folder). Verify: the commands match `AGENTS.md`'s paths for macOS, Linux and Windows; no personal paths.

## 6. Local gate and pull request

- [x] 6.1 Run the full local gate. Verify: `npm run typecheck`, `npm test` (builds) and `npm run check:package` pass with no new build warnings; `openspec validate add-npm-release-pipeline --strict` passes.
- [x] 6.2 *(after confirmation)* Create a branch, commit, push and open the PR. Verify: `gh pr checks` shows `ci.yml` passing on ubuntu, macOS and Windows, and no Release run exists (`gh run list --workflow release.yml` is empty). If a test fails only on Windows or macOS, fix it when the test's own assumption is at fault; if it shows a plugin bug, stop and ask (design, Risks).

  Done: PR #3. The first run failed 24 tests on Windows, all from test assumptions (Windows-illegal fixture names, POSIX file URLs, a Windows path as the server's upload path, TEMP/TMP and POSIX modes, `npm.cmd`, CRLF checkouts, Git Bash paths); fixed in the tests, no plugin code changed. Second run: ubuntu, macOS and Windows pass (Windows: 392 passed, 46 skipped, 0 failed). No Release run exists.
- [x] 6.3 **[user]** Review and merge the PR on GitHub (squash or merge, as usual). Verify: `git switch main && git pull --ff-only` shows the merge, and `ci.yml` passed on `main`.

## 7. GitHub setup

- [x] 7.1 **[user]** Check npm 2FA: on npmjs.com, profile picture → Account → Two-Factor Authentication shows it on (it already is if you set it up for tabby-bell-indicator). Verify: the user confirms.
- [x] 7.2 *(after confirmation)* Create the `npm` environment, limited to `v*` tags, no reviewers:
  ```sh
  gh api -X PUT repos/dmarcelino/tabby-drop-n-paste/environments/npm \
    -F 'deployment_branch_policy[protected_branches]=false' \
    -F 'deployment_branch_policy[custom_branch_policies]=true'
  gh api -X POST repos/dmarcelino/tabby-drop-n-paste/environments/npm/deployment-branch-policies \
    -f name='v*' -f type=tag
  ```
  Verify: `.../environments/npm/deployment-branch-policies` lists one policy, `v*` of type `tag`; `.../rulesets` still lists `Release tags` on `refs/tags/v*` (update and deletion blocked, admin bypass).
- [x] 7.3 Optional, ask the user: make the three CI jobs required checks in the `Main branch` ruleset. Only after they agree, and only after `ci.yml` has run on `main`. Verify: the ruleset shows the required checks.

  Done 2026-11-29 at the user's request: `Main branch` requires `Check (ubuntu-latest)`, `Check (macos-latest)` and `Check (windows-latest)` from GitHub Actions (branch need not be up to date); the admin bypass stays, so the maintainer can still push to `main` directly.

## 8. First release, 0.1.0

- [x] 8.1 **[user]** Create the bootstrap token and store it:
  1. On npmjs.com: profile picture → Access Tokens → Generate New Token → Granular Access Token.
  2. Name: `tabby-drop-n-paste 0.1.0 bootstrap`. Expiration: the shortest offered.
  3. Bypass two-factor authentication: on (the workflow can't answer a 2FA prompt).
  4. Packages and scopes: Read and write. The package doesn't exist yet, so choose All packages. Organizations: no access.
  5. Generate and copy the token (npm shows it once).
  6. In Claude Code, type `! gh secret set NPM_TOKEN --env npm` and paste the token at the prompt. Don't paste it into the chat.

  Verify: `gh secret list --env npm` lists `NPM_TOKEN` (the value is never shown).

  Done 2026-11-29: `gh secret list --env npm` listed `NPM_TOKEN` before the tag was pushed.
- [x] 8.2 *(after confirmation)* Tag the merge commit and push the tag: `git switch main && git pull --ff-only`, check `git log -1` is the PR's merge, `git tag v0.1.0 && git push origin v0.1.0`; watch the Release run. Verify: `verify`, `publish` and `github-release` pass; `npm view tabby-drop-n-paste version` prints `0.1.0`; `gh release view v0.1.0` shows generated notes. If a job fails, follow `docs/RELEASING.md` "When something fails" and report before retrying.

  Done 2026-11-29: run 46324099390, all three jobs passed. npm listed `0.1.0` as `latest` about 2 minutes after the publish, next to a `0.0.0-stage` version npm created at the same second while processing the upload (tabby-bell-indicator has the same entry; `latest` is `0.1.0`). GitHub Release `v0.1.0` has generated notes.
- [x] 8.3 As soon as `publish` has passed: *(after confirmation)* `gh secret delete NPM_TOKEN --env npm`; then **[user]** revoke the token on npmjs.com (profile picture → Access Tokens → delete `tabby-drop-n-paste 0.1.0 bootstrap`). Verify: `gh secret list --env npm` lists nothing, and the user confirms the token is gone.

  Done 2026-11-29: the secret was deleted right after `publish` passed; `gh secret list --env npm` is empty. The user revoked the token on npmjs.com.
- [x] 8.4 Check provenance: `https://www.npmjs.com/package/tabby-drop-n-paste/v/0.1.0` shows provenance pointing to `dmarcelino/tabby-drop-n-paste`, `.github/workflows/release.yml` and the tagged commit; `npm view tabby-drop-n-paste@0.1.0 dist.attestations` is not empty. Verify by both.

  Done: the registry's attestations for 0.1.0 hold an SLSA v1 provenance statement for `github.com/dmarcelino/tabby-drop-n-paste`, `.github/workflows/release.yml`, `refs/tags/v0.1.0`, commit `77bb652`. Checked through the registry API, not by looking at the npmjs.com page.
- [x] 8.5 **[user]** Install from Tabby:
  1. Remove the linked development copy first: delete `plugins/node_modules/tabby-drop-n-paste` (it is a symlink/junction to the repo; deleting the link leaves the repo alone) from Tabby's plugin folder, and quit Tabby.
  2. Start Tabby → Settings → Plugins, search `drop-n-paste`, Install, restart Tabby.
  3. Open an SSH tab: the "tabby-drop-n-paste 0.1.0 is active" notification shows; `~/.tabby-drop-n-paste.log` has a new `loaded v0.1.0` line; paste a screenshot and its path is typed.
  4. Tell Claude the date, OS, Tabby version (Settings → About) and roughly how long until the plugin was listed, or that it isn't listed yet.

  Verify: Claude records exactly what the user reports in a new `docs/TESTING.md` (date, OS, Tabby version, listing delay, results), claiming nothing that wasn't checked, and opens a PR for it *(after confirmation)*.

  Done 2026-11-29: the user installed 0.1.0 from Settings → Plugins on Windows; it was listed right away and works. Recorded in `docs/TESTING.md`, with the Tabby version and the individual checks marked as not recorded.

## Workflow follow-up

- Before tagging 0.1.1, at most 2 days ahead, **[user]**: `npm login`, then `npm trust github tabby-drop-n-paste --file release.yml --repo dmarcelino/tabby-drop-n-paste --env npm --allow-publish` (2FA prompt); on the package's Settings page choose "Require two-factor authentication and disallow tokens". Check that 0.1.1 publishes without a token and with provenance. Steps are in `docs/RELEASING.md`.
- Archive this change once groups 1–8 are done and the user agrees; this creates `openspec/specs/plugin-release/spec.md`.
