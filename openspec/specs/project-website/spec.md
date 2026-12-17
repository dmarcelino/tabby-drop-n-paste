# project-website Specification

## Purpose
Defines the plugin's public website: its pages, where their content comes from, how it looks, the checks its build runs, and when and where it is deployed.

## Requirements

### Requirement: Site has a landing page and a how-to page
The site SHALL have a landing page at `/` and a how-to page at `/paste-images-claude-code-ssh/`, plus a 404 page. Each page SHALL have exactly one `h1`, its own `<title>` and meta description, and a canonical URL under `https://tabby-drop-n-paste.dariomarcelino.com/`. Every page's header SHALL link to both pages and mark the current one.

#### Scenario: Visitor opens the landing page
- **WHEN** a visitor opens `/`
- **THEN** the page says what the plugin does, shows the demo GIF with its alt text, and shows the install steps from the README with a link to them near the top

#### Scenario: Visitor arrives from a search about Claude Code over SSH
- **WHEN** a visitor opens `/paste-images-claude-code-ssh/`
- **THEN** the first paragraph answers why a copied screenshot doesn't reach Claude Code on a server and what to do, and the page links to the install steps on `/`

### Requirement: Site content matches the plugin
The site's statements about the plugin's behaviour, requirements and limits SHALL match `README.md`. A change that alters user-visible behaviour SHALL update the site in the same change. The demo GIF SHALL be copied from `docs/demo.gif` at build time and not stored a second time in the repo.

#### Scenario: Demo GIF
- **WHEN** the site is built
- **THEN** `_site/demo.gif` is a copy of `docs/demo.gif`, and the landing page shows it with width, height and alt text

### Requirement: Site looks like dariomarcelino.com
The site SHALL use the layout, fonts, colours, column width and header style of dariomarcelino.com, SHALL follow the visitor's light or dark system setting, and SHALL NOT run JavaScript. JSON-LD blocks (`type="application/ld+json"`) are data, not scripts, and are allowed.

#### Scenario: No scripts
- **WHEN** a built page is inspected
- **THEN** its only `<script>` elements have `type="application/ld+json"`

#### Scenario: Phone-width screen
- **WHEN** a page is opened on a screen 360 CSS pixels wide
- **THEN** the page does not scroll sideways; only code blocks and tables may

### Requirement: Structured data matches visible content
The landing page SHALL carry `SoftwareApplication` JSON-LD for the plugin. Each page with a FAQ SHALL carry `FAQPage` JSON-LD whose questions and answers are generated from the same data as the visible FAQ.

#### Scenario: FAQ data
- **WHEN** a page with a FAQ is built
- **THEN** its `FAQPage` JSON-LD lists the same questions, in the same order, as the page's visible FAQ headings

### Requirement: Build fails on a broken link
The site build SHALL fail, with a message naming the page and the link, if a page links to a file or a `#fragment` the built site doesn't have, and SHALL then leave no partial site behind.

#### Scenario: Page links to a missing page
- **WHEN** a page links to `/missing/`
- **THEN** the build exits with an error naming that page and `/missing/`, and the output folder does not exist

### Requirement: Site is listed for search engines
The build SHALL write a `sitemap.xml` listing the canonical URL of every page except the 404 page, and a `robots.txt` that allows crawling and names the sitemap.

#### Scenario: Sitemap
- **WHEN** the site is built
- **THEN** `sitemap.xml` lists `https://tabby-drop-n-paste.dariomarcelino.com/` and `https://tabby-drop-n-paste.dariomarcelino.com/paste-images-claude-code-ssh/` and nothing else

### Requirement: Site is served at its own domain over HTTPS
The site SHALL be served at `https://tabby-drop-n-paste.dariomarcelino.com/` with HTTPS enforced.

#### Scenario: Plain HTTP request
- **WHEN** a visitor opens `http://tabby-drop-n-paste.dariomarcelino.com/`
- **THEN** they are redirected to the `https://` address and the page loads

### Requirement: Site is deployed from main
A push to `main` that changes the site, the demo GIF or the Pages workflow SHALL build and deploy the site. The maintainer SHALL be able to deploy by hand. Pull requests SHALL NOT deploy the site, and their CI checks SHALL build it on Linux, macOS and Windows.

#### Scenario: Pull request breaks a link
- **WHEN** a pull request makes a page link to a file the site doesn't have
- **THEN** the CI check on that pull request fails on each operating system, and nothing is deployed

### Requirement: Header has a Tabby Plugins menu
Every page's header SHALL have a Tabby Plugins menu that links to the sites of tabby-tomux, `https://tabby-tomux.dariomarcelino.com/`, tabby-bell-indicator, `https://tabby-bell-indicator.dariomarcelino.com/`, and tabby-browser-picker, `https://tabby-browser-picker.dariomarcelino.com/`. The menu SHALL work without JavaScript. An open menu SHALL stay within the screen at any width from 320 CSS pixels.

#### Scenario: Visitor opens the menu
- **WHEN** a visitor activates "Tabby Plugins" in the header, with the mouse or the keyboard
- **THEN** a list opens with the entries tabby-tomux, tabby-bell-indicator and tabby-browser-picker, in that order, each linking to that plugin's site

#### Scenario: Visitor opens the menu on a phone
- **WHEN** a visitor on a screen 320 CSS pixels wide opens the Tabby Plugins menu
- **THEN** the whole menu is on screen and the page does not scroll sideways
