// Upload over Tabby's builtin SSH connection: a new exec channel running REMOTE_SH (with the upload path), fed the archive.
import { test, describe, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeChannel, FakeSshConnection, asTab, assertRemoteCommand, skipHostSleep, tempDir, tick, waitFor } from './helpers/fakes.mts'
import type { Archive } from '../src/types.ts'

const { resolveTransport, preparePaste, remoteCommand, useConfig } = loadPlugin().plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh'
const upload = async (conn: FakeSshConnection, archive: Archive) => (await resolveTransport(asTab({ sshSession: { ssh: conn } })))!.upload(archive)
/** An archive double streaming `bytes` (the host is scripted, so the content does not matter). */
const raw = (bytes: Buffer, size = bytes.length): Archive => ({ bytes: size, open: () => Readable.from([bytes]) })
const realArchive = async (spec: Record<string, string | Buffer>) => {
    const dir = tempDir()
    for (const [name, content] of Object.entries(spec)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), content) }
    const top = [...new Set(Object.keys(spec).map(n => n.split('/')[0]))]
    return preparePaste(top.map(n => ({ kind: 'path' as const, path: path.join(dir, n) })))
}
const streamLength = async (archive: Archive) => { let n = 0; for await (const c of archive.open()) { n += c.length } return n }

describe('against a real sh', { skip }, () => {
    let dir: string
    before(() => { dir = tempDir(); useConfig({ store: { dropNPaste: { uploadPath: dir } } }); skipHostSleep() })

    test('unpacks files and folders on the host and returns the paste folder', async () => {
        const bytes = Buffer.from('\x89PNG\r\n\x1a\n\x00\xff binary')
        const p = await realArchive({ 'shot.png': bytes, 'src/a.ts': 'a', 'src/lib/b.ts': 'b' })
        const conn = new FakeSshConnection('sh')
        const folder = await upload(conn, p.archive)
        assert.equal(path.dirname(folder), dir)
        assert.match(path.basename(folder), /^\d{8}-\d{6}-\d+$/)
        assert.deepEqual(fs.readFileSync(path.join(folder, 'shot.png')), bytes)
        assert.equal(fs.readFileSync(path.join(folder, 'src', 'lib', 'b.ts'), 'utf8'), 'b')
    })

    test('runs exactly the remote command for the upload path from the settings, with a new token per upload', async () => {
        const conn = new FakeSshConnection('sh')
        await upload(conn, (await realArchive({ 'x.txt': 'x' })).archive)
        await upload(conn, (await realArchive({ 'y.txt': 'y' })).archive)
        const [[a], [b]] = conn.channels.map(c => c.execs)
        assertRemoteCommand(a, remoteCommand, dir)
        assertRemoteCommand(b, remoteCommand, dir)
        assert.notEqual(a, b)
    })

    test('streams in 32 KB chunks and the host gets every byte', async () => {
        const bytes = Buffer.alloc(100 * 1024, 7)
        const p = await realArchive({ 'big.bin': bytes })
        const conn = new FakeSshConnection('sh')
        const folder = await upload(conn, p.archive)
        const sizes = conn.channels[0].writes.map(w => w.length)
        assert.ok(sizes.slice(0, -1).every(s => s === 32768), `write sizes ${sizes}`)
        assert.ok(sizes[sizes.length - 1] <= 32768)
        assert.equal(sizes.reduce((a, b) => a + b, 0), await streamLength(p.archive))
        assert.ok(conn.channels[0].eofCalled)
        assert.deepEqual(fs.readFileSync(path.join(folder, 'big.bin')), bytes)
    })

    test('uses a new channel per upload and unsubscribes afterwards', async () => {
        const conn = new FakeSshConnection('sh')
        await upload(conn, (await realArchive({ 'a.txt': 'a' })).archive)
        await upload(conn, (await realArchive({ 'b.txt': 'b' })).archive)
        assert.equal(conn.channels.length, 2)
        for (const ch of conn.channels) {
            assert.equal(ch.data$.observerCount, 0)
            assert.equal(ch.extendedData$.observerCount, 0)
            assert.equal(ch.eof$.observerCount, 0)
        }
    })
})

