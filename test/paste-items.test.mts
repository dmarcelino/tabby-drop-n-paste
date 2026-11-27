// What reaches the terminal after upload: the remote path(s), as bracketed paste when enabled.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeTab, asTab } from './helpers/fakes.mts'
import type { ClipItem, PluginTab, Transport, UploadItem } from '../src/types.ts'

const { pasteItems } = loadPlugin().plugin
const item = (base: string, ext = 'png'): UploadItem => ({ base, ext, load: async () => Buffer.from('x') })
const okTransport: Transport = { kind: 'tabby-ssh', upload: async it => `/remote/${it.base}.${it.ext}` }

async function run (tab: PluginTab, items: ClipItem[], transport: Transport = okTransport) {
    const emitted: Buffer[] = []
    const ok = await pasteItems(tab, items, buf => emitted.push(buf), transport)
    return { ok, emitted: emitted.map(b => { assert.ok(Buffer.isBuffer(b)); return b.toString() }) }
}

test('wraps each path in bracketed paste markers when the app enabled bracketed paste', async () => {
    const r = await run(new FakeTab({ bracketed: true }), [item('a')])
    assert.equal(r.ok, true)
    assert.deepEqual(r.emitted, ['\x1b[200~/remote/a.png \x1b[201~'])
})

test('types the plain path followed by a space otherwise', async () => {
    const r = await run(new FakeTab({ bracketed: false }), [item('a')])
    assert.deepEqual(r.emitted, ['/remote/a.png '])
})

test('treats a tab without a frontend as not bracketed', async () => {
    const tab = new FakeTab()
    delete tab.frontend
    assert.deepEqual((await run(tab, [item('a')])).emitted, ['/remote/a.png '])
})

test('sends several paths in one write, one bracketed paste each', async () => {
    const tab = new FakeTab({ bracketed: true })
    const r = await run(tab, [item('a'), item('b', 'jpg')])
    assert.deepEqual(r.emitted, ['\x1b[200~/remote/a.png \x1b[201~\x1b[200~/remote/b.jpg \x1b[201~'])
    assert.deepEqual(tab.notesOf('notice'), ['2 images saved on host'])
})

test('confirms a single upload with its remote path', async () => {
    const tab = new FakeTab()
    await run(tab, [item('a')])
    assert.deepEqual(tab.notesOf('notice'), ['Image saved on host: /remote/a.png'])
})

test('reports unusable items and failed uploads, and still pastes the rest', async () => {
    const tab = new FakeTab()
    const transport: Transport = { kind: 'tabby-ssh', upload: async it => { if (it.base === 'bad') { throw new Error('disk full') } return `/remote/${it.base}.png` } }
    const r = await run(tab, [{ error: 'huge.png is larger than 50 MB' }, item('bad'), item('good')], transport)
    assert.equal(r.ok, true)
    assert.deepEqual(r.emitted, ['/remote/good.png '])
    assert.deepEqual(tab.notesOf('error'), ['Image paste: huge.png is larger than 50 MB', 'Image paste failed: disk full'])
})

test('pastes nothing and returns false when every upload fails', async () => {
    const tab = new FakeTab()
    const r = await run(tab, [item('a')], { kind: 'tabby-ssh', upload: async () => { throw new Error('boom') } })
    assert.equal(r.ok, false)
    assert.deepEqual(r.emitted, [])
    assert.deepEqual(tab.notesOf('notice'), [])
})

test('uploads items one after another, in clipboard order', async () => {
    const order: string[] = []
    const transport: Transport = { kind: 'tabby-ssh', upload: async it => { order.push(`start ${it.base}`); await new Promise(r => setImmediate(r)); order.push(`end ${it.base}`); return `/r/${it.base}` } }
    await run(new FakeTab(), [item('a'), item('b')], transport)
    assert.deepEqual(order, ['start a', 'end a', 'start b', 'end b'])
})

test('without a transport, reports that the tab is not connected and returns false', async () => {
    const notes: string[] = []
    const tab = asTab({ notifications: { error: (m: string) => notes.push(m) } }) // no sshSession, no session
    const emitted: Buffer[] = []
    assert.equal(await pasteItems(tab, [item('a')], b => emitted.push(b)), false)
    assert.deepEqual(notes, ['Image paste: this tab is not connected to an SSH host'])
    assert.deepEqual(emitted, [])
})
