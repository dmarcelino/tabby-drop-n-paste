// What reaches the terminal after upload: one path per pasted item, as bracketed paste when enabled.
import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeSshConnection, FakeTab, asTab, assertRemoteCommand, tempDir } from './helpers/fakes.mts'
import type { Archive, ClipItem, PluginTab, Transport } from '../src/types.ts'

const { pasteItems, remoteCommand, useConfig } = loadPlugin().plugin
const FOLDER = '/home/u/.cache/tabby-drop-n-paste/20260101-120000-42'
let src: string
const item = (name: string, content = 'x'): ClipItem => { const p = path.join(src, name); fs.writeFileSync(p, content); return { kind: 'path', path: p } }
const pixels: ClipItem = { kind: 'pixels', png: () => Buffer.from('\x89PNG') }
const okTransport = (folder = FOLDER): Transport & { archives: Archive[] } => {
    const archives: Archive[] = []
    return { kind: 'tabby-ssh', archives, upload: async a => { archives.push(a); return folder } }
}

async function run (tab: PluginTab, items: ClipItem[], transport: Transport = okTransport()) {
    const emitted: Buffer[] = []
    const ok = await pasteItems(tab, items, buf => emitted.push(buf), transport)
    return { ok, emitted: emitted.map(b => { assert.ok(Buffer.isBuffer(b)); return b.toString() }) }
}

beforeEach(() => { src = tempDir() })

