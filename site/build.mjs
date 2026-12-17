// SPDX-License-Identifier: MIT
// Builds the site into _site/ (or the folder given as the first argument): `npm run site`.
// Pages are listed in pages.mjs, their bodies are in content/, the layout is template.html.
// The demo GIF is copied from docs/demo.gif. Fails, leaving no output, on a broken link or a
// duplicate id. Refuses an output folder that holds anything but an earlier build.
import { existsSync, readdirSync, statSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NAV, ORIGIN, PAGES } from './pages.mjs'

const siteDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(siteDir, '..')
const outDir = path.resolve(process.argv[2] ?? path.join(root, '_site'))

/** Files copied as they are: output name → source, relative to the repo root. */
const ASSETS = {
    'style.css': 'site/style.css',
    'og-image.png': 'site/og-image.png',
    'demo.gif': 'docs/demo.gif',
}

/** Repo and URL paths always use `/`; turn one into a path on this OS. */
const fromPosix = (base, posixPath) => path.join(base, ...posixPath.split('/').filter(Boolean))

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }

/** The text of an HTML fragment, for JSON-LD. */
function htmlToText (html) {
    return html
        .replace(/<[^>]*>/g, '')
        .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name) => ENTITIES[name])
        .replace(/\s+/g, ' ')
        .trim()
}

const slug = (text) => htmlToText(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function renderFaq (faq) {
    return faq.map(({ q, a }) => `<h3 id="${slug(q)}">${escapeHtml(q)}</h3>\n${a}`).join('\n\n')
}

/**
 * The header nav. A NAV item with `children` is a menu: a `<details>` element, so it opens
 * with a click, a tap or the keyboard and needs no JavaScript.
 */
function renderNav (page) {
    const link = (item) => {
        const current = item.page === page.id ? ' aria-current="page"' : ''
        return `<a href="${item.href}"${current}>${escapeHtml(item.label)}</a>`
    }
    return NAV.map((item) => {
        if (!item.children) { return `          ${link(item)}` }
        return [
            '          <details class="nav-menu">',
            `            <summary>${escapeHtml(item.label)}</summary>`,
            '            <ul>',
            ...item.children.map((child) => `              <li>${link(child)}</li>`),
            '            </ul>',
            '          </details>',
        ].join('\n')
    }).join('\n')
}

function renderJsonLd (page) {
    const graph = [...page.jsonLd]
    if (page.faq.length > 0) {
        graph.push({
            '@type': 'FAQPage',
            url: ORIGIN + page.path,
            mainEntity: page.faq.map(({ q, a }) => ({
                '@type': 'Question',
                name: htmlToText(q),
                acceptedAnswer: { '@type': 'Answer', text: htmlToText(a) },
            })),
        })
    }
    if (graph.length === 0) { return '' }
    // `<` escaped so no string in the data can end the script element.
    const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')
    return `  <script type="application/ld+json">${json}</script>`
}

function fill (template, values, where) {
    return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        if (!(key in values)) { throw new Error(`${where}: unknown placeholder {{${key}}}`) }
        return values[key]
    })
}

function renderPage (page, template, body) {
    const hasSlot = body.includes('{{faq}}')
    if (hasSlot !== page.faq.length > 0) {
        throw new Error(`${page.content}: ${hasSlot ? 'has {{faq}} but the page has no FAQ' : 'has a FAQ but no {{faq}}'}`)
    }
    // A function, so `$` in the FAQ HTML is not read as a replacement pattern.
    const content = body.replace('{{faq}}', () => renderFaq(page.faq)).trimEnd()
    return fill(template, {
        title: escapeHtml(page.title),
        description: escapeHtml(page.description),
        canonical: ORIGIN + page.path,
        origin: ORIGIN,
        robots: page.noindex ? 'noindex' : 'index, follow',
        jsonLd: renderJsonLd(page),
        nav: renderNav(page),
        content,
        year: String(new Date().getUTCFullYear()),
    }, 'template.html')
}

/** The output file a site URL path points to, or undefined if there is none. */
function resolveUrlPath (urlPath) {
    const dir = urlPath.replace(/\/+$/, '')
    const candidates = urlPath.endsWith('/')
        ? [`${dir}/index.html`]
        : [urlPath, `${dir}/index.html`]
    return candidates.find((p) => {
        try { return statSync(fromPosix(outDir, p)).isFile() } catch { return false }
    })
}

