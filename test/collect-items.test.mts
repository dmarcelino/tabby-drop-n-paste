import { test, describe, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeClipboard, tempDir } from './helpers/fakes.mts'
import type { ClipItem, UploadItem } from '../src/types.ts'

const { collectItems } = loadPlugin().plugin
const MAX = 50 * 1024 * 1024
let dir: string
const file = (name: string, content: string | Buffer = 'x') => { const p = path.join(dir, name); fs.writeFileSync(p, content); return p }
const collect = (cb: FakeClipboard) => collectItems(cb, 'darwin')
const summary = (items: ClipItem[]) => items.map(i => i.error ? { error: i.error } : `${upload(i).base}.${upload(i).ext}`)
const upload = (i: ClipItem) => i as UploadItem

before(() => { dir = tempDir() })

describe('copied files', () => {
    test('uploads every image extension the plugin knows, case-insensitively', () => {
        const names = ['a.png', 'b.JPG', 'c.gif', 'd.webp', 'e.bmp', 'f.tif', 'g.heic', 'h.heif', 'i.avif', 'j.svg', 'k.ico']
        assert.deepEqual(summary(collect(FakeClipboard.withFiles(names.map(n => file(n))))), ['a.png', 'b.jpg', 'c.gif', 'd.webp', 'e.bmp', 'f.tif', 'g.heic', 'h.heif', 'i.avif', 'j.svg', 'k.ico'])
    })

    test('normalises jpeg and jfif to jpg, tiff to tif', () => {
        const cb = FakeClipboard.withFiles([file('p.jpeg'), file('q.jfif'), file('r.TIFF')])
        assert.deepEqual(summary(collect(cb)), ['p.jpg', 'q.jpg', 'r.tif'])
    })

    test('returns nothing when only non-image files are copied, so paste stays normal', () => {
        assert.deepEqual(collect(FakeClipboard.withFiles([file('notes.txt'), file('data.csv'), file('noext')])), [])
    })

    test('keeps only the images from a mixed selection, in order', () => {
        const cb = FakeClipboard.withFiles([file('one.png'), file('doc.pdf'), file('two.jpg')])
        assert.deepEqual(summary(collect(cb)), ['one.png', 'two.jpg'])
    })

    test('skips directories and files that no longer exist', () => {
        const folder = path.join(dir, 'folder.png')
        fs.mkdirSync(folder)
        const cb = FakeClipboard.withFiles([folder, path.join(dir, 'gone.png'), file('real.png')])
        assert.deepEqual(summary(collect(cb)), ['real.png'])
    })

    test('reports files over 50 MB instead of uploading them, and accepts exactly 50 MB', () => {
        const big = path.join(dir, 'big.png')
        const limit = path.join(dir, 'limit.png')
        fs.writeFileSync(big, ''); fs.truncateSync(big, MAX + 1)
        fs.writeFileSync(limit, ''); fs.truncateSync(limit, MAX)
        const items = collect(FakeClipboard.withFiles([big, limit]))
        assert.deepEqual(summary(items), [{ error: 'big.png is larger than 50 MB' }, 'limit.png'])
        assert.equal(upload(items[1]).size, MAX)
    })

    test('load() returns the file bytes unchanged', async () => {
        const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x0a])
        const [item] = collect(FakeClipboard.withFiles([file('bytes.png', bytes)]))
        assert.deepEqual(await upload(item).load(), bytes)
    })

    test('copied files win over text on the clipboard', () => {
        const cb = FakeClipboard.withFiles([file('withtext.png')], { text: 'withtext.png' })
        assert.deepEqual(summary(collect(cb)), ['withtext.png'])
    })
})

describe('remote file name base', () => {
    const baseOf = (name: string) => upload(collect(FakeClipboard.withFiles([file(name)]))[0]).base

    test('replaces runs of unsafe characters with _ and trims them at the ends', () => {
        assert.equal(baseOf('My Photo (1).png'), 'My_Photo_1')
        assert.equal(baseOf('-keep_these-.png'), '-keep_these-')
    })

    test('is at most 32 characters', () => {
        assert.equal(baseOf('a'.repeat(40) + '.png'), 'a'.repeat(32))
    })

    test('falls back to "img" when nothing safe is left', () => {
        assert.equal(baseOf('日本語.png'), 'img')
    })
})

describe('pixels (screenshot / copied image)', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

    test('uploads the image as clip.png', async () => {
        const items = collect(new FakeClipboard({ image: png }))
        assert.deepEqual(summary(items), ['clip.png'])
        assert.deepEqual(await upload(items[0]).load(), png)
    })

    test('does nothing when the clipboard also holds text', () => {
        assert.deepEqual(collect(new FakeClipboard({ image: png, text: 'caption' })), [])
    })

    test('does nothing for an empty image', () => {
        assert.deepEqual(collect(new FakeClipboard({ image: Buffer.alloc(0) })), [])
    })
})

test('no clipboard or a failing clipboard yields nothing', () => {
    assert.deepEqual(collectItems(null), [])
    assert.deepEqual(collect(new FakeClipboard({ throws: true })), [])
})

test('every extension that reaches the remote command line is plain lowercase alphanumeric', () => {
    // The extension is interpolated unquoted into `sh -c '...' sh <base> <ext>` on the host.
    // Relaxing the image allowlist must not let anything else through.
    const names = ['x.png', 'y.JPEG', 'z.tiff', 'evil.$(reboot)', 'semi.png;rm', 'space.p ng', 'notes.txt']
    for (const item of collect(FakeClipboard.withFiles(names.map(n => file(n))))) {
        assert.match(upload(item).ext, /^[a-z0-9]+$/)
        assert.match(upload(item).base, /^[A-Za-z0-9_-]+$/)
    }
})
