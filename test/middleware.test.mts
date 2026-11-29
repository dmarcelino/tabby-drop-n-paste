// Ctrl+V reaching the session as 0x16 (Windows/Linux, and Ctrl+V on macOS).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, type RecordingSubject } from './helpers/load-plugin.mts'
import { FakeClipboard, FakeSshConnection, FakeTab, waitFor } from './helpers/fakes.mts'

const { DropNPasteMiddleware, useConfig } = loadPlugin().plugin
const CTRL_V = Buffer.from([0x16])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const hostOk = () => new FakeSshConnection({ stdout: 'ok {TOKEN} /remote/p\n' })

function setup ({ clipboard = new FakeClipboard({ image: PNG }), tab = new FakeTab({ ssh: hostOk() }) } = {}) {
    const mw = new DropNPasteMiddleware(tab, () => clipboard)
    // The stubbed SessionMiddleware records everything sent to the session.
    const output = (mw as unknown as { outputToSession: RecordingSubject }).outputToSession
    const sent = () => output.values.map(v => Buffer.from(v as Buffer).toString())
    return { mw, tab, sent }
}

test('passes ordinary keystrokes straight through', () => {
    const { mw, sent } = setup()
    mw.feedFromTerminal(Buffer.from('ls -la\r'))
    assert.deepEqual(sent(), ['ls -la\r'])
})

test('passes Ctrl+V through when the clipboard has nothing to upload', () => {
    const { mw, sent } = setup({ clipboard: new FakeClipboard({ text: 'hello' }) })
    mw.feedFromTerminal(CTRL_V)
    assert.deepEqual(sent(), ['\x16'])
})

test('does not treat 0x16 inside a longer chunk as Ctrl+V', () => {
    const { mw, sent } = setup()
    mw.feedFromTerminal(Buffer.from('a\x16b'))
    assert.deepEqual(sent(), ['a\x16b'])
})

test('replaces Ctrl+V with the uploaded path when the clipboard has an image', async () => {
    const { mw, sent } = setup()
    mw.feedFromTerminal(CTRL_V)
    assert.equal(mw.busy, true)
    await waitFor(() => !mw.busy)
    assert.deepEqual(sent(), ['/remote/p/clipboard.png '])
})

test('Ctrl+V with "Pasted files go to" the terminal\'s current folder: uses the folder this session reported and types the final path', async () => {
    const conn = new FakeSshConnection({ stdout: 'start {TOKEN}\nitem {TOKEN} clipboard.png/clipboard_2.png\nok {TOKEN} /srv/app\n' })
    const { mw, sent } = setup({ tab: new FakeTab({ ssh: conn }) })
    mw.feedFromSession(Buffer.from('\x1b]1337;CurrentDir=/srv/app\x07'))
    useConfig({ store: { dropNPaste: { pasteTarget: 'terminal-folder' } } })
    try {
        mw.feedFromTerminal(CTRL_V)
        await waitFor(() => !mw.busy)
    } finally { useConfig(null) }
    assert.match(conn.channels[0].execs[0], / 7 \/srv\/app ''$/)
    assert.deepEqual(sent(), ['/srv/app/clipboard_2.png '])
})

test('holds keystrokes typed during the upload and sends them after the path, in order', async () => {
    const { mw, sent } = setup()
    mw.feedFromTerminal(CTRL_V)
    mw.feedFromTerminal(Buffer.from('a'))
    mw.feedFromTerminal(Buffer.from('b'))
    assert.deepEqual(sent(), [])
    await waitFor(() => !mw.busy)
    assert.deepEqual(sent(), ['/remote/p/clipboard.png ', 'a', 'b'])
})

test('passes Ctrl+V through when the tab is not connected to an SSH host', async () => {
    const { mw, sent } = setup({ tab: new FakeTab() })
    mw.feedFromTerminal(CTRL_V)
    await waitFor(() => !mw.busy)
    assert.deepEqual(sent(), ['\x16'])
})

test('passes Ctrl+V through and reports the error when the upload fails', async () => {
    const tab = new FakeTab({ ssh: new FakeSshConnection({ stderr: 'tar not found on host\n' }) })
    const { mw, sent } = setup({ tab })
    mw.feedFromTerminal(CTRL_V)
    await waitFor(() => !mw.busy)
    assert.deepEqual(sent(), ['\x16'])
    assert.deepEqual(tab.notesOf('error'), ['Paste failed: tar not found on host'])
})

test('uses bracketed paste for the path when the app enabled it', async () => {
    const { mw, sent } = setup({ tab: new FakeTab({ ssh: hostOk(), bracketed: true }) })
    mw.feedFromTerminal(CTRL_V)
    await waitFor(() => !mw.busy)
    assert.deepEqual(sent(), ['\x1b[200~/remote/p/clipboard.png \x1b[201~'])
})
