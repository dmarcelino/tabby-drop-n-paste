// Drag-and-drop of files onto a terminal tab: which drops are claimed, the upload, the hand-back to
// Tabby's own drop, drops while busy, and the overlay.
import { test, describe, before, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { loadPlugin } from './helpers/load-plugin.mts'
import {
    FakeClipboard, FakeDocument, FakeElement, FakeSshConnection, FakeTab, dragData, fakeFile, installDragGlobals, skipHostSleep, tempDir, tick, waitFor,
    type FakeEvent, type FakeFile, type FakeTabOptions, type ScriptedHost,
} from './helpers/fakes.mts'
import type { ClipItem, PluginTab } from '../src/types.ts'

const fakeDocument = new FakeDocument()
;(globalThis as { document?: unknown }).document = fakeDocument // must exist before the plugin loads
installDragGlobals() // the hand-back builds a DataTransfer and a DragEvent

const { plugin, electron, createDecorator, config } = loadPlugin()
const { droppedItems } = plugin
const posixOnly = process.platform === 'win32' && 'needs a POSIX sh'
const FAKE_SSH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'fake-ssh.cts')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const OVERLAY = 'tabby-drop-n-paste-drop-overlay'
const MB = 1024 * 1024

let src: string
let report: string
let notes: string
let folder: string
let uploads: string
let sshLog: string

before(() => {
    skipHostSleep()
    src = tempDir()
    report = path.join(src, 'report.pdf')
    fs.writeFileSync(report, '%PDF-1.7')
    notes = path.join(src, 'notes.txt')
    fs.writeFileSync(notes, 'notes')
    folder = path.join(src, 'src')
    fs.mkdirSync(path.join(folder, 'lib'), { recursive: true })
    fs.writeFileSync(path.join(folder, 'lib', 'main.ts'), 'export {}')
    // Local tabs running `ssh` upload through a second `ssh`: here the fake one, first on PATH.
    uploads = tempDir()
    sshLog = path.join(tempDir(), 'fake-ssh.json')
    // A path on the server, which the plugin refuses with backslashes: on Windows, the same folder with /.
    config.store.dropNPaste.uploadPath = uploads.split(path.sep).join('/')
    process.env.FAKE_SSH_LOG = sshLog
    if (process.platform !== 'win32') {
        const bin = tempDir()
        fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE_SSH}" "$@"\n`, { mode: 0o755 })
        process.env.PATH = bin + path.delimiter + process.env.PATH
    }
})

const hostOk = () => new FakeSshConnection({ stdout: 'ok {TOKEN} /remote/p\n' })
const sshTabRunning = (dest: string) => ({ childProcesses: [{ command: 'ssh', pid: 999999, arguments: [dest] }] })
const plainLocal = { childProcesses: [{ command: 'zsh', pid: 1 }] }

/** A builtin SSH connection that does not open a channel until open() is called: keeps the tab busy. */
class GatedSsh extends FakeSshConnection {
    open!: () => void
    gate = new Promise<void>(resolve => { this.open = resolve })
    constructor (behaviour: ScriptedHost = { stdout: 'ok {TOKEN} /remote/p\n' }) { super(behaviour) }
    async openSessionChannel (): Promise<{ id: number }> { await this.gate; return super.openSessionChannel() }
}

/**
 * A tab with paste and drop hooked. `tabby` records the drops that reach Tabby's own drop handler
 * (it listens on the host element, so it runs after every capture listener on document), with
 * the error notifications shown by then. The tab is destroyed when the test ends.
 */
function hooked (t: TestContext, opts: FakeTabOptions = {}) {
    const tab = new FakeTab(opts)
    const decorator = createDecorator()
    decorator.hookPaste(tab)
    decorator.hookDrop(tab)
    const tabby: { ev: FakeEvent, errors: string[] }[] = []
    const tabbyDrop = (ev: FakeEvent) => { if (tab.host.contains(ev.target)) { tabby.push({ ev, errors: tab.notesOf('error') }) } }
    fakeDocument.addEventListener('drop', tabbyDrop)
    t.after(() => { fakeDocument.removeEventListener('drop', tabbyDrop); tab.destroyed$.next(undefined) })
    return { tab, tabby }
}

const drag = (type: string, target: unknown, files: unknown[] = [], types?: string[]) =>
    fakeDocument.dispatch(type, target, { dataTransfer: dragData(files, types) })

