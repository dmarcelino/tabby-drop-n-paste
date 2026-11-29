// Whole paste and drop flows, from the clipboard or the dropped files to the typed paths, with the
// local `sh` and `tar` as the host.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadPlugin, type RecordingSubject } from './helpers/load-plugin.mts'
import { FakeClipboard, FakeDocument, FakeSshConnection, FakeTab, dragData, fakeFile, skipHostSleep, tempDir, waitFor } from './helpers/fakes.mts'

const { plugin, electron, createDecorator, config } = loadPlugin()
const fakeDocument = new FakeDocument()
;(globalThis as { document?: unknown }).document = fakeDocument // drops are hooked only where there is a document
const { DropNPasteMiddleware } = plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2])
let uploads: string
let src: string

before(() => {
    skipHostSleep()
    uploads = tempDir()
    config.store.dropNPaste.uploadPath = uploads
    src = tempDir()
    fs.mkdirSync(path.join(src, 'project', 'lib'), { recursive: true })
    fs.writeFileSync(path.join(src, 'project', 'README.md'), '# project')
    fs.writeFileSync(path.join(src, 'project', 'lib', 'main.ts'), 'export {}')
    fs.writeFileSync(path.join(src, 'spec sheet.pdf'), '%PDF-1.7 binary \x00\xff')
})

const pasteFolders = () => fs.readdirSync(uploads).map(n => path.join(uploads, n))

test('tab.paste() with a copied folder and a PDF: one paste folder, both paths typed', { skip }, async () => {
    const before = pasteFolders().length
    electron.clipboard = FakeClipboard.withFiles([path.join(src, 'project'), path.join(src, 'spec sheet.pdf')])
    const tab = new FakeTab({ ssh: new FakeSshConnection('sh') })
    createDecorator().hookPaste(tab)
    await tab.paste()
    assert.equal(tab.pasteCalls, 0)
    assert.equal(pasteFolders().length, before + 1)
    const folder = pasteFolders().find(f => fs.existsSync(path.join(f, 'spec sheet.pdf')))!
    assert.deepEqual(tab.inputs, [`${folder}/project '${folder}/spec sheet.pdf' `])
    assert.equal(fs.readFileSync(path.join(folder, 'project', 'lib', 'main.ts'), 'utf8'), 'export {}')
    assert.deepEqual(fs.readFileSync(path.join(folder, 'spec sheet.pdf')), fs.readFileSync(path.join(src, 'spec sheet.pdf')))
    assert.deepEqual(tab.notesOf('notice'), ['2 items saved on server'])
})

