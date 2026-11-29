// tab.paste(): Cmd+V, Ctrl+Shift+V, Shift+Insert, right/middle click.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, type StubTerminalDecorator } from './helpers/load-plugin.mts'
import fs from 'node:fs'
import path from 'node:path'
import { FakeClipboard, FakeSshConnection, FakeTab, tempDir, tick, waitFor, type FakeTabOptions } from './helpers/fakes.mts'

const { plugin, electron, createDecorator, config, root } = loadPlugin()
const { DropNPasteMiddleware } = plugin
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const hostOk = () => new FakeSshConnection({ stdout: 'ok {TOKEN} /remote/p\n' })
type TabbyTab = Parameters<ReturnType<typeof createDecorator>['attach']>[0]
const attach = (tab: FakeTab, decorator = createDecorator()) => { decorator.attach(tab as unknown as TabbyTab); return decorator }

// Must run first: the "plugin is active" notice is shown once per Tabby window (module state).
test('attach: announces the plugin once, 1.5 s after the first tab', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const decorator = createDecorator()
    const tab = new FakeTab()
    attach(tab, decorator)
    t.mock.timers.tick(1499)
    assert.deepEqual(tab.notesOf('info'), [])
    t.mock.timers.tick(1)
    assert.equal(tab.notesOf('info').length, 1)
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    assert.ok(tab.notesOf('info')[0].startsWith(`tabby-drop-n-paste ${version} is active`), tab.notesOf('info')[0])
    assert.match(tab.notesOf('info')[0], /drop or paste files, folders and screenshots/)

    const second = new FakeTab()
    attach(second, decorator)
    t.mock.timers.tick(1500)
    assert.deepEqual(second.notesOf('info'), [])
})

// Real timers from here on: node's mocked setTimeout does not fire a 0 ms timer queued
// behind the 1.5 s announce timer, so the next-tick behaviour is checked for real.
const nextTimer = () => new Promise(resolve => setTimeout(resolve, 5))

test('attach: hooks paste, adds the middleware on the next tick, re-adds it on session change', async () => {
    const tab = new FakeTab()
    const original = tab.paste
    const decorator = attach(tab)
    assert.notEqual(tab.paste, original)

    assert.equal(tab.session!.middleware.length, 0, 'middleware is added on the next tick')
    await nextTimer()
    assert.equal(tab.session!.middleware.length, 1)
    assert.ok(tab.session!.middleware[0] instanceof DropNPasteMiddleware)
    assert.equal((decorator as unknown as StubTerminalDecorator).subscriptions.length, 1)

    tab.session = { middleware: [] }
    tab.sessionChanged$.next(undefined)
    assert.equal(tab.session.middleware.length, 1)
})

test('attach: ignores a tab without a session', async () => {
    const tab = new FakeTab()
    delete tab.session
    attach(tab)
    await nextTimer()
    assert.equal(tab.session, undefined)
})

test('hookPaste is idempotent', () => {
    const decorator = createDecorator()
    const tab = new FakeTab()
    decorator.hookPaste(tab)
    const hooked = tab.paste
    decorator.hookPaste(tab)
    assert.equal(tab.paste, hooked)
})