/** A whole drag: enter, over, drop (synchronously, so a local tab's lookup is still pending at the drop). */
function dropOn (target: unknown, files: unknown[], types?: string[]): FakeEvent {
    drag('dragenter', target, files, types)
    drag('dragover', target, files, types)
    return drag('drop', target, files, types)
}

/** Synthetic drops the plugin dispatched on the tab's elements (hand-backs). */
const handBacks = (tab: FakeTab) => [...tab.host.dispatched, ...tab.textarea.dispatched]
const overlayOf = (tab: FakeTab) => tab.host.children.find(c => c.className === OVERLAY)
const claimed = (ev: FakeEvent) => ev.defaultPrevented && ev.propagationStopped
const settle = async () => { for (let i = 0; i < 5; i++) { await tick() } }

describe('droppedItems (2.4)', () => {
    const summary = (items: ClipItem[]) => items.map(i => i.kind === 'path' ? path.basename(i.path) : i.kind === 'blob' ? `blob:${i.name}` : i.kind)

    test('a file with a local path becomes a path item', () => {
        assert.deepEqual(droppedItems([fakeFile('report.pdf', { path: report })]), [{ kind: 'path', path: report }])
    })

    test('a folder becomes a path item', () => {
        assert.deepEqual(droppedItems([fakeFile('src', { path: folder })]), [{ kind: 'path', path: folder }])
    })

    test('an image without a local path becomes a blob with its name, type, size and bytes', async () => {
        const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 7])
        const file = fakeFile('cat.webp', { type: 'image/webp', content: bytes })
        const [item] = droppedItems([file])
        assert.equal(item.kind, 'blob')
        if (item.kind !== 'blob') { return }
        assert.deepEqual({ name: item.name, type: item.type, size: item.size }, { name: 'cat.webp', type: 'image/webp', size: bytes.length })
        assert.equal(file.reads, 0, 'not read until uploaded')
        assert.deepEqual(Buffer.from(await item.read()), bytes)
    })

    test('a nameless, typeless blob keeps empty fields (named later by blobName)', () => {
        const [item] = droppedItems([{ name: '', type: '', size: 3, arrayBuffer: async () => new ArrayBuffer(3) }])
        assert.equal(item.kind, 'blob')
        if (item.kind === 'blob') { assert.deepEqual([item.name, item.type, item.size], ['', '', 3]) }
    })

    test('a mixed drop keeps the drop order', () => {
        const items = droppedItems([
            fakeFile('notes.txt', { path: notes }),
            fakeFile('shot.png', { type: 'image/png', content: PNG }),
            fakeFile('src', { path: folder }),
            fakeFile('report.pdf', { path: report }),
        ])
        assert.deepEqual(summary(items), ['notes.txt', 'blob:shot.png', 'src', 'report.pdf'])
    })

    test('a local path that no longer exists is skipped', () => {
        const gone = path.join(src, 'gone.txt')
        assert.deepEqual(summary(droppedItems([fakeFile('gone.txt', { path: gone }), fakeFile('report.pdf', { path: report })])), ['report.pdf'])
    })

    test('a FIFO is skipped', { skip: posixOnly }, () => {
        const fifo = path.join(tempDir(), 'pipe')
        execFileSync('mkfifo', [fifo])
        assert.deepEqual(droppedItems([fakeFile('pipe', { path: fifo })]), [])
    })

    test('local paths come from webUtils.getPathForFile', () => {
        const saved = electron.webUtils
        electron.webUtils = { getPathForFile: f => (f as FakeFile).name === 'x' ? report : '' }
        try {
            assert.deepEqual(summary(droppedItems([fakeFile('x'), fakeFile('y', { path: notes })])), ['report.pdf', 'blob:y'])
        } finally { electron.webUtils = saved }
    })

    test('without webUtils (older Electron), File.path is used', () => {
        const saved = electron.webUtils
        electron.webUtils = undefined
        try {
            assert.deepEqual(summary(droppedItems([fakeFile('report.pdf', { path: report })])), ['report.pdf'])
        } finally { electron.webUtils = saved }
    })
})

