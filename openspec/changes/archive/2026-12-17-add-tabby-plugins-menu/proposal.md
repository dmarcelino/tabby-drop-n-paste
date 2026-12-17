# Proposal

## Why

The websites of tabby-tomux, tabby-bell-indicator and tabby-browser-picker have a Tabby Plugins menu in the header that links to the author's other Tabby plugins. This site doesn't, so its visitors can't find the other plugins from it.

## What Changes

- The header of every page gets a Tabby Plugins menu, between the links to the site's own pages and the Source link. It links to the sites of tabby-tomux, tabby-bell-indicator and tabby-browser-picker.
- The menu is ported from tabby-browser-picker's site: a `<details>` element, so it works without JavaScript.

## Capabilities

### New Capabilities
<!-- None. -->

### Modified Capabilities
- `project-website`: the header has a Tabby Plugins menu.

## Impact

- **Repo files:** `site/pages.mjs`, `site/build.mjs`, `site/style.css`, `test/site.test.mts`.
- **Deployed site:** the menu appears when the change is merged to `main`, which deploys the site.
- **Plugin:** none. Nothing in `src/` or the bundle changes.
- **Dependencies:** none added.
