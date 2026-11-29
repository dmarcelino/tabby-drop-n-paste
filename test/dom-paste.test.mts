// macOS can deliver Cmd+V as a native DOM "paste" event on xterm's textarea.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeClipboard, FakeDocument, FakeSshConnection, FakeTab, tick, waitFor, type FakeTabOptions } from './helpers/fakes.mts'

const fakeDocument = new FakeDocument()
;(globalThis as { document?: unknown }).document = fakeDocument // must exist before the plugin loads

const { electron, createDecorator } = loadPlugin()

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const hostOk = () => new FakeSshConnection({ stdout: 'ok {TOKEN} /remote/p\n' })

function hooked (opts?: FakeTabOptions) {
    const tab = new FakeTab(opts)
    const decorator = createDecorator()
    decorator.hookPaste(tab)
    decorator.hookDomPaste(tab)
    return tab
}

test('installs diagnostic listeners at load time', () => {
    assert.equal(fakeDocument.count('keydown'), 1)
    assert.equal(fakeDocument.count('paste'), 1)
})

test('image pasted on the terminal: takes over the event and uploads', async () => {
    electron.clipboard = new FakeClipboard({ image: PNG })
    const tab = hooked({ ssh: hostOk() })
    const ev = fakeDocument.dispatch('paste', tab.textarea)
    assert.equal(ev.defaultPrevented, true)
    assert.equal(ev.propagationStopped, true)
    await waitFor(() => tab.inputs.length === 1)
    assert.deepEqual(tab.inputs, ['/remote/p/clipboard.png '])
})

test('paste events on other elements are left alone', async () => {
    electron.clipboard = new FakeClipboard({ image: PNG })
    const conn = hostOk()
    hooked({ ssh: conn })
    const ev = fakeDocument.dispatch('paste', { tagName: 'INPUT', className: 'search' })
    assert.equal(ev.defaultPrevented, false)
    await tick()
    assert.equal(conn.channels.length, 0)
})

test('text: the event is left to xterm', async () => {
    electron.clipboard = new FakeClipboard({ text: 'hello' })
    const tab = hooked({ ssh: hostOk() })
    const ev = fakeDocument.dispatch('paste', tab.textarea)
    assert.equal(ev.defaultPrevented, false)
    await tick()
    assert.equal(tab.pasteCalls, 0)
    assert.deepEqual(tab.inputs, [])
})

test('the DOM event right after a handled tab.paste() is swallowed: one upload, not two', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
    electron.clipboard = new FakeClipboard({ image: PNG })
    const conn = hostOk()
    const tab = hooked({ ssh: conn })
    await tab.paste()
    t.mock.timers.tick(1499)
    const ev = fakeDocument.dispatch('paste', tab.textarea)
    assert.equal(ev.defaultPrevented, true)
    await tick()
    assert.equal(conn.channels.length, 1)
    assert.deepEqual(tab.inputs, ['/remote/p/clipboard.png '])

    t.mock.timers.tick(2)
    fakeDocument.dispatch('paste', tab.textarea)
    await waitFor(() => tab.inputs.length === 2)
    assert.equal(conn.channels.length, 2, 'after 1.5 s a DOM paste uploads again')
})

test('a DOM paste while an upload is running is swallowed', async () => {
    electron.clipboard = new FakeClipboard({ image: PNG })
    const conn = hostOk()
    const tab = hooked({ ssh: conn })
    const running = tab.paste()
    const ev = fakeDocument.dispatch('paste', tab.textarea)
    assert.equal(ev.defaultPrevented, true)
    await running
    assert.equal(conn.channels.length, 1)
})

test('hooking twice adds one listener; closing the tab removes it', () => {
    const before = fakeDocument.count('paste')
    const tab = new FakeTab()
    const decorator = createDecorator()
    decorator.hookDomPaste(tab)
    decorator.hookDomPaste(tab)
    assert.equal(fakeDocument.count('paste'), before + 1)
    tab.destroyed$.next(undefined)
    assert.equal(fakeDocument.count('paste'), before)
})