describe('catching the drop (3.3)', () => {
    test('a drop on the host of a built-in SSH tab is claimed and /remote/p/<name> is typed', async (t) => {
        const conn = hostOk()
        const { tab, tabby } = hooked(t, { ssh: conn })
        const ev = dropOn(tab.textarea, [fakeFile('report.pdf', { path: report })])
        assert.ok(claimed(ev))
        assert.equal(tabby.length, 0, 'Tabby does not type the local path')
        await waitFor(() => tab.inputs.length === 1)
        assert.deepEqual(tab.inputs, ['/remote/p/report.pdf '])
        assert.equal(conn.channels.length, 1)
        assert.deepEqual(handBacks(tab), [])
        assert.deepEqual(tab.notesOf('error'), [])
    })

    test('dragover on the host allows a copy; elsewhere it is left alone', (t) => {
        const { tab } = hooked(t, { ssh: hostOk() })
        const file = fakeFile('report.pdf', { path: report })
        const over = drag('dragover', tab.host, [file])
        assert.equal(over.defaultPrevented, true)
        assert.equal(over.dataTransfer?.dropEffect, 'copy')
        const outside = drag('dragover', new FakeElement(), [file])
        assert.equal(outside.defaultPrevented, false)
        assert.equal(outside.dataTransfer?.dropEffect, 'none')
    })

    test('a drop outside the host is not touched', async (t) => {
        const conn = hostOk()
        const { tab } = hooked(t, { ssh: conn })
        const elsewhere = new FakeElement()
        const file = fakeFile('report.pdf', { path: report })
        const ev = dropOn(elsewhere, [file])
        assert.equal(ev.defaultPrevented, false)
        assert.equal(ev.propagationStopped, false)
        await settle()
        assert.equal(conn.channels.length, 0)
        assert.deepEqual(tab.inputs, [])
        assert.deepEqual(elsewhere.dispatched, [])
    })

    test('with two tabs, the drop goes to the tab under the cursor', async (t) => {
        const left = hooked(t, { ssh: hostOk() })
        const right = hooked(t, { ssh: hostOk() })
        dropOn(right.tab.textarea, [fakeFile('report.pdf', { path: report })])
        await waitFor(() => right.tab.inputs.length === 1)
        assert.deepEqual(right.tab.inputs, ['/remote/p/report.pdf '])
        await settle()
        assert.deepEqual(left.tab.inputs, [])
        assert.equal((left.tab.sshSession!.ssh as FakeSshConnection).channels.length, 0)
    })

    test('listeners are added once per tab and gone after destroyed$', () => {
        const types = ['dragenter', 'dragover', 'dragleave', 'dragend', 'drop']
        const counts = () => types.map(type => fakeDocument.count(type))
        const before = counts()
        const tab = new FakeTab({ ssh: hostOk() })
        const decorator = createDecorator()
        decorator.hookDrop(tab)
        decorator.hookDrop(tab)
        assert.deepEqual(counts(), before.map(n => n + 1))
        tab.destroyed$.next(undefined)
        assert.deepEqual(counts(), before)
    })

    test('a tab without a host element is not hooked', () => {
        const before = fakeDocument.count('drop')
        const tab = new FakeTab({ ssh: hostOk() })
        tab.content = null
        createDecorator().hookDrop(tab)
        assert.equal(fakeDocument.count('drop'), before)
        assert.equal((tab as PluginTab).__dropNPasteDrop, undefined)
    })
})

