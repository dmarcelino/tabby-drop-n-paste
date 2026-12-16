// SPDX-License-Identifier: MIT
// Checks what `npm pack` would publish. Reads the output of `npm pack --json` (or
// `npm pack --dry-run --json`) on stdin and exits non-zero, with one line per problem,
// unless the package holds exactly the files below. Used by `npm run check:package`
// (CI, local) and by the release workflow on the tarball it publishes.

const EXPECTED = [
    'LICENSE',
    'README.md',
    'dist/THIRD-PARTY-LICENSES.txt',
    'dist/index.js',
    'package.json',
]

const chunks = []
for await (const chunk of process.stdin) { chunks.push(chunk) }
const input = Buffer.concat(chunks).toString('utf8')

function parse (text) {
    try { return JSON.parse(text) } catch { /* maybe other output came first */ }
    // npm prints the JSON last; anything a lifecycle script printed comes before it.
    const start = text.search(/^[[{]/m)
    if (start < 0) { return undefined }
    try { return JSON.parse(text.slice(start)) } catch { return undefined }
}

// npm 11 prints an array of packages, npm 12 an object keyed by package name.
const packs = Object.values(parse(input) ?? {})
const files = packs.length === 1 && Array.isArray(packs[0]?.files)
    ? packs[0].files.map(f => String(f.path).replace(/\\/g, '/'))
    : undefined
if (!files) {
    console.error('check-package: expected the JSON output of `npm pack --json` for one package on stdin, got:')
    console.error(input.trim() || '(nothing)')
    process.exit(2)
}

const problems = [
    ...EXPECTED.filter(f => !files.includes(f)).map(f => `missing ${f}`),
    ...files.filter(f => !EXPECTED.includes(f)).map(f => `unexpected ${f}`),
]
const { name, version, filename, unpackedSize } = packs[0]
if (problems.length > 0) {
    for (const p of problems) { console.error(`check-package: ${filename ?? name}: ${p}`) }
    process.exit(1)
}
console.log(`check-package: ${name}@${version} has exactly ${files.length} files (${Math.round(unpackedSize / 1024)} kB unpacked): ${files.sort().join(', ')}`)