describe('tab.paste()', () => {
    const hooked = (opts?: FakeTabOptions) => { const tab = new FakeTab(opts); createDecorator().hookPaste(tab); return tab }

    test('text: normal paste', async () => {
        electron.clipboard = new FakeClipboard({ text: 'hello' })
        const tab = hooked({ ssh: hostOk() })
        await tab.paste()
        assert.equal(tab.pasteCalls, 1)
        assert.deepEqual(tab.inputs, [])
        await tick()
        assert.deepEqual(tab.notesOf('info'), [])
    })

    test('image in an SSH tab: uploads and types the path instead of pasting', async () => {
        electron.clipboard = new FakeClipboard({ image: PNG })
        const tab = hooked({ ssh: hostOk() })
        await tab.paste()
        assert.equal(tab.pasteCalls, 0)
        assert.deepEqual(tab.inputs, ['/remote/p/clipboard.png '])
    })

    test('image with bracketed paste on: path sent as a bracketed paste', async () => {
        electron.clipboard = new FakeClipboard({ image: PNG })
        const tab = hooked({ ssh: hostOk(), bracketed: true })
        await tab.paste()
        assert.deepEqual(tab.inputs, ['\x1b[200~/remote/p/clipboard.png \x1b[201~'])
    })

    test('image in a tab without SSH: normal paste, no error', async () => {
        electron.clipboard = new FakeClipboard({ image: PNG })
        const tab = hooked()
        await tab.paste()
        assert.equal(tab.pasteCalls, 1)
        assert.deepEqual(tab.notesOf('error'), [])
    })

    test('upload fails: error shown, then normal paste', async () => {
        electron.clipboard = new FakeClipboard({ image: PNG })
        const tab = hooked({ ssh: new FakeSshConnection({ stdout: 'nope\n' }) })
        await tab.paste()
        assert.equal(tab.pasteCalls, 1)
        assert.deepEqual(tab.notesOf('error'), ['Paste failed: nope'])
        assert.deepEqual(tab.inputs, [])
    })

    test('a second paste while uploading is ignored (one upload, one path)', async () => {
        electron.clipboard = new FakeClipboard({ image: PNG })
        const conn = hostOk()
        const tab = hooked({ ssh: conn })
        const first = tab.paste()
        const second = tab.paste()
        await Promise.all([first, second])
        assert.equal(conn.channels.length, 1)
        assert.deepEqual(tab.inputs, ['/remote/p/clipboard.png '])
        assert.equal(tab.pasteCalls, 0)
        await tab.paste()
        assert.equal(conn.channels.length, 2, 'pasting works again once the upload is done')
    })

    test('empty clipboard in an SSH tab: explains why, then normal paste', async () => {
        electron.clipboard = new FakeClipboard()
        const tab = hooked({ ssh: hostOk() })
        await tab.paste()
        assert.equal(tab.pasteCalls, 1)
        await waitFor(() => tab.notesOf('info').length > 0)
        assert.match(tab.notesOf('info')[0], /^Paste: clipboard is empty/)
    })

    test('clipboard with only unusable formats: lists them', async () => {
        electron.clipboard = new FakeClipboard({ formats: { 'text/html': '<b>x</b>' } })
        const tab = hooked({ ssh: hostOk() })
        await tab.paste()
        await waitFor(() => tab.notesOf('info').length > 0)
        assert.deepEqual(tab.notesOf('info'), ['Paste: clipboard has no text, copied files or image (formats: text/html)'])
    })

    test('copied file in an SSH tab: uploads it and types its path', async () => {
        const dir = tempDir()
        fs.writeFileSync(path.join(dir, 'report.pdf'), '%PDF')
        electron.clipboard = FakeClipboard.withFiles([path.join(dir, 'report.pdf')], { text: 'report.pdf' })
        const tab = hooked({ ssh: hostOk() })
        await tab.paste()
        assert.equal(tab.pasteCalls, 0)
        assert.deepEqual(tab.inputs, ['/remote/p/report.pdf '])
        assert.deepEqual(tab.notesOf('notice'), ['Saved on server: /remote/p/report.pdf'])
    })

    test('copied file with "Pasted files go to" the terminal\'s current folder: sends the reported folder and types the final path', async () => {
        const dir = tempDir()
        fs.writeFileSync(path.join(dir, 'report.pdf'), '%PDF')
        electron.clipboard = FakeClipboard.withFiles([path.join(dir, 'report.pdf')], { text: 'report.pdf' })
        const conn = new FakeSshConnection({ stdout: 'start {TOKEN}\nitem {TOKEN} report.pdf/report_2.pdf\nok {TOKEN} /home/u/proj\n' })
        const tab = hooked({ ssh: conn })
        new DropNPasteMiddleware(tab).feedFromSession(Buffer.from('\x1b]1337;CurrentDir=/home/u/proj\x07'))
        config.store.dropNPaste.pasteTarget = 'terminal-folder'
        try {
            await tab.paste()
        } finally { config.store.dropNPaste.pasteTarget = 'upload-folder' }
        assert.match(conn.channels[0].execs[0], / 7 \/home\/u\/proj ''$/)
        assert.deepEqual(tab.inputs, ['/home/u/proj/report_2.pdf '])
        assert.deepEqual(tab.notesOf('notice'), ['Copied to /home/u/proj/report_2.pdf'])
    })

    test('copied files that no longer exist: normal paste', async () => {
        electron.clipboard = FakeClipboard.withFiles(['/nonexistent-tabby-drop-n-paste/notes.txt'], { text: 'notes.txt' })
        const conn = hostOk()
        const tab = hooked({ ssh: conn })
        await tab.paste()
        assert.equal(tab.pasteCalls, 1)
        assert.equal(conn.channels.length, 0)
    })

    test('empty clipboard in a local tab: normal paste, no notice', async () => {
        electron.clipboard = new FakeClipboard()
        const tab = hooked()
        await tab.paste()
        await tick(); await tick()
        assert.equal(tab.pasteCalls, 1)
        assert.deepEqual(tab.notesOf('info'), [])
    })
})