describe('which drops are claimed (3.4)', () => {
    test('a text-only drop is untouched', async (t) => {
        const conn = hostOk()
        const { tab, tabby } = hooked(t, { ssh: conn })
        const ev = dropOn(tab.host, [], ['text/plain', 'text/uri-list'])
        assert.equal(ev.defaultPrevented, false)
        assert.equal(ev.propagationStopped, false)
        assert.deepEqual(tabby.map(x => x.ev), [ev])
        await settle()
        assert.equal(conn.channels.length, 0)
        assert.deepEqual(handBacks(tab), [])
    })

    test('a drop that lists Files but carries none is left to Tabby', async (t) => {
        const conn = hostOk()
        const { tab, tabby } = hooked(t, { ssh: conn })
        const ev = dropOn(tab.host, [], ['Files'])
        assert.equal(ev.defaultPrevented, false)
        assert.equal(ev.propagationStopped, false)
        assert.deepEqual(tabby.map(x => x.ev), [ev])
        await settle()
        assert.equal(conn.channels.length, 0)
    })

    test('a drop on a local tab whose lookup resolved to null is not claimed', async (t) => {
        const { tab, tabby } = hooked(t, plainLocal)
        const file = fakeFile('report.pdf', { path: report })
        drag('dragenter', tab.host, [file])
        await settle() // the lookup has finished: no ssh in this tab
        drag('dragover', tab.host, [file])
        const ev = drag('drop', tab.host, [file])
        assert.equal(ev.defaultPrevented, false)
        assert.equal(ev.propagationStopped, false)
        assert.deepEqual(tabby.map(x => x.ev), [ev], 'Tabby gets the original drop')
        await settle()
        assert.deepEqual(handBacks(tab), [], 'nothing re-dispatched')
        assert.deepEqual(tab.notes, [])
    })

    test('a drop with no prior dragenter still works', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk() })
        const ev = drag('drop', tab.host, [fakeFile('report.pdf', { path: report })])
        assert.ok(claimed(ev))
        await waitFor(() => tab.inputs.length === 1)
        assert.deepEqual(tab.inputs, ['/remote/p/report.pdf '])
    })

    test('a local tab running ssh uploads through the system ssh transport', { skip: posixOnly }, async (t) => {
        const { tab, tabby } = hooked(t, sshTabRunning('myhost'))
        const ev = dropOn(tab.host, [fakeFile('report.pdf', { path: report })])
        assert.ok(claimed(ev))
        await waitFor(() => tab.inputs.length === 1, { timeoutMs: 15000 })
        const m = /^(\S+\/\d{8}-\d{6}-\d+\/report\.pdf) $/.exec(tab.inputs[0])
        assert.ok(m, JSON.stringify(tab.inputs[0]))
        assert.equal(fs.realpathSync(path.dirname(path.dirname(m[1]))), fs.realpathSync(uploads))
        assert.equal(fs.readFileSync(m[1], 'utf8'), '%PDF-1.7')
        const { args } = JSON.parse(fs.readFileSync(sshLog, 'utf8')) as { args: string[] }
        assert.ok(args.includes('myhost'), JSON.stringify(args))
        assert.equal(tabby.length, 0)
        assert.deepEqual(handBacks(tab), [])
    })
})

describe('hand-back to Tabby (3.5)', () => {
    test('a local tab without ssh whose lookup was pending gets a hand-back and no notification', async (t) => {
        const { tab, tabby } = hooked(t, plainLocal)
        const files = [fakeFile('report.pdf', { path: report }), fakeFile('src', { path: folder })]
        const ev = dropOn(tab.host, files)
        assert.ok(claimed(ev), 'claimed while the lookup is pending')
        assert.equal(tabby.length, 0)
        await waitFor(() => handBacks(tab).length === 1)
        const [back] = handBacks(tab)
        assert.equal(back.type, 'drop')
        assert.equal(back.target, tab.host, 'on the original target')
        assert.deepEqual(back.dataTransfer?.files, files)
        assert.ok(back.dataTransfer?.files.every((f, i) => f === files[i]), 'the same File objects')
        assert.deepEqual(back.dataTransfer?.types, ['Files'])
        assert.deepEqual(tabby.map(x => x.ev), [back])
        assert.deepEqual(tab.notes, [])
        assert.deepEqual(tab.inputs, [])
    })

    test('a host without tar shows "tar not found on host", then hands back', async (t) => {
        const conn = new FakeSshConnection({ stderr: 'tar not found on host', exitOnExec: true })
        const { tab, tabby } = hooked(t, { ssh: conn })
        const file = fakeFile('report.pdf', { path: report })
        assert.ok(claimed(dropOn(tab.textarea, [file])))
        await waitFor(() => tabby.length === 1)
        assert.equal(tabby[0].ev.target, tab.textarea)
        assert.deepEqual(tabby[0].ev.dataTransfer?.files, [file])
        assert.deepEqual(tabby[0].errors, ['Drop failed: tar not found on host'], 'notified before the hand-back')
        assert.deepEqual(tab.notesOf('error'), ['Drop failed: tar not found on host'])
        assert.deepEqual(tab.inputs, [])
    })

    test('a limit error notifies and hands back, without reading the file', async (t) => {
        const conn = hostOk()
        const { tab, tabby } = hooked(t, { ssh: conn })
        const huge = fakeFile('huge.iso', { size: 100 * MB + 1 })
        assert.ok(claimed(dropOn(tab.host, [huge])))
        await waitFor(() => tabby.length === 1)
        assert.deepEqual(tabby[0].ev.dataTransfer?.files, [huge])
        assert.deepEqual(tabby[0].errors, ['Drop refused: more than 100 MB (the limit for one paste)'])
        assert.equal(huge.reads, 0)
        assert.equal(conn.channels.length, 0, 'nothing uploaded')
        assert.deepEqual(tab.inputs, [])
    })

    test('the hand-back event is not claimed again', async (t) => {
        // On an SSH tab, where a new drop would be claimed: the hand-back must still reach Tabby.
        const conn = new FakeSshConnection({ stderr: 'tar not found on host', exitOnExec: true })
        const { tab, tabby } = hooked(t, { ssh: conn })
        dropOn(tab.host, [fakeFile('report.pdf', { path: report })])
        await waitFor(() => handBacks(tab).length === 1)
        const [back] = handBacks(tab)
        assert.equal(back.defaultPrevented, false)
        assert.equal(back.propagationStopped, false)
        assert.deepEqual(tabby.map(x => x.ev), [back])
        await settle()
        assert.equal(handBacks(tab).length, 1, 'handed back once')
        assert.equal(conn.channels.length, 1, 'no second upload')
        assert.equal(tab.notesOf('error').length, 1)
    })

    test('a drop whose local paths are all gone is handed back without an upload', async (t) => {
        const conn = hostOk()
        const { tab, tabby } = hooked(t, { ssh: conn })
        const ev = dropOn(tab.host, [fakeFile('gone.txt', { path: path.join(src, 'gone.txt') })])
        assert.ok(claimed(ev))
        assert.equal(handBacks(tab).length, 1)
        assert.equal(tabby.length, 1)
        await settle()
        assert.equal(conn.channels.length, 0)
        assert.deepEqual(tab.notes, [])
    })
})