const idList = (html) => [...html.matchAll(/\sid\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => m[1] ?? m[2])
const idsIn = (html) => new Set(idList(html))

/** Every id that is empty or used twice on a built page. */
function findBadIds (built) {
    const problems = []
    for (const { page, html } of built) {
        const seen = new Set()
        for (const id of idList(html)) {
            if (id === '') { problems.push(`${page.out}: empty id`) } else if (seen.has(id)) { problems.push(`${page.out}: id "${id}" used twice`) }
            seen.add(id)
        }
    }
    return problems
}

/** Every link and image on the built pages that points to a missing file or fragment. */
function findBrokenLinks (built) {
    const htmlByFile = new Map(built.map(({ page, html }) => [`/${page.out}`, html]))
    const problems = []
    for (const { page, html } of built) {
        const pageDir = path.posix.dirname(`/${page.out}`)
        for (const [, double, single] of html.matchAll(/\s(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
            const ref = double ?? single
            let target = ref
            if (target.startsWith(ORIGIN)) { target = target.slice(ORIGIN.length) || '/' }
            if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(target)) { continue } // another site, mailto:, …
            const [urlPath, fragment] = target.split('#', 2)
            const file = urlPath === ''
                ? `/${page.out}`
                : resolveUrlPath(path.posix.resolve(pageDir, urlPath) + (urlPath.endsWith('/') ? '/' : ''))
            if (file === undefined) {
                problems.push(`${page.out}: ${ref}`)
            } else if (fragment && !idsIn(htmlByFile.get(file) ?? '').has(fragment)) {
                problems.push(`${page.out}: ${ref} (no id "${fragment}")`)
            }
        }
    }
    return problems
}

/**
 * The build deletes the output folder, so refuse one that holds anything but an earlier
 * build (`sitemap.xml`), or that is the repo or a folder above it.
 */
function checkOutDir () {
    const up = path.relative(outDir, root)
    if (up === '' || (up.split(path.sep)[0] !== '..' && !path.isAbsolute(up))) {
        throw new Error(`refusing to build into ${outDir}: it holds the repo`)
    }
    if (existsSync(outDir) && readdirSync(outDir).length > 0 && !existsSync(path.join(outDir, 'sitemap.xml'))) {
        throw new Error(`refusing to build into ${outDir}: it is not empty and holds no earlier build`)
    }
}

let outDirChecked = false

async function build () {
    checkOutDir()
    outDirChecked = true
    // Remove any earlier output first, so a failed build leaves no site behind.
    await rm(outDir, { recursive: true, force: true })
    const template = await readFile(path.join(siteDir, 'template.html'), 'utf8')

    await mkdir(outDir, { recursive: true })
    for (const [out, source] of Object.entries(ASSETS)) {
        await copyFile(fromPosix(root, source), fromPosix(outDir, out))
    }

    const built = []
    for (const page of PAGES) {
        const body = await readFile(path.join(siteDir, 'content', page.content), 'utf8')
        const html = renderPage(page, template, body)
        const target = fromPosix(outDir, page.out)
        await mkdir(path.dirname(target), { recursive: true })
        await writeFile(target, html, 'utf8')
        built.push({ page, html })
    }

    const listed = PAGES.filter((page) => page.inSitemap)
    const sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        listed.map((page) => `  <url><loc>${ORIGIN}${page.path}</loc></url>\n`).join('') +
        '</urlset>\n'
    await writeFile(path.join(outDir, 'sitemap.xml'), sitemap, 'utf8')
    await writeFile(path.join(outDir, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`, 'utf8')

    const broken = findBrokenLinks(built)
    if (broken.length > 0) {
        throw new Error(`broken links:\n  ${broken.join('\n  ')}`)
    }
    const badIds = findBadIds(built)
    if (badIds.length > 0) {
        throw new Error(`bad ids:\n  ${badIds.join('\n  ')}`)
    }

    const files = [...Object.keys(ASSETS), ...PAGES.map((page) => page.out), 'sitemap.xml', 'robots.txt']
    console.log(`Built the site into ${path.relative(root, outDir) || '.'}: ${files.join(', ')}`)
}

build().catch(async (error) => {
    if (outDirChecked) { await rm(outDir, { recursive: true, force: true }) }
    console.error(`Site build failed: ${error.message}`)
    process.exitCode = 1
})
