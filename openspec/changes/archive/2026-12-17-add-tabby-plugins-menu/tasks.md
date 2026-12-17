# Tasks

## 1. Site

- [x] 1.1 Let an entry of `NAV` in `site/pages.mjs` have `children`, rendered by `site/build.mjs` as a `<details>` menu, and add the Tabby Plugins menu. Verify: a test in `test/site.test.mts` expects the three entries and their URLs, in order, on every page.
- [x] 1.2 Style the menu in `site/style.css`, as on tabby-browser-picker's site.

## 2. Checks

- [x] 2.1 Run `npm run typecheck`, `npm test`, `npm run check:package` and `npm run site`. Verify: all pass with no new warnings.
- [x] 2.2 Open the menu with the keyboard in headless Chrome, on both pages, at nine widths from 320 to 1280 CSS pixels. Verify: the whole menu is on screen, the page does not scroll sideways, and Tab moves to the first entry.

## Workflow follow-up

- After merge, check the menu on the live site.