describe('drops while busy (3.6)', () => {
    test('a drop during a paste upload is claimed and swallowed', async (t) => {
        electron.clipboard = new FakeClipboard({ image: PNG })
        const conn = new GatedSsh()
        const { tab, tabby } = hooked(t, { ssh: conn })
        const running = tab.paste()
        const ev = dropOn(tab.host, [fakeFile('report.pdf', { path: report })])
        assert.ok(claimed(ev))
        conn.open()
        await running
        await settle()
        assert.deepEqual(tab.inputs, ['/remote/p/clipboard.png '])
        assert.equal(conn.channels.length, 1)
        assert.deepEqual(handBacks(tab), [])
        assert.equal(tabby.length, 0)
    })

    test('a drop during a drop upload is claimed and swallowed', async (t) => {
        const conn = new GatedSsh()
        const { tab, tabby } = hooked(t, { ssh: conn })
        assert.ok(claimed(dropOn(tab.host, [fakeFile('report.pdf', { path: report })])))
        await tick()
        const second = dropOn(tab.host, [fakeFile('notes.txt', { path: notes })])
        assert.ok(claimed(second))
        conn.open()
        await waitFor(() => tab.inputs.length === 1)
        await settle()
        assert.deepEqual(tab.inputs, ['/remote/p/report.pdf '])
        assert.equal(conn.channels.length, 1)
        assert.deepEqual(handBacks(tab), [])
        assert.equal(tabby.length, 0)
    })
})

