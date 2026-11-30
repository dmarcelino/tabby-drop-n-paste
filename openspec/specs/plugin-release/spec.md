# plugin-release Specification

## Purpose
Defines how the plugin is checked, packaged and published to npm, so that Tabby's plugin manager can list and install it, and so that every published version can be traced to its source commit.

## Requirements

### Requirement: Package is discoverable by Tabby's plugin manager
The published npm package SHALL be public and named `tabby-drop-n-paste`, and SHALL keep the `tabby-plugin` keyword, an `author` field and a `main` entry that resolves to the built plugin module.

#### Scenario: Plugin appears in Tabby's plugin list
- **WHEN** a version of the package has been published and npm's search index includes it
- **THEN** searching for `tabby-drop-n-paste` in Tabby's Settings → Plugins lists the plugin with that version
- **AND** installing it and restarting Tabby loads the plugin, which writes `loaded v<version>` to `~/.tabby-drop-n-paste.log`

### Requirement: Published package contents
Each published package SHALL contain `package.json`, `README.md`, `LICENSE`, the plugin bundle `dist/index.js` and the third-party licence notice `dist/THIRD-PARTY-LICENSES.txt`, and nothing else. In particular it SHALL NOT contain source files, tests, source maps, type declarations, or Tabby, Angular, RxJS or Electron code.

#### Scenario: Package contents are checked before publishing
- **WHEN** the release workflow packs the package and a required file is missing or an unexpected file is present
- **THEN** the workflow fails and nothing is published

#### Scenario: Pull request changes the package contents
- **WHEN** a pull request makes the package miss a required file or include an unexpected one
- **THEN** the CI check on that pull request reports failure

#### Scenario: Manual publish from a clean checkout
- **WHEN** someone runs `npm publish` in a checkout with no `dist/` folder
- **THEN** the plugin is typechecked, built and tested before the package is packed

### Requirement: Version is set in one place
The version reported by the running plugin (the `loaded v<version>` log line and the "is active" notification) SHALL be the `version` in `package.json` at build time, with no second copy to keep in step by hand.

#### Scenario: Version bumped with npm
- **WHEN** the maintainer runs `npm version patch` from 0.1.0 and builds
- **THEN** the built plugin logs `loaded v0.1.1`

### Requirement: Package metadata points to the source repository
`package.json` SHALL declare the GitHub repository, homepage and issue tracker. The repository URL SHALL match the GitHub repository the package is published from.

#### Scenario: npm page links to the source
- **WHEN** a user opens the package page on npmjs.com
- **THEN** it links to the GitHub repository and its issue tracker

### Requirement: Continuous integration checks
Every pull request and every push to `main` SHALL run typecheck, tests, build and the package-contents check on Linux, macOS and Windows. A failure on any of them SHALL mark the check as failed. CI SHALL NOT publish anything.

#### Scenario: Pull request with a failing test
- **WHEN** a pull request makes a test fail on any of the three operating systems
- **THEN** the CI check on that pull request reports failure

#### Scenario: Pull request with passing checks
- **WHEN** typecheck, tests, build and the package-contents check pass on all three operating systems
- **THEN** the CI check reports success

### Requirement: Release is triggered by a version tag
Pushing a tag of the form `vX.Y.Z` SHALL start a release of version `X.Y.Z`. No other event SHALL publish to npm.

#### Scenario: Version tag pushed
- **WHEN** the maintainer pushes tag `v0.1.1` on a commit whose `package.json` version is `0.1.1`
- **THEN** the release workflow runs the checks, publishes `tabby-drop-n-paste@0.1.1` to npm and creates the GitHub Release `v0.1.1`

#### Scenario: Push without a version tag
- **WHEN** commits are pushed to any branch, or a pull request is opened, without a `vX.Y.Z` tag
- **THEN** nothing is published

### Requirement: Tag must match the package version
The release SHALL publish only if the tag without its leading `v` equals the `version` in `package.json` at the tagged commit.

#### Scenario: Tag and version disagree
- **WHEN** tag `v0.2.0` is pushed on a commit whose `package.json` version is `0.1.1`
- **THEN** the release workflow fails before publishing and nothing is published to npm or GitHub Releases

### Requirement: Release publishes only the checked package
The release workflow SHALL run typecheck, tests, build and the package-contents check on the tagged commit, SHALL publish only if all of them pass, and SHALL publish the exact tarball that was checked.

#### Scenario: Tagged commit fails its tests
- **WHEN** a version tag points to a commit whose tests fail
- **THEN** the release workflow fails and nothing is published

### Requirement: Published versions carry provenance
Each version published by the release workflow SHALL include an npm provenance statement that links it to the source repository, the release workflow and the tagged commit.

#### Scenario: Provenance visible on npm
- **WHEN** a version has been published by the release workflow
- **THEN** its npmjs.com page shows provenance pointing to `dmarcelino/tabby-drop-n-paste`, `.github/workflows/release.yml` and the tagged commit

### Requirement: Publishing credentials
Only release tags SHALL be able to reach the npm credentials. After the first release, publishing SHALL use npm trusted publishing tied to the release workflow and its GitHub environment, and the package SHALL refuse publishing with tokens. No long-lived npm token SHALL be stored in the repository or its settings.

#### Scenario: Release after the bootstrap
- **WHEN** a version after 0.1.0 is released
- **THEN** the workflow publishes without any npm token secret

#### Scenario: Workflow run from a branch
- **WHEN** a workflow run on a branch tries to use the npm publishing environment
- **THEN** GitHub refuses it

### Requirement: GitHub Release for each version
Each successful publish SHALL be followed by a GitHub Release named after the tag, with release notes generated from the changes since the previous release. Creating it again for a tag that already has a release SHALL do nothing.

#### Scenario: Release notes created
- **WHEN** version `0.1.1` is published
- **THEN** a GitHub Release `v0.1.1` exists with generated notes that list the merged pull requests since `v0.1.0`