describe('host responses', () => {
    test('parses the paste folder from "ok <token> <folder>", ignoring other output', async () => {
        const conn = new FakeSshConnection({ stdout: 'motd noise\nok {TOKEN} /home/u/.cache/tabby-drop-n-paste/20260101-120000-42\n' })
        assert.equal(await upload(conn, raw(Buffer.from('x'))), '/home/u/.cache/tabby-drop-n-paste/20260101-120000-42')
    })

    test('completes on the host\'s reply without waiting for the channel to close, then closes it', async () => {
        const conn = new FakeSshConnection({ stdout: 'ok {TOKEN} /home/u/.cache/tabby-drop-n-paste/20260101-120000-42\n', close: false })
        let timer: ReturnType<typeof setTimeout> | undefined
        const tooLate = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('still waiting for the channel to close after 2 s')), 2000) })
        try {
            assert.equal(await Promise.race([upload(conn, raw(Buffer.from('x'))), tooLate]), '/home/u/.cache/tabby-drop-n-paste/20260101-120000-42')
        } finally { clearTimeout(timer) }
        assert.ok(conn.channels[0].closeCalled, 'the plugin closes the upload channel itself')
    })

    /** Rejects after 2 s: the upload must not wait for the channel to close. */
    const within2s = async <T,>(p: Promise<T>): Promise<T> => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const tooLate = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('no result after 2 s')), 2000) })
        try { return await Promise.race([p, tooLate]) } finally { clearTimeout(timer) }
    }

    test('completes on the reply even when stderr without a newline arrives just before it', async () => {
        const conn = new FakeSshConnection({ close: false })
        const p = upload(conn, raw(Buffer.from('x')))
        await waitFor(() => conn.channels.length === 1 && conn.channels[0].eofCalled)
        const ch = conn.channels[0]
        ch.extendedData$.next([1, new Uint8Array(Buffer.from('tar: warning: ignoring unknown extended header keyword'))])
        ch.data$.next(new Uint8Array(Buffer.from(`ok ${ch.token} /home/u/p\n`)))
        assert.equal(await within2s(p), '/home/u/p')
    })

    test('completes when the reply arrives before EOF and ending the input then fails', async () => {
        const ch = new FakeChannel({ close: false })
        const write = ch.write.bind(ch)
        // Like a tar that stops at the end-of-archive marker: the host replies before the plugin's EOF.
        ch.write = async (chunk: Uint8Array) => { await write(chunk); ch.data$.next(new Uint8Array(Buffer.from(`ok ${ch.token} /home/u/p\n`))) }
        ch.eof = async () => { ch.eofCalled = true; throw new Error('channel closing') }
        const ssh = { openSessionChannel: async () => ({}), activateChannel: async () => ch }
        assert.equal(await within2s(upload(ssh as unknown as FakeSshConnection, raw(Buffer.from('x')))), '/home/u/p')
    })

    test('keeps spaces in the folder path', async () => {
        const conn = new FakeSshConnection({ stdout: 'ok {TOKEN} /home/me/My Pastes/20260101-120000-42\n' })
        assert.equal(await upload(conn, raw(Buffer.from('x'))), '/home/me/My Pastes/20260101-120000-42')
    })

    test('fails with the host output when there is no "ok" line', async () => {
        const conn = new FakeSshConnection({ stderr: 'mkdir: cannot create directory: Permission denied\n' })
        await assert.rejects(upload(conn, raw(Buffer.from('x'))), /mkdir: cannot create directory: Permission denied/)
    })

    test('reads stderr sent as plain bytes too (older SSH channel implementations)', async () => {
        const conn = new FakeSshConnection({ close: false })
        const p = upload(conn, raw(Buffer.from('x')))
        await waitFor(() => conn.channels.length === 1 && conn.channels[0].eofCalled)
        const ch = conn.channels[0]
        ch.extendedData$.next(new Uint8Array(Buffer.from('mkdir: Permission denied\n')))
        ch.closed$.next(undefined)
        await assert.rejects(p, { message: 'mkdir: Permission denied' })
    })

    test('accepts only the reply carrying this upload\'s token', async () => {
        const other = 'ok 0123456789abcdef0123456789abcdef /home/u/.cache/tabby-drop-n-paste/20260101-110000-7\n'
        // A leftover reply alone: its folder is not taken, and it does not show up in the error.
        await assert.rejects(upload(new FakeSshConnection({ stdout: 'start {TOKEN}\n' + other }), raw(Buffer.from('x'))), { message: 'the host\'s reply was lost; the upload may have reached the host' })
        // A leftover reply, then this upload's own.
        const conn = new FakeSshConnection({ stdout: other + 'ok {TOKEN} /home/u/.cache/tabby-drop-n-paste/20260101-120000-42\n' })
        assert.equal(await upload(conn, raw(Buffer.from('x'))), '/home/u/.cache/tabby-drop-n-paste/20260101-120000-42')
    })

    test('reports a lost reply when the host started but its reply never came, and the sh hint when there was no output at all', async () => {
        await assert.rejects(upload(new FakeSshConnection({ stdout: 'start {TOKEN}\n' }), raw(Buffer.from('x'))), { message: 'the host\'s reply was lost; the upload may have reached the host' })
        // A small upload is fully sent before a silent host's close arrives: still the sh hint.
        const silent = new FakeSshConnection({})
        await assert.rejects(upload(silent, raw(Buffer.from('x'))), { message: 'no output from host (is `sh` available?)' })
        assert.ok(silent.channels[0].eofCalled, 'the whole upload was sent')
    })

    test('stops sending when the host exits before reading, and reports its message', async () => {
        const conn = new FakeSshConnection({ stderr: 'tar not found on host\n', exitOnExec: true })
        const big = Buffer.alloc(10 * 1024 * 1024)
        await assert.rejects(upload(conn, raw(big)), { message: 'tar not found on host' })
        const ch = conn.channels[0]
        assert.ok(ch.writes.length <= 1, `${ch.writes.length} chunks sent after the host had exited`)
        assert.equal(ch.eofCalled, false)
    })

    /** A channel whose writes fail like a closing SSH channel; the host closes it after `closeAfterMs` (never if null). */
    const failingWrites = (closeAfterMs: number | null) => {
        const ch = new FakeChannel({ stderr: 'tar not found on host\n', close: false })
        ch.write = async () => {
            if (closeAfterMs !== null) {
                setTimeout(() => { ch.extendedData$.next(new Uint8Array(Buffer.from('tar not found on host\n'))); ch.closed$.next(undefined); ch.closed$.complete() }, closeAfterMs)
            }
            throw new Error('channel closed')
        }
        return { ssh: { openSessionChannel: async () => ({}), activateChannel: async () => ch }, ch }
    }

    test('a write refused while the host is exiting reports the host\'s message', async () => {
        const { ssh } = failingWrites(10)
        await assert.rejects(upload(ssh as unknown as FakeSshConnection, raw(Buffer.alloc(1000))), { message: 'tar not found on host' })
    })

    test('a write refused on a channel that stays open reports the write error', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] })
        const { ssh } = failingWrites(null)
        const p = upload(ssh as unknown as FakeSshConnection, raw(Buffer.alloc(1000)))
        for (let i = 0; i < 20; i++) { await tick() }
        t.mock.timers.tick(2000)
        await assert.rejects(p, { message: 'channel closed' })
    })

    test('reports a failure to read local files', async () => {
        const conn = new FakeSshConnection({ stdout: 'ok {TOKEN} /x\n' })
        const failing: Archive = { bytes: 10, open: () => new Readable({ read () { this.destroy(new Error('EACCES: permission denied')) } }) }
        await assert.rejects(upload(conn, failing), /EACCES/)
        assert.ok(conn.channels[0].eofCalled, 'the host\'s stdin is ended so its tar exits')
    })

    test('times out when the connection never opens a channel', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] })
        const stuck = { openSessionChannel: () => new Promise(() => {}), activateChannel: async () => { throw new Error('unreachable') } }
        const p = upload(stuck as unknown as FakeSshConnection, raw(Buffer.alloc(1000)))
        await tick()
        t.mock.timers.tick(15000 + 1000 / 50)
        await assert.rejects(p, /timeout/)
    })

    test('times out when the host never closes the channel', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] })
        const conn = new FakeSshConnection({ close: false })
        const archive = raw(Buffer.alloc(1000))
        const p = upload(conn, archive)
        for (let i = 0; i < 20; i++) { await tick() }
        t.mock.timers.tick(15000 + archive.bytes / 50 - 1)
        let settled = false
        p.then(() => { settled = true }, () => { settled = true })
        await tick()
        assert.equal(settled, false, 'must not time out early')
        t.mock.timers.tick(2)
        await assert.rejects(p, /timeout/)
        assert.ok(conn.channels[0].eofCalled)
    })

    test('times out when reading local files stalls, and ends the host\'s stdin', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] })
        const conn = new FakeSshConnection({ stdout: 'ok {TOKEN} /x\n' })
        let stream: Readable | undefined
        // Like a read from a stale network mount: no data, no end, no error.
        const stalled: Archive = { bytes: 1000, open: () => { stream = new Readable({ read () {} }); return stream } }
        const p = upload(conn, stalled)
        let settled = false
        p.then(() => { settled = true }, () => { settled = true })
        for (let i = 0; i < 20; i++) { await tick() }
        t.mock.timers.tick(15000 + stalled.bytes / 50)
        for (let i = 0; i < 20; i++) { await tick() }
        assert.ok(settled, 'the upload gave up instead of waiting for the read forever')
        await assert.rejects(p, /timeout/)
        assert.ok(stream!.destroyed, 'the local stream is closed')
        assert.ok(conn.channels[0].eofCalled, 'the host\'s stdin is ended so its tar exits')
    })

    test('allows more time for bigger pastes', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] })
        const conn = new FakeSshConnection({ close: false })
        const p = upload(conn, raw(Buffer.from('x'), 10 * 1024 * 1024))
        for (let i = 0; i < 20; i++) { await tick() }
        t.mock.timers.tick(15000 + 1000)
        let settled = false
        p.then(() => { settled = true }, () => { settled = true })
        await tick()
        assert.equal(settled, false)
        t.mock.timers.tick(10 * 1024 * 1024 / 50)
        await assert.rejects(p, /timeout/)
    })
})