describe('overlay (4.1)', () => {
    const file = () => fakeFile('report.pdf', { path: report })

    test('shown with the host name for a built-in SSH tab, over the host element', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk(), profile: { options: { host: 'myhost' } } })
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        const overlay = overlayOf(tab)!
        assert.equal(overlay.textContent, 'Drop to upload to myhost')
        assert.equal(overlay.tagName, 'DIV')
        assert.equal(overlay.style.pointerEvents, 'none')
        assert.deepEqual([overlay.style.left, overlay.style.top, overlay.style.width, overlay.style.height], ['10px', '20px', '640px', '480px'])
        drag('dragleave', tab.host, [file()])
        assert.equal(overlayOf(tab), undefined)
    })

    test('names "the SSH host" when the host is unknown', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk() })
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        assert.equal(overlayOf(tab)!.textContent, 'Drop to upload to the SSH host')
    })

    test('shown with the host name for a local tab running ssh', async (t) => {
        const { tab } = hooked(t, sshTabRunning('user@myhost'))
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        assert.equal(overlayOf(tab)!.textContent, 'Drop to upload to user@myhost')
    })

    test('not shown for a plain local tab', async (t) => {
        const { tab } = hooked(t, plainLocal)
        drag('dragenter', tab.host, [file()])
        drag('dragover', tab.host, [file()])
        await settle()
        drag('dragover', tab.host, [file()])
        assert.equal(overlayOf(tab), undefined)
    })

    test('not shown for a text drag', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk() })
        drag('dragenter', tab.host, [], ['text/plain'])
        drag('dragover', tab.host, [], ['text/plain'])
        await settle()
        drag('dragover', tab.host, [], ['text/plain'])
        assert.equal(overlayOf(tab), undefined)
    })

    test('still shown after an enter/leave pair from a child element; hidden after the final leave', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk() })
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        const overlay = overlayOf(tab)
        drag('dragenter', tab.textarea, [file()]) // entering the child...
        drag('dragleave', tab.host, [file()]) // ...leaves the parent
        await settle()
        assert.equal(overlayOf(tab), overlay)
        drag('dragleave', tab.textarea, [file()]) // out of the tab
        assert.equal(overlayOf(tab), undefined)
        assert.equal(overlay!.parent, null)
    })

    test('a dragleave elsewhere, or without files, does not hide it', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk() })
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        drag('dragleave', new FakeElement(), [file()])
        drag('dragleave', tab.host, [], ['text/plain'])
        assert.ok(overlayOf(tab))
        drag('dragleave', tab.host, [file()])
        drag('dragleave', tab.host, [file()]) // one more than entered: ignored
        assert.equal(overlayOf(tab), undefined)
    })

    test('hidden after drop', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk() })
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        drag('drop', tab.host, [file()])
        assert.equal(overlayOf(tab), undefined)
        await waitFor(() => tab.inputs.length === 1)
        assert.equal(overlayOf(tab), undefined)
    })

    test('hidden after dragend (drag cancelled), and nothing is uploaded', async (t) => {
        const conn = hostOk()
        const { tab } = hooked(t, { ssh: conn })
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        drag('dragend', tab.host, [file()])
        assert.equal(overlayOf(tab), undefined)
        await settle()
        assert.equal(overlayOf(tab), undefined)
        assert.equal(conn.channels.length, 0)
    })

    test('hidden when no dragover arrives for a second (a cancel that sends no dragleave); a later dragover shows it again', async (t) => {
        const conn = hostOk()
        const { tab } = hooked(t, { ssh: conn, profile: { options: { host: 'myhost' } } })
        drag('dragenter', tab.host, [file()])
        drag('dragover', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        await new Promise(resolve => setTimeout(resolve, 600))
        drag('dragover', tab.host, [file()]) // still dragging: the idle timer starts again
        await new Promise(resolve => setTimeout(resolve, 600))
        assert.ok(overlayOf(tab), 'kept while dragover keeps coming')
        await new Promise(resolve => setTimeout(resolve, 600))
        assert.equal(overlayOf(tab), undefined, 'gone 1 s after the last dragover')
        assert.equal(conn.channels.length, 0)
        drag('dragover', tab.host, [file()]) // the pointer is still over the tab after all
        await waitFor(() => overlayOf(tab)?.textContent === 'Drop to upload to myhost')
        drag('drop', tab.host, [file()])
        await waitFor(() => tab.inputs.length === 1)
        assert.deepEqual(tab.inputs, ['/remote/p/report.pdf '])
    })

    test('not shown when the lookup finishes after the drag has left', async (t) => {
        const { tab } = hooked(t, sshTabRunning('myhost'))
        drag('dragenter', tab.host, [file()])
        drag('dragleave', tab.host, [file()])
        await settle()
        await new Promise(resolve => setTimeout(resolve, 100)) // the lookup reads the ssh process with ps
        assert.equal(overlayOf(tab), undefined)
    })

    test('removed when the tab is destroyed', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk() })
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        tab.destroyed$.next(undefined)
        assert.equal(overlayOf(tab), undefined)
    })
})

describe('overlay while busy (4.2)', () => {
    test('dragging over a tab with a paste uploading shows "Upload in progress" at once', async (t) => {
        electron.clipboard = new FakeClipboard({ image: PNG })
        const conn = new GatedSsh()
        const { tab } = hooked(t, { ssh: conn, profile: { options: { host: 'myhost' } } })
        const running = tab.paste()
        const file = fakeFile('report.pdf', { path: report })
        drag('dragenter', tab.host, [file])
        assert.equal(overlayOf(tab)?.textContent, 'Upload in progress', 'without waiting for the lookup')
        conn.open()
        await running
        drag('dragover', tab.host, [file]) // the upload is over: the next dragover says where a drop goes
        assert.equal(overlayOf(tab)?.textContent, 'Drop to upload to myhost')
        drag('dragleave', tab.host, [file])
        assert.equal(overlayOf(tab), undefined)
    })
})

/** Sets "Dropped files go to" in the config the decorators were given, and sets it back to the upload folder when the test ends. */
const setDropTarget = (t: TestContext | null, value: 'upload-folder' | 'terminal-folder' | 'off') => {
    config.store.dropNPaste.dropTarget = value
    if (t) { t.after(() => setDropTarget(null, 'upload-folder')) }
}