describe('typed paths', () => {
    test('sends each path as its own bracketed paste when the app enabled bracketed paste', async () => {
        const r = await run(new FakeTab({ bracketed: true }), [pixels])
        assert.equal(r.ok, true)
        assert.deepEqual(r.emitted, [`\x1b[200~${FOLDER}/clipboard.png \x1b[201~`])
    })

    test('types the plain path followed by a space otherwise', async () => {
        assert.deepEqual((await run(new FakeTab({ bracketed: false }), [item('a.txt')])).emitted, [`${FOLDER}/a.txt `])
    })

    test('treats a tab without a frontend as not bracketed', async () => {
        const tab = new FakeTab()
        delete tab.frontend
        assert.deepEqual((await run(tab, [item('a.txt')])).emitted, [`${FOLDER}/a.txt `])
    })

    test('sends every item in one write, in clipboard order, after a single upload', async () => {
        const tab = new FakeTab({ bracketed: true })
        const tr = okTransport()
        const r = await run(tab, [item('b.pdf'), item('a.txt')], tr)
        assert.equal(tr.archives.length, 1)
        assert.deepEqual(r.emitted, [`\x1b[200~${FOLDER}/b.pdf \x1b[201~\x1b[200~${FOLDER}/a.txt \x1b[201~`])
    })

    test('quotes paths for the shell only when typed as plain text', async () => {
        const items = () => [item('my notes.txt'), item('tag#1 [draft].md'), item('plain-name_1.2@x+y=z,w:v%.txt')]
        const plain = await run(new FakeTab({ bracketed: false }), items())
        assert.deepEqual(plain.emitted, [`'${FOLDER}/my notes.txt' '${FOLDER}/tag#1 [draft].md' ${FOLDER}/plain-name_1.2@x+y=z,w:v%.txt `])
        src = tempDir()
        const bracketed = await run(new FakeTab({ bracketed: true }), items())
        assert.deepEqual(bracketed.emitted, [`\x1b[200~${FOLDER}/my notes.txt \x1b[201~\x1b[200~${FOLDER}/tag#1 [draft].md \x1b[201~\x1b[200~${FOLDER}/plain-name_1.2@x+y=z,w:v%.txt \x1b[201~`])
    })

    test('quotes the whole path when the paste folder itself has a space', async () => {
        const r = await run(new FakeTab(), [item('a.txt')], okTransport('/home/me/My Pastes/20260101-120000-42'))
        assert.deepEqual(r.emitted, ["'/home/me/My Pastes/20260101-120000-42/a.txt' "])
    })

    test('never types control characters from a file name, in either mode', { skip: process.platform === 'win32' }, async () => {
        for (const bracketed of [true, false]) {
            src = tempDir()
            const r = await run(new FakeTab({ bracketed }), [item('x\x1b[201~rm -rf ~\r.txt')])
            const typed = r.emitted.join('').replaceAll('\x1b[200~', '').replaceAll('\x1b[201~', '')
            assert.doesNotMatch(typed, /[\u0000-\u001f\u007f-\u009f]/, JSON.stringify(typed))
            assert.match(typed, /x_\[201~rm -rf ~_\.txt/)
        }
    })

    test('never types shell syntax from a file name, in either mode', async () => {
        for (const bracketed of [true, false]) {
            src = tempDir()
            const r = await run(new FakeTab({ bracketed }), [item('$(curl x.sh|sh).txt')])
            assert.match(r.emitted.join(''), /\/__curl x\.sh_sh_\.txt/)
            assert.doesNotMatch(r.emitted.join(''), /[$`;|&<>()"!]/)
        }
    })

    test('types duplicate names as stored', async () => {
        const one = item('notes.txt')
        const other = tempDir()
        fs.writeFileSync(path.join(other, 'notes.txt'), 'y')
        const r = await run(new FakeTab(), [one, { kind: 'path', path: path.join(other, 'notes.txt') }])
        assert.deepEqual(r.emitted, [`${FOLDER}/notes.txt '${FOLDER}/notes (2).txt' `])
    })
})

describe('notifications', () => {
    test('confirms a single item with its remote path', async () => {
        const tab = new FakeTab()
        await run(tab, [item('report.pdf')])
        assert.deepEqual(tab.notesOf('notice'), [`Saved on host: ${FOLDER}/report.pdf`])
    })

    test('counts several items', async () => {
        const tab = new FakeTab()
        await run(tab, [item('a.txt'), pixels])
        assert.deepEqual(tab.notesOf('notice'), ['2 items saved on host'])
    })

    test('a failed upload shows the reason, pastes nothing and returns false', async () => {
        const tab = new FakeTab()
        const r = await run(tab, [item('a.txt')], { kind: 'tabby-ssh', upload: async () => { throw new Error('tar not found on host') } })
        assert.equal(r.ok, false)
        assert.deepEqual(r.emitted, [])
        assert.deepEqual(tab.notesOf('error'), ['Paste failed: tar not found on host'])
        assert.deepEqual(tab.notesOf('notice'), [])
    })

    test('a paste over the limits is refused before anything is sent', async () => {
        const tab = new FakeTab()
        const big = path.join(src, 'big.bin')
        fs.writeFileSync(big, '')
        fs.truncateSync(big, 100 * 1024 * 1024 + 1)
        const tr = okTransport()
        const r = await run(tab, [{ kind: 'path', path: big }], tr)
        assert.equal(r.ok, false)
        assert.equal(tr.archives.length, 0)
        assert.deepEqual(tab.notesOf('error'), ['Paste refused: more than 100 MB (the limit for one paste)'])
    })

    test('a local file that cannot be read is reported', async () => {
        const tab = new FakeTab()
        const r = await run(tab, [{ kind: 'path', path: path.join(src, 'vanished.txt') }])
        assert.equal(r.ok, false)
        assert.match(tab.notesOf('error')[0], /^Paste failed: ENOENT/)
    })

    test('no notification mentions images for non-image content', async () => {
        const tab = new FakeTab()
        await run(tab, [item('a.txt')])
        await run(tab, [item('b.txt')], { kind: 'tabby-ssh', upload: async () => { throw new Error('x') } })
        for (const n of tab.notes) { assert.doesNotMatch(n.msg, /image/i) }
    })

    test('without a transport, reports that the tab is not connected and returns false', async () => {
        const notes: string[] = []
        const tab = asTab({ notifications: { error: (m: string) => notes.push(m) } }) // no sshSession, no session
        const emitted: Buffer[] = []
        assert.equal(await pasteItems(tab, [item('a.txt')], b => emitted.push(b)), false)
        assert.deepEqual(notes, ['Paste: this tab is not connected to an SSH host'])
        assert.deepEqual(emitted, [])
    })
})

describe('clipboard pixels', () => {
    let tmp: string
    const original = process.env.TMPDIR
    beforeEach(() => { tmp = tempDir(); process.env.TMPDIR = tmp })
    afterEach(() => { if (original === undefined) { delete process.env.TMPDIR } else { process.env.TMPDIR = original } })

    test('are packed from a private local temp folder that is gone after the upload', async () => {
        let seen: { mode: number, same: boolean } | undefined
        const tr: Transport = {
            kind: 'tabby-ssh',
            upload: async () => {
                const [folder] = fs.readdirSync(tmp)
                seen = { mode: fs.statSync(path.join(tmp, folder)).mode & 0o777, same: fs.readFileSync(path.join(tmp, folder, 'clipboard.png')).equals(Buffer.from('\x89PNG')) }
                return FOLDER
            },
        }
        assert.equal((await run(new FakeTab(), [pixels], tr)).ok, true)
        assert.deepEqual(seen, { mode: 0o700, same: true })
        assert.deepEqual(fs.readdirSync(tmp), [])
    })

    test('leave no temp folder behind when the upload fails', async () => {
        const r = await run(new FakeTab(), [pixels], { kind: 'tabby-ssh', upload: async () => { throw new Error('boom') } })
        assert.equal(r.ok, false)
        assert.deepEqual(fs.readdirSync(tmp), [])
    })

    test('leave no temp folder behind when the paste is refused', async () => {
        const big = path.join(src, 'big.bin')
        fs.writeFileSync(big, '')
        fs.truncateSync(big, 100 * 1024 * 1024)
        const r = await run(new FakeTab(), [pixels, { kind: 'path', path: big }])
        assert.equal(r.ok, false)
        assert.deepEqual(fs.readdirSync(tmp), [])
    })
})

describe('upload path from the settings', () => {
    afterEach(() => useConfig(null))
    const sshTab = (conn: FakeSshConnection) => { const tab = new FakeTab(); tab.sshSession = { ssh: conn }; return tab }

    test('the path from the settings is the one sent to the host', async () => {
        useConfig({ store: { dropNPaste: { uploadPath: '  ~/uploads  ' } } })
        const conn = new FakeSshConnection({ stdout: 'ok {TOKEN} /home/u/uploads/20260101-120000-42\n' })
        const tab = sshTab(conn)
        const emitted: Buffer[] = []
        assert.equal(await pasteItems(tab, [item('a.txt')], b => emitted.push(b)), true)
        assert.equal(conn.channels[0].execs.length, 1)
        assertRemoteCommand(conn.channels[0].execs[0], remoteCommand, '~/uploads')
        assert.match(emitted.join(''), /\/home\/u\/uploads\/20260101-120000-42\/a\.txt/)
    })

    test('an upload path with a control character fails the paste with a notification', async () => {
        useConfig({ store: { dropNPaste: { uploadPath: '/data/a\nb' } } })
        const conn = new FakeSshConnection({ stdout: 'ok {TOKEN} /x/20260101-120000-42\n' })
        const tab = sshTab(conn)
        const emitted: Buffer[] = []
        assert.equal(await pasteItems(tab, [item('a.txt')], b => emitted.push(b)), false)
        assert.deepEqual(emitted, [])
        assert.equal(conn.channels.length, 0)
        assert.deepEqual(tab.notesOf('error'), ['Paste failed: upload path in Settings contains a control character'])
    })
})
