import { test, describe, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeClipboard, tempDir } from './helpers/fakes.mts'
import type { ClipItem } from '../src/types.ts'

const { collectItems, preparePaste } = loadPlugin().plugin
const MB = 1024 * 1024
let dir: string
const file = (name: string, content: string | Buffer = 'x') => { const p = path.join(dir, name); fs.writeFileSync(p, content); return p }
const folder = (name: string) => { const p = path.join(dir, name); fs.mkdirSync(p, { recursive: true }); return p }
const collect = (cb: FakeClipboard) => collectItems(cb, 'darwin')
const summary = (items: ClipItem[]) => items.map(i => i.kind === 'path' ? path.basename(i.path) : 'pixels')

before(() => { dir = tempDir() })

describe('copied files and folders', () => {
    test('uploads files of any type, not just images', () => {
        const names = ['report.pdf', 'notes.txt', 'data.csv', 'noext', 'shot.PNG', 'archive.tar.gz', '.env']
        assert.deepEqual(summary(collect(FakeClipboard.withFiles(names.map(n => file(n))))), names)
    })

    test('keeps the local path of every item, untouched', () => {
        const p = file('My Photo (1).png')
        assert.deepEqual(collect(FakeClipboard.withFiles([p])), [{ kind: 'path', path: p }])
    })

    test('uploads copied folders', () => {
        const f = folder('assets')
        fs.writeFileSync(path.join(f, 'a.svg'), '<svg/>')
        assert.deepEqual(summary(collect(FakeClipboard.withFiles([f]))), ['assets'])
    })

    test('uploads empty files', () => {
        assert.deepEqual(summary(collect(FakeClipboard.withFiles([file('empty.txt', '')]))), ['empty.txt'])
    })

    test('keeps a mixed selection whole, in clipboard order', () => {
        const cb = FakeClipboard.withFiles([file('notes.txt'), file('shot.png'), folder('src')])
        assert.deepEqual(summary(collect(cb)), ['notes.txt', 'shot.png', 'src'])
    })

    test('skips files that no longer exist and broken symlinks', { skip: process.platform === 'win32' }, () => {
        const broken = path.join(dir, 'broken-link')
        fs.symlinkSync(path.join(dir, 'nowhere'), broken)
        const cb = FakeClipboard.withFiles([path.join(dir, 'gone.png'), broken, file('real.png')])
        assert.deepEqual(summary(collect(cb)), ['real.png'])
    })

    test('skips copied sockets, devices and FIFOs', { skip: process.platform === 'win32' }, () => {
        const fifo = path.join(dir, 'a-fifo')
        execFileSync('mkfifo', [fifo])
        assert.deepEqual(summary(collect(FakeClipboard.withFiles([fifo, file('ok.txt')]))), ['ok.txt'])
    })

    test('returns nothing when every copied file is gone, so paste stays normal', () => {
        assert.deepEqual(collect(FakeClipboard.withFiles([path.join(dir, 'gone.txt')])), [])
    })

    test('copied files win over text on the clipboard', () => {
        const cb = FakeClipboard.withFiles([file('withtext.pdf')], { text: 'withtext.pdf' })
        assert.deepEqual(summary(collect(cb)), ['withtext.pdf'])
    })
})

describe('pixels (screenshot / copied image)', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

    test('uploads the image as PNG pixels', () => {
        const items = collect(new FakeClipboard({ image: png }))
        assert.deepEqual(summary(items), ['pixels'])
        assert.deepEqual(items[0].kind === 'pixels' && items[0].png(), png)
    })

    test('is named clipboard.png in the paste', async () => {
        const p = await preparePaste(collect(new FakeClipboard({ image: png })))
        assert.deepEqual(p.names, ['clipboard.png'])
        await p.cleanup()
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

describe('limits per paste (checked before anything is sent)', () => {
    const sparse = (name: string, size: number) => { const p = path.join(dir, name); fs.writeFileSync(p, ''); fs.truncateSync(p, size); return p }
    const prepare = (paths: string[]) => preparePaste(paths.map(p => ({ kind: 'path' as const, path: p })))

    test('accepts exactly 100 MB', async () => {
        const p = await prepare([sparse('limit.bin', 100 * MB)])
        assert.deepEqual(p.names, ['limit.bin'])
        assert.ok(p.archive.bytes >= 100 * MB)
    })

    test('refuses 100 MB + 1 byte, counting every file of the paste', async () => {
        await assert.rejects(prepare([sparse('big.bin', 100 * MB + 1)]), { message: 'more than 100 MB (the limit for one paste)' })
        await assert.rejects(prepare([sparse('half1.bin', 50 * MB), sparse('half2.bin', 50 * MB + 1)]), /more than 100 MB/)
    })

    test('accepts 1,000 files and refuses 1,001, counting files inside folders', async () => {
        const many = folder('many')
        for (let i = 0; i < 1000; i++) { fs.writeFileSync(path.join(many, `f${i}.txt`), '') }
        assert.deepEqual((await prepare([many])).names, ['many'])
        await assert.rejects(prepare([many, file('one-more.txt')]), { message: 'more than 1,000 files (the limit for one paste)' })
        fs.mkdirSync(path.join(many, 'sub'))
        fs.writeFileSync(path.join(many, 'sub', 'deep.txt'), '')
        await assert.rejects(prepare([many]), /more than 1,000 files/)
    })

    test('stops walking as soon as a limit is exceeded', async () => {
        const huge = folder('huge')
        for (let i = 0; i < 5000; i++) { fs.writeFileSync(path.join(huge, `f${String(i).padStart(4, '0')}.txt`), '') }
        const unreadable = folder('huge/zzz-unreadable')
        fs.chmodSync(unreadable, 0o000) // sorted last: reading it would fail with EACCES
        try {
            await assert.rejects(prepare([huge]), /more than 1,000 files/)
        } finally { fs.chmodSync(unreadable, 0o700) }
    })
})