describe('"Dropped files go to" Off', () => {
    const file = () => fakeFile('report.pdf', { path: report })

    test('a drop on a built-in SSH tab reaches Tabby unchanged: nothing uploaded, no notification', async (t) => {
        setDropTarget(t, 'off')
        const conn = hostOk()
        const { tab, tabby } = hooked(t, { ssh: conn })
        const ev = dropOn(tab.textarea, [file()])
        assert.equal(ev.defaultPrevented, false)
        assert.equal(ev.propagationStopped, false)
        assert.equal(tabby.length, 1, 'Tabby gets the drop')
        assert.equal(tabby[0].ev, ev, 'the same event, not a hand-back')
        await settle()
        assert.equal(conn.channels.length, 0)
        assert.deepEqual(tab.inputs, [])
        assert.deepEqual(handBacks(tab), [])
        assert.deepEqual(tab.notes, [])
    })

    test('dragging over an SSH tab shows no overlay and does not take the dragover', async (t) => {
        setDropTarget(t, 'off')
        const { tab } = hooked(t, { ssh: hostOk(), profile: { options: { host: 'myhost' } } })
        drag('dragenter', tab.host, [file()])
        const over = drag('dragover', tab.host, [file()])
        await settle()
        drag('dragover', tab.host, [file()])
        assert.equal(over.defaultPrevented, false)
        assert.equal(overlayOf(tab), undefined)
    })

    test('the transport is never looked up', async (t) => {
        setDropTarget(t, 'off')
        const { tab, tabby } = hooked(t, sshTabRunning('user@myhost'))
        let lookups = 0
        const original = tab.session!.getChildProcesses!
        tab.session!.getChildProcesses = async () => { lookups++; return original() }
        dropOn(tab.host, [file()])
        await settle()
        assert.equal(lookups, 0)
        assert.equal(tabby.length, 1)
    })

    test('set back to the upload folder, the same tab and listeners upload again', async (t) => {
        setDropTarget(t, 'off')
        const conn = hostOk()
        const { tab, tabby } = hooked(t, { ssh: conn })
        dropOn(tab.textarea, [file()])
        assert.equal(tabby.length, 1)
        setDropTarget(null, 'upload-folder')
        const ev = dropOn(tab.textarea, [file()])
        assert.ok(claimed(ev))
        await waitFor(() => tab.inputs.length === 1)
        assert.deepEqual(tab.inputs, ['/remote/p/report.pdf '])
        assert.equal(tabby.length, 1, 'only the first drop reached Tabby')
    })

    test('turned off mid-drag, the overlay goes on the next dragover', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk(), profile: { options: { host: 'myhost' } } })
        t.after(() => setDropTarget(null, 'upload-folder'))
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        setDropTarget(null, 'off')
        drag('dragover', tab.host, [file()])
        assert.equal(overlayOf(tab), undefined)
    })

    test('pastes still upload', async (t) => {
        setDropTarget(t, 'off')
        electron.clipboard = FakeClipboard.withFiles([report])
        const conn = hostOk()
        const { tab } = hooked(t, { ssh: conn })
        await tab.paste()
        assert.equal(conn.channels.length, 1)
        assert.deepEqual(tab.inputs, ['/remote/p/report.pdf '])
    })
})

