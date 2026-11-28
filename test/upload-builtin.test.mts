// Upload over Tabby's builtin SSH connection: a new exec channel running REMOTE_SH (with the upload path), fed the archive.
import { test, describe, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeChannel, FakeSshConnection, asTab, tempDir, tick, waitFor } from './helpers/fakes.mts'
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
    before(() => { dir = tempDir(); useConfig({ store: { dropNPaste: { uploadPath: dir } } }) })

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

    test('runs exactly the remote command for the upload path from the settings', async () => {
        const conn = new FakeSshConnection('sh')
        await upload(conn, (await realArchive({ 'x.txt': 'x' })).archive)
        assert.deepEqual(conn.channels[0].execs, [remoteCommand(dir)])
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
    test('parses the paste folder from "ok <folder>", ignoring other output', async () => {
        const conn = new FakeSshConnection({ stdout: 'motd noise\nok /home/u/.cache/tabby-drop-n-paste/20260101-120000-42\n' })
        assert.equal(await upload(conn, raw(Buffer.from('x'))), '/home/u/.cache/tabby-drop-n-paste/20260101-120000-42')
    })

    test('keeps spaces in the folder path', async () => {
        const conn = new FakeSshConnection({ stdout: 'ok /home/me/My Pastes/20260101-120000-42\n' })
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

    test('fails with a hint when the host prints nothing', async () => {
        const conn = new FakeSshConnection({})
        await assert.rejects(upload(conn, raw(Buffer.from('x'))), /no output from host \(is `sh` available\?\)/)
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
        const conn = new FakeSshConnection({ stdout: 'ok /x\n' })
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
        const conn = new FakeSshConnection({ stdout: 'ok /x\n' })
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
    const okHost = () => new FakeSshConnection({ stdout: 'ok /x/20260101-120000-42\n' })
    const setPath = (uploadPath: unknown) => useConfig({ store: { dropNPaste: { uploadPath } } })
    afterEach(() => useConfig(null))

    test('the exec carries the quoted upload path when one is set', async () => {
        setPath('/data/my uploads')
        const conn = okHost()
        await upload(conn, raw(Buffer.from('x')))
        assert.deepEqual(conn.channels[0].execs, [remoteCommand('/data/my uploads')])
        assert.ok(conn.channels[0].execs[0].endsWith(" sh '/data/my uploads'"))
    })

    test('the exec is the script alone when no upload path is set', async () => {
        setPath('   ')
        const conn = okHost()
        await upload(conn, raw(Buffer.from('x')))
        assert.deepEqual(conn.channels[0].execs, [remoteCommand('')])
    })

    test('reads the setting at upload time, so a change applies to a transport resolved earlier', async () => {
        const conn = okHost()
        const transport = (await resolveTransport(asTab({ sshSession: { ssh: conn } })))!
        setPath('/later')
        await transport.upload(raw(Buffer.from('x')))
        assert.deepEqual(conn.channels[0].execs, [remoteCommand('/later')])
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
