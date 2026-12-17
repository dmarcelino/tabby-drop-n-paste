// The project website (site/, built by `npm run site`): one test per requirement of the
// project-website spec that can be checked on the built files. Layout at phone width and in dark
// mode is checked by hand (see openspec/changes/archive/2026-11-30-add-project-website/tasks.md).
import { test, describe, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { root } from './helpers/load-plugin.mts'
import { tempDir } from './helpers/fakes.mts'

const ORIGIN = 'https://tabby-drop-n-paste.dariomarcelino.com'
const PAGES = {
    home: { file: 'index.html', url: `${ORIGIN}/` },
    howTo: { file: 'paste-images-claude-code-ssh/index.html', url: `${ORIGIN}/paste-images-claude-code-ssh/` },
    notFound: { file: '404.html', url: `${ORIGIN}/404.html` },
}

/** Run site/build.mjs from the repo at `repo` into `out`. */
function build (repo: string, out: string) {
    return spawnSync(process.execPath, [path.join(repo, 'site', 'build.mjs'), out], { encoding: 'utf8' })
}

const all = (html: string, re: RegExp): string[][] => [...html.matchAll(re)].map(m => [...m])
const text = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

/** The JSON-LD `@graph` of a page (empty when it has none). */
function jsonLd (html: string): Array<Record<string, unknown>> {
    return all(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)
        .flatMap(([, json]) => JSON.parse(json!)['@graph'] as Array<Record<string, unknown>>)
}

/** The visible FAQ questions of a page, in order. */
function faqHeadings (html: string): string[] {
    const faq = /<div class="faq">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ''
    return all(faq, /<h3[^>]*>([\s\S]*?)<\/h3>/g).map(([, h]) => text(h!))
}

describe('project website', () => {
    const out = path.join(tempDir('site-test-'), '_site')
    const read = (file: string) => fs.readFileSync(path.join(out, file), 'utf8')

    before(() => {
        const result = build(root, out)
        assert.equal(result.status, 0, result.stderr)
    })

    test('has a landing page, a how-to page and a 404 page, each with its own title, description and canonical URL', () => {
        const titles = new Set<string>()
        for (const { file, url } of Object.values(PAGES)) {
            const html = read(file)
            assert.equal(all(html, /<h1[\s>]/g).length, 1, `${file}: one h1`)
            const title = /<title>([^<]+)<\/title>/.exec(html)?.[1]
            assert.ok(title, `${file}: title`)
            titles.add(title)
            assert.match(html, /<meta name="description" content="[^"]{50,160}">/, `${file}: description`)
            assert.ok(html.includes(`<link rel="canonical" href="${url}">`), `${file}: canonical`)
        }
        assert.equal(titles.size, 3, 'titles are distinct')
        assert.match(read(PAGES.notFound.file), /<meta name="robots" content="noindex">/)
    })

    test('the header links to both pages and marks the current one', () => {
        for (const [page, current] of [[PAGES.home, '/'], [PAGES.howTo, '/paste-images-claude-code-ssh/']] as const) {
            const nav = /<nav class="site-nav"[^>]*>([\s\S]*?)<\/nav>/.exec(read(page.file))![1]!
            assert.ok(nav.includes('href="/"'))
            assert.ok(nav.includes('href="/paste-images-claude-code-ssh/"'))
            assert.deepEqual(all(nav, /<a href="([^"]+)" aria-current="page">/g).map(([, href]) => href), [current])
        }
    })

    test('the header of every page has a Tabby Plugins menu that links to the other plugins’ sites', () => {
        for (const { file } of Object.values(PAGES)) {
            const nav = /<nav class="site-nav"[^>]*>([\s\S]*?)<\/nav>/.exec(read(file))![1]!
            const menus = all(nav, /<details class="nav-menu">\s*<summary>([^<]*)<\/summary>([\s\S]*?)<\/details>/g)
            assert.deepEqual(menus.map(([, label]) => label), ['Tabby Plugins'], file)
            assert.deepEqual(all(menus[0]![2]!, /<li><a href="([^"]+)">([^<]+)<\/a><\/li>/g).map(([, href, label]) => [label, href]), [
                ['tabby-tomux', 'https://tabby-tomux.dariomarcelino.com/'],
                ['tabby-bell-indicator', 'https://tabby-bell-indicator.dariomarcelino.com/'],
                ['tabby-browser-picker', 'https://tabby-browser-picker.dariomarcelino.com/'],
            ], file)
        }
    })

    test('the landing page shows the demo GIF, copied from docs/demo.gif, and links to the install steps', () => {
        const html = read(PAGES.home.file)
        assert.match(html, /<img src="\/demo\.gif" width="1200" height="523"\s+alt="[^"]{40,}">/)
        assert.ok(fs.readFileSync(path.join(out, 'demo.gif')).equals(fs.readFileSync(path.join(root, 'docs', 'demo.gif'))))
        assert.ok(html.includes('href="#install"'))
        assert.match(html, /<h2 id="install">Install<\/h2>/)
        assert.ok(html.indexOf('href="#install"') < html.indexOf('demo.gif'), 'install link comes before the GIF')
        assert.ok(!fs.existsSync(path.join(root, 'site', 'demo.gif')), 'the GIF is not stored twice')
    })

    test('the how-to page answers the question first and links to the install steps', () => {
        const html = read(PAGES.howTo.file)
        const lede = /<h1>[\s\S]*?<\/h1>\s*<p class="lede">([\s\S]*?)<\/p>/.exec(html)?.[1]
        assert.ok(lede, 'a paragraph right after the h1')
        assert.match(text(lede), /Claude Code/)
        assert.match(text(lede), /copied to the server/)
        assert.ok(html.includes('href="/#install"'))
    })

    test('facts on the landing page match the README', () => {
        const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
        const html = text(read(PAGES.home.file))
        for (const fact of ['100 MB', '1,000 files', '~/.cache/tabby-drop-n-paste/', '7 days', 'mode 700']) {
            assert.ok(readme.includes(fact), `README: ${fact}`)
            assert.ok(html.includes(fact), `site: ${fact}`)
        }
        for (const tool of ['sh', 'tar', 'mkdir', 'date', 'chmod', 'find', 'mv', 'id']) {
            assert.ok(readme.includes(`\`${tool}\``), `README: ${tool}`)
            assert.ok(read(PAGES.home.file).includes(`<code>${tool}</code>`), `site: ${tool}`)
        }
        // Tabby's plugin search goes through npm, which finds the plugin by its full package name.
        assert.ok(readme.replace(/`/g, '').includes('Search for tabby-drop-n-paste.'), 'README: install search term')
        assert.ok(html.includes('Search for tabby-drop-n-paste.'), 'site: install search term')
        // tabby-paste-plus was never released: no upgrade note for it.
        assert.ok(!readme.includes('tabby-paste-plus'), 'README: no tabby-paste-plus')
        assert.ok(!html.includes('tabby-paste-plus'), 'site: no tabby-paste-plus')
    })

    test('pages run no JavaScript: their only scripts are JSON-LD', () => {
        for (const { file } of Object.values(PAGES)) {
            for (const [tag] of all(read(file), /<script\b[^>]*>/g)) {
                assert.equal(tag, '<script type="application/ld+json">', `${file}: ${tag}`)
            }
            assert.doesNotMatch(read(file), /\son[a-z]+="/, `${file}: no inline event handlers`)
        }
    })

    test('looks like dariomarcelino.com, in light and dark mode', () => {
        const css = fs.readFileSync(path.join(out, 'style.css'), 'utf8')
        assert.match(css, /--measure: 46rem;/)
        assert.match(css, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root \{\s*--bg: #101010;/)
    })

    test('structured data matches what the page shows', () => {
        const home = jsonLd(read(PAGES.home.file))
        const app = home.find(item => item['@type'] === 'SoftwareApplication')
        assert.equal(app?.name, 'tabby-drop-n-paste')
        assert.equal(app?.url, PAGES.home.url)
        for (const page of [PAGES.home, PAGES.howTo]) {
            const html = read(page.file)
            const faq = jsonLd(html).find(item => item['@type'] === 'FAQPage') as { mainEntity: Array<{ name: string, acceptedAnswer: { text: string } }> } | undefined
            assert.ok(faq, `${page.file}: FAQPage`)
            const visible = faqHeadings(html)
            assert.ok(visible.length >= 3, `${page.file}: visible FAQ`)
            assert.deepEqual(faq.mainEntity.map(q => q.name), visible)
            for (const q of faq.mainEntity) { assert.ok(q.acceptedAnswer.text.length > 20 && !q.acceptedAnswer.text.includes('<')) }
        }
        assert.deepEqual(jsonLd(read(PAGES.notFound.file)), [])
    })

    test('lists both pages, and nothing else, in sitemap.xml, named by robots.txt', () => {
        const locs = all(read('sitemap.xml'), /<loc>([^<]+)<\/loc>/g).map(([, loc]) => loc)
        assert.deepEqual(locs, [PAGES.home.url, PAGES.howTo.url])
        assert.match(read('robots.txt'), /^User-agent: \*\nAllow: \/\n/)
        assert.ok(read('robots.txt').includes(`Sitemap: ${ORIGIN}/sitemap.xml`))
    })

    describe('a broken link fails the build and leaves no site', () => {
        /** A copy of the parts of the repo the build reads, with `link` added to the 404 page. */
        function repoWithLink (link: string): string {
            const repo = tempDir('site-broken-')
            fs.cpSync(path.join(root, 'site'), path.join(repo, 'site'), { recursive: true })
            fs.mkdirSync(path.join(repo, 'docs'))
            fs.copyFileSync(path.join(root, 'docs', 'demo.gif'), path.join(repo, 'docs', 'demo.gif'))
            fs.appendFileSync(path.join(repo, 'site', 'content', '404.html'), `<p><a href="${link}">broken</a></p>\n`)
            return repo
        }

        for (const [what, link] of [['a missing page', '/missing/'], ['a missing fragment', '/#nowhere'], ['a missing file', 'missing.png']]) {
            test(what, () => {
                const repo = repoWithLink(link)
                const brokenOut = path.join(repo, '_site')
                const result = build(repo, brokenOut)
                assert.notEqual(result.status, 0)
                assert.match(result.stderr, /Site build failed: broken links:/)
                assert.ok(result.stderr.includes(`404.html: ${link}`), result.stderr)
                assert.ok(!fs.existsSync(brokenOut), 'no output folder')
            })
        }

        test('a duplicate id', () => {
            const repo = repoWithLink('/')
            fs.appendFileSync(path.join(repo, 'site', 'content', '404.html'), '<h2 id="main">again</h2>\n')
            const brokenOut = path.join(repo, '_site')
            const result = build(repo, brokenOut)
            assert.notEqual(result.status, 0)
            assert.ok(result.stderr.includes('404.html: id "main" used twice'), result.stderr)
            assert.ok(!fs.existsSync(brokenOut), 'no output folder')
        })

        test('a link to a page folder without its trailing slash, with a fragment, is not broken', () => {
            const repo = repoWithLink('/paste-images-claude-code-ssh#why')
            const result = build(repo, path.join(repo, '_site'))
            assert.equal(result.status, 0, result.stderr)
        })
    })

    test('a `$` in FAQ HTML is kept as it is', () => {
        const repo = tempDir('site-dollar-')
        fs.cpSync(path.join(root, 'site'), path.join(repo, 'site'), { recursive: true })
        fs.mkdirSync(path.join(repo, 'docs'))
        fs.copyFileSync(path.join(root, 'docs', 'demo.gif'), path.join(repo, 'docs', 'demo.gif'))
        const pages = path.join(repo, 'site', 'pages.mjs')
        fs.writeFileSync(pages, fs.readFileSync(pages, 'utf8').replace('<p>Yes. It is open source', () => '<p>Quote with <code>$\'x\'</code> and <code>$&amp;</code>. Yes. It is open source'))
        const dollarOut = path.join(repo, '_site')
        const result = build(repo, dollarOut)
        assert.equal(result.status, 0, result.stderr)
        assert.ok(fs.readFileSync(path.join(dollarOut, 'index.html'), 'utf8').includes('<code>$\'x\'</code> and <code>$&amp;</code>'))
    })

    test('refuses an output folder that holds something other than an earlier build, and leaves it alone', () => {
        const dir = tempDir('site-not-a-build-')
        fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep')
        const result = build(root, dir)
        assert.notEqual(result.status, 0)
        assert.match(result.stderr, /refusing to build into .*: it is not empty and holds no earlier build/)
        assert.equal(fs.readFileSync(path.join(dir, 'keep.txt'), 'utf8'), 'keep')

        const repoResult = build(root, root)
        assert.notEqual(repoResult.status, 0)
        assert.match(repoResult.stderr, /refusing to build into .*: it holds the repo/)
        assert.ok(fs.existsSync(path.join(root, 'site', 'build.mjs')))
    })

    test('rebuilds over an earlier build', () => {
        const result = build(root, out)
        assert.equal(result.status, 0, result.stderr)
    })
})