describe('"Dropped files go to" the terminal\'s current folder', () => {
    const PROJ = '/home/u/proj'
    const file = () => fakeFile('shot.png', { path: report })
    /** The shell in `tab` reports its server and `dir` (the settings page's line), seen by the plugin's session middleware. */
    const reportFolder = (tab: FakeTab, dir: string) => new plugin.DropNPasteMiddleware(tab).feedFromSession(Buffer.from(`\x1b]1337;RemoteHost=u@myserver\x07\x1b]1337;CurrentDir=${dir}\x07`))

    test('overlay with the upload folder chosen: "Drop to upload to <host>", even with a reported folder', async (t) => {
        const { tab } = hooked(t, { ssh: hostOk(), profile: { options: { host: 'myhost' } } })
        reportFolder(tab, PROJ)
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        assert.equal(overlayOf(tab)!.textContent, 'Drop to upload to myhost')
    })

    test('overlay with the folder known: "Drop to copy into <folder> on <host>"', async (t) => {
        setDropTarget(t, 'terminal-folder')
        const { tab } = hooked(t, { ssh: hostOk(), profile: { options: { host: 'myhost' } } })
        reportFolder(tab, PROJ)
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        assert.equal(overlayOf(tab)!.textContent, 'Drop to copy into /home/u/proj on myhost')
    })

    test('overlay with the folder unknown: "Drop to upload to <host> (terminal\'s current folder unknown)"', async (t) => {
        setDropTarget(t, 'terminal-folder')
        const { tab } = hooked(t, { ssh: hostOk(), profile: { options: { host: 'myhost' } } })
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        assert.equal(overlayOf(tab)!.textContent, 'Drop to upload to myhost (terminal\'s current folder unknown)')
    })

    test('overlay for a local tab running ssh, with the remote shell\'s folder', async (t) => {
        setDropTarget(t, 'terminal-folder')
        const { tab } = hooked(t, sshTabRunning('user@myhost'))
        reportFolder(tab, '/srv/app')
        drag('dragenter', tab.host, [file()])
        await waitFor(() => !!overlayOf(tab))
        assert.equal(overlayOf(tab)!.textContent, 'Drop to copy into /srv/app on user@myhost')
    })

    test('a drop lands in the terminal\'s current folder and that path is typed', { skip: posixOnly }, async (t) => {
        setDropTarget(t, 'terminal-folder')
        const proj = tempDir()
        const { tab } = hooked(t, { ssh: new FakeSshConnection('sh') })
        reportFolder(tab, proj)
        const ev = dropOn(tab.textarea, [fakeFile('shot.png', { path: report })])
        assert.ok(claimed(ev))
        await waitFor(() => tab.inputs.length === 1)
        const real = proj // the host gives the folder as the shell sees it (pwd)
        assert.deepEqual(tab.inputs, [`${real}/report.pdf `])
        assert.equal(fs.readFileSync(path.join(proj, 'report.pdf'), 'utf8'), '%PDF-1.7')
        assert.deepEqual(tab.notesOf('notice'), [`Copied to ${real}/report.pdf`])
    })

    test('a drop with the folder unknown goes to a new drop folder in the upload folder, with the notice', { skip: posixOnly }, async (t) => {
        setDropTarget(t, 'terminal-folder')
        const { tab } = hooked(t, { ssh: new FakeSshConnection('sh') })
        dropOn(tab.textarea, [fakeFile('report.pdf', { path: report })])
        await waitFor(() => tab.inputs.length === 1)
        const typed = tab.inputs[0].trim()
        assert.equal(fs.realpathSync(path.dirname(path.dirname(typed))), fs.realpathSync(uploads))
        assert.match(path.basename(path.dirname(typed)), /^\d{8}-\d{6}-\d+$/)
        assert.deepEqual(tab.notesOf('info'), [`Saved in the upload folder: ${typed}\nThe terminal's current folder is unknown: see Settings > Drop & Paste.`])
    })

    test('a dropped file already in the terminal\'s current folder arrives as notes_2.txt; the existing one is unchanged', { skip: posixOnly }, async (t) => {
        setDropTarget(t, 'terminal-folder')
        const proj = tempDir()
        fs.writeFileSync(path.join(proj, 'notes.txt'), 'already here')
        const { tab } = hooked(t, { ssh: new FakeSshConnection('sh') })
        reportFolder(tab, proj)
        dropOn(tab.textarea, [fakeFile('notes.txt', { path: notes })])
        await waitFor(() => tab.inputs.length === 1)
        assert.deepEqual(tab.inputs, [`${proj}/notes_2.txt `])
        assert.equal(fs.readFileSync(path.join(proj, 'notes.txt'), 'utf8'), 'already here')
        assert.equal(fs.readFileSync(path.join(proj, 'notes_2.txt'), 'utf8'), 'notes')
    })
})

describe('two dropped files with the same name', () => {
    test('arrive as notes.txt and notes_2.txt', { skip: posixOnly }, async (t) => {
        const other = path.join(tempDir(), 'notes.txt')
        fs.writeFileSync(other, 'other notes')
        const { tab } = hooked(t, { ssh: new FakeSshConnection('sh') })
        dropOn(tab.textarea, [fakeFile('notes.txt', { path: notes }), fakeFile('notes.txt', { path: other })])
        await waitFor(() => tab.inputs.length === 1)
        const [first, second] = tab.inputs[0].trim().split(' ')
        assert.equal(path.dirname(first), path.dirname(second))
        assert.deepEqual([path.basename(first), path.basename(second)], ['notes.txt', 'notes_2.txt'])
        assert.equal(fs.readFileSync(first, 'utf8'), 'notes')
        assert.equal(fs.readFileSync(second, 'utf8'), 'other notes')
    })
})