describe('upload path from the settings', () => {
    const okHost = () => new FakeSshConnection({ stdout: 'ok {TOKEN} /x/20260101-120000-42\n' })
    const setPath = (uploadPath: unknown) => useConfig({ store: { dropNPaste: { uploadPath } } })
    afterEach(() => useConfig(null))

    test('the exec carries the quoted upload path when one is set', async () => {
        setPath('/data/my uploads')
        const conn = okHost()
        await upload(conn, raw(Buffer.from('x')))
        assert.equal(conn.channels[0].execs.length, 1)
        assertRemoteCommand(conn.channels[0].execs[0], remoteCommand, '/data/my uploads')
        assert.ok(conn.channels[0].execs[0].endsWith(" '/data/my uploads'"), 'quoted, after the token')
    })

    test('the exec is the script with the token alone when no upload path is set', async () => {
        setPath('   ')
        const conn = okHost()
        await upload(conn, raw(Buffer.from('x')))
        assert.equal(conn.channels[0].execs.length, 1)
        assertRemoteCommand(conn.channels[0].execs[0], remoteCommand, '')
    })

    test('reads the setting at upload time, so a change applies to a transport resolved earlier', async () => {
        const conn = okHost()
        const transport = (await resolveTransport(asTab({ sshSession: { ssh: conn } })))!
        setPath('/later')
        await transport.upload(raw(Buffer.from('x')))
        assert.equal(conn.channels[0].execs.length, 1)
        assertRemoteCommand(conn.channels[0].execs[0], remoteCommand, '/later')
    })

    for (const [label, bad, why] of [
        ['a newline', '/data/a\nb', 'a control character'], ['a tab', '/data/a\tb', 'a control character'], ['DEL', '/data/a\x7fb', 'a control character'],
        ['a backslash (fish reads it as an escape)', 'uploads\\', 'a backslash'],
    ]) {
        test(`an upload path with ${label} is refused before any channel is opened`, async () => {
            setPath(bad)
            const conn = okHost()
            await assert.rejects(upload(conn, raw(Buffer.from('x'))), new RegExp(`upload path in Settings contains ${why}`))
            assert.equal(conn.channels.length, 0)
        })
    }
})
