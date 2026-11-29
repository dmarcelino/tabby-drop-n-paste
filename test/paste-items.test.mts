// What reaches the terminal after upload: one path per pasted item, as bracketed paste when enabled.
import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeSshConnection, FakeTab, asTab, assertRemoteCommand, skipHostSleep, tempDir } from './helpers/fakes.mts'
import type { Archive, ClipItem, PluginTab, Transport, UploadOptions, UploadReply } from '../src/types.ts'

const { pasteItems, remoteCommand, useConfig, DropNPasteMiddleware } = loadPlugin().plugin
const FOLDER = '/home/u/.cache/tabby-drop-n-paste/20260101-120000-42'
let src: string
const item = (name: string, content = 'x'): ClipItem => { const p = path.join(src, name); fs.writeFileSync(p, content); return { kind: 'path', path: p } }
const pixels: ClipItem = { kind: 'pixels', png: () => Buffer.from('\x89PNG') }
/** A host that replies with `folder`, plus what `reply` adds for the options it was given (final names, a fallback). */
const okTransport = (folder = FOLDER, reply: (options: UploadOptions) => Partial<UploadReply> = () => ({})): Transport & { archives: Archive[], options: UploadOptions[] } => {
    const archives: Archive[] = []
    const options: UploadOptions[] = []
    return { kind: 'tabby-ssh', archives, options, upload: async (a, o) => { archives.push(a); options.push(o); return { folder, finals: new Map(), ...reply(o) } } }
}

async function run (tab: PluginTab, items: ClipItem[], transport: Transport = okTransport(), what: 'Paste' | 'Drop' = 'Paste') {
    const emitted: Buffer[] = []
    const ok = await pasteItems(tab, items, buf => emitted.push(buf), transport, what)
    return { ok, emitted: emitted.map(b => { assert.ok(Buffer.isBuffer(b)); return b.toString() }) }
}