test('tab.paste() with a screenshot in a TUI: <folder>/clipboard.png as a bracketed paste', { skip }, async () => {
    electron.clipboard = new FakeClipboard({ image: PNG })
    const tab = new FakeTab({ ssh: new FakeSshConnection('sh'), bracketed: true })
    createDecorator().hookPaste(tab)
    await tab.paste()
    assert.equal(tab.inputs.length, 1)
    const m = /^\x1b\[200~(.+\/clipboard\.png) \x1b\[201~$/.exec(tab.inputs[0])
    assert.ok(m, JSON.stringify(tab.inputs[0]))
    assert.match(path.basename(path.dirname(m[1])), /^\d{8}-\d{6}-\d+$/)
    assert.deepEqual(fs.readFileSync(m[1]), PNG)
    assert.equal(fs.statSync(m[1]).mode & 0o077, 0)
})

test('Ctrl+V: keystrokes typed during the upload arrive after the paths, in order', { skip }, async () => {
    const clipboard = FakeClipboard.withFiles([path.join(src, 'spec sheet.pdf')])
    const tab = new FakeTab({ ssh: new FakeSshConnection('sh') })
    const mw = new DropNPasteMiddleware(tab, () => clipboard)
    const output = (mw as unknown as { outputToSession: RecordingSubject }).outputToSession
    const sent = () => output.values.map(v => Buffer.from(v as Buffer).toString())
    mw.feedFromTerminal(Buffer.from([0x16]))
    assert.equal(mw.busy, true)
    mw.feedFromTerminal(Buffer.from('a'))
    mw.feedFromTerminal(Buffer.from('b'))
    await waitFor(() => !mw.busy)
    const [typed, ...rest] = sent()
    assert.match(typed, /^'.+\/\d{8}-\d{6}-\d+\/spec sheet\.pdf' $/)
    assert.deepEqual(rest, ['a', 'b'])
    assert.ok(fs.existsSync(typed.trim().slice(1, -1)))
})

test('a paste over the limits falls back to a normal paste with an error', { skip }, async () => {
    const big = path.join(tempDir(), 'huge.iso')
    fs.writeFileSync(big, '')
    fs.truncateSync(big, 100 * 1024 * 1024 + 1)
    electron.clipboard = FakeClipboard.withFiles([big])
    const conn = new FakeSshConnection('sh')
    const tab = new FakeTab({ ssh: conn })
    createDecorator().hookPaste(tab)
    await tab.paste()
    assert.equal(tab.pasteCalls, 1)
    assert.equal(conn.channels.length, 0, 'nothing was sent')
    assert.deepEqual(tab.notesOf('error'), ['Paste refused: more than 100 MB (the limit for one paste)'])
})

test('files dropped on the terminal: a folder, a file and a pathless image in one drop folder, all paths typed', { skip }, async (t) => {
    const before = pasteFolders().length
    const tab = new FakeTab({ ssh: new FakeSshConnection('sh'), bracketed: true })
    t.after(() => tab.destroyed$.next(undefined))
    createDecorator().hookDrop(tab)
    const drop = (files: unknown[]) => {
        const dataTransfer = dragData(files)
        for (const type of ['dragenter', 'dragover', 'drop']) { fakeDocument.dispatch(type, tab.textarea, { dataTransfer }) }
    }

    drop([
        fakeFile('project', { path: path.join(src, 'project') }),
        fakeFile('spec sheet.pdf', { path: path.join(src, 'spec sheet.pdf') }),
        fakeFile('', { type: 'image/png', content: PNG }), // e.g. dragged from a browser: no local path, no name
    ])
    await waitFor(() => tab.inputs.length === 1, { timeoutMs: 10000 })
    assert.equal(pasteFolders().length, before + 1)
    const folder = pasteFolders().find(f => fs.existsSync(path.join(f, 'dropped.png')))!
    assert.match(path.basename(folder), /^\d{8}-\d{6}-\d+$/)
    const bracketed = (p: string) => `\x1b[200~${p} \x1b[201~`
    assert.deepEqual(tab.inputs, [[`${folder}/project`, `${folder}/spec\\ sheet.pdf`, `${folder}/dropped.png`].map(bracketed).join('')])
    assert.equal(fs.readFileSync(path.join(folder, 'project', 'lib', 'main.ts'), 'utf8'), 'export {}')
    assert.deepEqual(fs.readFileSync(path.join(folder, 'spec sheet.pdf')), fs.readFileSync(path.join(src, 'spec sheet.pdf')))
    assert.deepEqual(fs.readFileSync(path.join(folder, 'dropped.png')), PNG)
    assert.deepEqual(tab.notesOf('error'), [])

    drop([fakeFile('spec sheet.pdf', { path: path.join(src, 'spec sheet.pdf') })])
    await waitFor(() => tab.inputs.length === 2, { timeoutMs: 10000 })
    assert.equal(pasteFolders().length, before + 2, 'a second drop makes a second folder')
    const second = /^\x1b\[200~(.+)\/spec\\ sheet\.pdf \x1b\[201~$/.exec(tab.inputs[1])
    assert.ok(second, JSON.stringify(tab.inputs[1]))
    assert.notEqual(second[1], folder)
    assert.ok(fs.existsSync(path.join(second[1], 'spec sheet.pdf')))
})