/** The shell in `tab` reports its server and `folder` (the settings page's line), seen by the plugin's session middleware. */
const reportFolder = (tab: PluginTab, folder: string) => new DropNPasteMiddleware(tab).feedFromSession(Buffer.from(`\x1b]1337;RemoteHost=u@myserver\x07\x1b]1337;CurrentDir=${folder}\x07`))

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

    test('quotes paths when typed as plain text, and escapes them with backslashes in a bracketed paste', async () => {
        const items = () => [item('my notes.txt'), item('tag#1 [draft].md'), item('plain-name_1.2@x+y=z,w:v%.txt')]
        const plain = await run(new FakeTab({ bracketed: false }), items())
        assert.deepEqual(plain.emitted, [`'${FOLDER}/my notes.txt' '${FOLDER}/tag#1 [draft].md' ${FOLDER}/plain-name_1.2@x+y=z,w:v%.txt `])
        src = tempDir()
        const bracketed = await run(new FakeTab({ bracketed: true }), items())
        assert.deepEqual(bracketed.emitted, [`\x1b[200~${FOLDER}/my\\ notes.txt \x1b[201~\x1b[200~${FOLDER}/tag\\#1\\ \\[draft\\].md \x1b[201~\x1b[200~${FOLDER}/plain-name_1.2@x+y=z,w:v%.txt \x1b[201~`])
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
            assert.match(typed, bracketed ? /x_\\\[201\\~rm\\ -rf\\ \\~_\.txt/ : /x_\[201~rm -rf ~_\.txt/)
        }
    })

    test('never types shell syntax from a file name, in either mode', async () => {
        for (const bracketed of [true, false]) {
            src = tempDir()
            // `|` can't be in a Windows file name; `&` becomes `_` the same way.
            const r = await run(new FakeTab({ bracketed }), [item(process.platform === 'win32' ? '$(curl x.sh&sh).txt' : '$(curl x.sh|sh).txt')])
            assert.match(r.emitted.join(''), bracketed ? /\/__curl\\ x\.sh_sh_\.txt/ : /\/__curl x\.sh_sh_\.txt/)
            assert.doesNotMatch(r.emitted.join(''), /[$`;|&<>()"!]/)
        }
    })

    test('types duplicate names as stored', async () => {
        const one = item('notes.txt')
        const other = tempDir()
        fs.writeFileSync(path.join(other, 'notes.txt'), 'y')
        const r = await run(new FakeTab(), [one, { kind: 'path', path: path.join(other, 'notes.txt') }])
        assert.deepEqual(r.emitted, [`${FOLDER}/notes.txt ${FOLDER}/notes_2.txt `])
    })
})

describe('notifications', () => {
    test('confirms a single item saved in the upload folder with its remote path', async () => {
        const tab = new FakeTab()
        await run(tab, [item('report.pdf')])
        assert.deepEqual(tab.notesOf('notice'), [`Saved on server: ${FOLDER}/report.pdf`])
    })

    test('counts several items saved in the upload folder', async () => {
        const tab = new FakeTab()
        await run(tab, [item('a.txt'), pixels])
        assert.deepEqual(tab.notesOf('notice'), ['2 items saved on server'])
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

describe('destination', () => {
    const PROJ = '/home/u/proj'
    const UNKNOWN = 'The terminal\'s current folder is unknown: see Settings > Drop & Paste.'
    const settings = (dropNPaste: Record<string, unknown>) => useConfig({ store: { dropNPaste } })
    /** A host that copies into the terminal's current folder when asked, renaming per `finals`. */
    const copyingHost = (finals: Record<string, string> = {}) => okTransport(FOLDER, o => o.target ? { folder: PROJ, finals: new Map(Object.entries(finals)) } : {})
    afterEach(() => useConfig(null))

    test('by default a paste goes to the upload folder, even when the shell has reported its folder', async () => {
        const tab = new FakeTab()
        reportFolder(tab, PROJ)
        const tr = copyingHost()
        const r = await run(tab, [item('a.txt')], tr)
        assert.deepEqual(tr.options, [{ target: '', cleanupDays: 7 }])
        assert.deepEqual(r.emitted, [`${FOLDER}/a.txt `])
        assert.deepEqual(tab.notesOf('notice'), [`Saved on server: ${FOLDER}/a.txt`])
    })

    test('into the terminal\'s current folder: sends that folder and types each item\'s final path', async () => {
        settings({ pasteTarget: 'terminal-folder' })
        const tab = new FakeTab()
        reportFolder(tab, PROJ)
        const tr = copyingHost({ 'report.pdf': 'report.pdf', 'notes.txt': 'notes_2.txt' })
        const r = await run(tab, [item('report.pdf'), item('notes.txt')], tr)
        assert.equal(r.ok, true)
        assert.deepEqual(tr.options, [{ target: PROJ, cleanupDays: 7 }])
        assert.deepEqual(r.emitted, [`${PROJ}/report.pdf ${PROJ}/notes_2.txt `])
    })

    test('into the terminal\'s current folder: one item is confirmed with its path, several with the count and folder', async () => {
        settings({ pasteTarget: 'terminal-folder' })
        const tab = new FakeTab()
        reportFolder(tab, PROJ)
        await run(tab, [item('shot.png')], copyingHost())
        await run(tab, [item('a.txt'), item('b.txt'), pixels], copyingHost())
        assert.deepEqual(tab.notesOf('notice'), [`Copied to ${PROJ}/shot.png`, `3 items copied to ${PROJ}`])
    })

    test('a folder reported as "~/proj" is sent as is; the host\'s absolute folder is typed', async () => {
        settings({ pasteTarget: 'terminal-folder' })
        const tab = new FakeTab()
        reportFolder(tab, '~/proj')
        const tr = copyingHost()
        const r = await run(tab, [item('a.txt')], tr)
        assert.equal(tr.options[0].target, '~/proj')
        assert.deepEqual(r.emitted, [`${PROJ}/a.txt `])
    })

    test('a terminal folder ending in a space is typed with that space', async () => {
        settings({ pasteTarget: 'terminal-folder' })
        const tab = new FakeTab({ bracketed: true })
        reportFolder(tab, '/home/u/notes ')
        const r = await run(tab, [item('a.png')], okTransport(FOLDER, o => ({ folder: o.target, finals: new Map([['a.png', 'a.png']]) })))
        assert.deepEqual(r.emitted, ['\x1b[200~/home/u/notes\\ /a.png \x1b[201~'])
    })

    test('a terminal folder with spaces or shell syntax is escaped in a bracketed paste: a shell reads each path back as one word and runs nothing', { skip: process.platform === 'win32' && 'needs bash' }, async () => {
        settings({ pasteTarget: 'terminal-folder' })
        const cases: [string, string][] = [
            ['/home/u/My Project (old)', '/home/u/My\\ Project\\ \\(old\\)/a.png'],
            ['/tmp/x$(touch pwned)', '/tmp/x\\$\\(touch\\ pwned\\)/a.png'],
            ['/tmp/a;b|c&d<e>f`g`\'h\'"i"', '/tmp/a\\;b\\|c\\&d\\<e\\>f\\`g\\`\\\'h\\\'\\"i\\"/a.png'], // never a backslash: the upload refuses it
            ['/tmp/*?[x]{y,z}~!#^', '/tmp/\\*\\?\\[x\\]\\{y,z\\}\\~\\!\\#\\^/a.png'],
            ['/tmp/ünï,@%+=:-_.', '/tmp/ünï,@%+=:-_./a.png'],
        ]
        const cwd = tempDir()
        for (const [folder, typed] of cases) {
            const tab = new FakeTab({ bracketed: true })
            reportFolder(tab, folder)
            const r = await run(tab, [item('a.png')], okTransport(FOLDER, o => ({ folder: o.target, finals: new Map([['a.png', 'a.png']]) })))
            assert.deepEqual(r.emitted, [`\x1b[200~${typed} \x1b[201~`], folder)
            // What bash makes of the text once the user presses Enter after, say, `ls `.
            const words = spawnSync('bash', ['--norc', '--noprofile', '-c', `printf '%s\\0' ${typed}`], { cwd })
            assert.equal(words.status, 0, words.stderr.toString())
            assert.deepEqual(words.stdout.toString().split('\0').slice(0, -1), [`${folder}/a.png`], folder)
        }
        assert.deepEqual(fs.readdirSync(cwd), [], 'nothing ran')
    })

    test('folder never reported: the upload folder, and the notification says the folder is unknown', async () => {
        settings({ pasteTarget: 'terminal-folder' })
        const tab = new FakeTab()
        const tr = copyingHost()
        const r = await run(tab, [item('shot.png')], tr)
        assert.deepEqual(tr.options, [{ target: '', cleanupDays: 7 }])
        assert.deepEqual(r.emitted, [`${FOLDER}/shot.png `])
        assert.deepEqual(tab.notesOf('info'), [`Saved in the upload folder: ${FOLDER}/shot.png\n${UNKNOWN}`])
        assert.deepEqual(tab.notesOf('notice'), [])
    })

    test('folder gone on the server: the notification names it as not existing', async () => {
        settings({ pasteTarget: 'terminal-folder' })
        const tab = new FakeTab()
        reportFolder(tab, '/tmp/build')
        const r = await run(tab, [item('a.txt')], okTransport(FOLDER, () => ({ fallback: 'missing' })))
        assert.deepEqual(r.emitted, [`${FOLDER}/a.txt `])
        assert.deepEqual(tab.notesOf('info'), [`Saved in the upload folder: ${FOLDER}/a.txt\n/tmp/build does not exist on the server.`])
    })

    test('folder not writable on the server: the notification says so', async () => {
        settings({ pasteTarget: 'terminal-folder' })
        const tab = new FakeTab()
        reportFolder(tab, '/etc')
        await run(tab, [item('a.txt'), item('b.txt')], okTransport(FOLDER, () => ({ fallback: 'unwritable' })))
        assert.deepEqual(tab.notesOf('info'), ['2 items saved in the upload folder\n/etc cannot be written on the server.'])
    })

    test('several items with the folder unknown: counted, with the reason', async () => {
        settings({ pasteTarget: 'terminal-folder' })
        const tab = new FakeTab()
        await run(tab, [item('a.txt'), item('b.txt')], copyingHost())
        assert.deepEqual(tab.notesOf('info'), [`2 items saved in the upload folder\n${UNKNOWN}`])
    })

    test('the cleanup age from the settings reaches the transport', async () => {
        for (const [cleanupDays, expected] of [['30', 30], [0, 0], [null, 7], ['1000', 365]] as const) {
            settings({ cleanupDays })
            const tr = okTransport()
            await run(new FakeTab(), [item('a.txt')], tr)
            assert.equal(tr.options[0].cleanupDays, expected, JSON.stringify(cleanupDays))
        }
    })

    test('pastes and drops each follow their own setting', async () => {
        settings({ pasteTarget: 'upload-folder', dropTarget: 'terminal-folder' })
        const tab = new FakeTab()
        reportFolder(tab, PROJ)
        const tr = copyingHost()
        await run(tab, [item('a.txt')], tr, 'Paste')
        await run(tab, [item('b.txt')], tr, 'Drop')
        assert.deepEqual(tr.options.map(o => o.target), ['', PROJ])
        settings({ pasteTarget: 'terminal-folder', dropTarget: 'upload-folder' })
        await run(tab, [item('c.txt')], tr, 'Paste')
        await run(tab, [item('d.txt')], tr, 'Drop')
        assert.deepEqual(tr.options.map(o => o.target), ['', PROJ, PROJ, ''])
    })

    test('against a real host: a name already in the terminal\'s current folder is typed with its final name', { skip: process.platform === 'win32' && 'needs a POSIX sh' }, async () => {
        skipHostSleep()
        const proj = tempDir()
        fs.writeFileSync(path.join(proj, 'notes.txt'), 'old')
        settings({ pasteTarget: 'terminal-folder', uploadPath: tempDir() })
        const tab = new FakeTab({ ssh: new FakeSshConnection('sh') })
        reportFolder(tab, proj)
        const emitted: Buffer[] = []
        assert.equal(await pasteItems(tab, [item('notes.txt', 'new')], b => emitted.push(b)), true)
        const real = proj // the host gives the folder as the shell sees it (pwd)
        assert.deepEqual(emitted.map(String), [`${real}/notes_2.txt `])
        assert.equal(fs.readFileSync(path.join(proj, 'notes.txt'), 'utf8'), 'old')
        assert.equal(fs.readFileSync(path.join(proj, 'notes_2.txt'), 'utf8'), 'new')
        assert.deepEqual(tab.notesOf('notice'), [`Copied to ${real}/notes_2.txt`])
    })
})

describe('clipboard pixels', () => {
    let tmp: string
    // os.tmpdir() reads TMPDIR on macOS and Linux, TEMP and TMP on Windows.
    const VARS = ['TMPDIR', 'TEMP', 'TMP'] as const
    const original = Object.fromEntries(VARS.map(v => [v, process.env[v]]))
    beforeEach(() => { tmp = tempDir(); for (const v of VARS) { process.env[v] = tmp } })
    afterEach(() => { for (const v of VARS) { if (original[v] === undefined) { delete process.env[v] } else { process.env[v] = original[v] } } })

    test('are packed from a private local temp folder that is gone after the upload', async () => {
        let seen: { mode: number, same: boolean } | undefined
        const tr: Transport = {
            kind: 'tabby-ssh',
            upload: async () => {
                const [folder] = fs.readdirSync(tmp)
                seen = { mode: fs.statSync(path.join(tmp, folder)).mode & 0o777, same: fs.readFileSync(path.join(tmp, folder, 'clipboard.png')).equals(Buffer.from('\x89PNG')) }
                return { folder: FOLDER, finals: new Map() }
            },
        }
        assert.equal((await run(new FakeTab(), [pixels], tr)).ok, true)
        // Windows has no POSIX modes: there the folder is private through the user's temp folder.
        assert.deepEqual(seen, { mode: process.platform === 'win32' ? seen?.mode : 0o700, same: true })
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
