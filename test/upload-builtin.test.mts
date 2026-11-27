// Upload over Tabby's builtin SSH connection: a new exec channel running REMOTE_SH.
import { test, describe, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeSshConnection, asTab, tempDir, tick } from './helpers/fakes.mts'
import type { UploadItem } from '../src/types.ts'

const { resolveTransport, REMOTE_SH } = loadPlugin().plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh'
const item = (bytes: Buffer, base = 'photo', ext = 'png'): UploadItem => ({ base, ext, load: async () => bytes })
const upload = async (conn: FakeSshConnection, it: UploadItem) => (await resolveTransport(asTab({ sshSession: { ssh: conn } })))!.upload(it)

describe('against a real sh', { skip }, () => {
    let dir: string
    before(() => { dir = tempDir(); process.env.PASTE_PLUS_DIR = dir })

    test('writes the bytes on the host and returns the absolute path', async () => {
        const bytes = Buffer.from('\x89PNG\r\n\x1a\n\x00\xff binary')
        const conn = new FakeSshConnection('sh')
        const remote = await upload(conn, item(bytes))
        assert.equal(path.dirname(remote), dir)
        assert.match(path.basename(remote), /^shot-\d{8}-\d{6}-\d+-photo\.png$/)
        assert.deepEqual(fs.readFileSync(remote), bytes)
    })

    test('runs exactly `sh -c \'<REMOTE_SH>\' sh <base> <ext>`', async () => {
        const conn = new FakeSshConnection('sh')
        await upload(conn, item(Buffer.from('x'), 'my_base', 'webp'))
        assert.deepEqual(conn.channels[0].execs, [`sh -c '${REMOTE_SH}' sh my_base webp`])
    })

    test('streams in 32 KB chunks and the host gets every byte', async () => {
        const bytes = Buffer.alloc(100 * 1024, 7)
        const conn = new FakeSshConnection('sh')
        const remote = await upload(conn, item(bytes))
        assert.deepEqual(conn.channels[0].writes.map(w => w.length), [32768, 32768, 32768, 4096])
        assert.ok(conn.channels[0].eofCalled)
        assert.deepEqual(fs.readFileSync(remote), bytes)
    })

    test('uses a new channel per upload and unsubscribes afterwards', async () => {
        const conn = new FakeSshConnection('sh')
        await upload(conn, item(Buffer.from('a')))
        await upload(conn, item(Buffer.from('b')))
        assert.equal(conn.channels.length, 2)
        for (const ch of conn.channels) {
            assert.equal(ch.data$.observerCount, 0)
            assert.equal(ch.extendedData$.observerCount, 0)
            assert.equal(ch.eof$.observerCount, 0)
        }
    })
})

describe('host responses', () => {
    test('parses the path from "ok <ext> <path>"', async () => {
        const conn = new FakeSshConnection({ stdout: 'motd noise\nok png /home/u/.cache/tabby-paste-plus/shot-1.png\n' })
        assert.equal(await upload(conn, item(Buffer.from('x'))), '/home/u/.cache/tabby-paste-plus/shot-1.png')
    })

    test('fails with the host output when there is no "ok" line', async () => {
        const conn = new FakeSshConnection({ stderr: 'mkdir: cannot create directory: Permission denied\n' })
        await assert.rejects(upload(conn, item(Buffer.from('x'))), /mkdir: cannot create directory: Permission denied/)
    })

    test('fails with a hint when the host prints nothing', async () => {
        const conn = new FakeSshConnection({})
        await assert.rejects(upload(conn, item(Buffer.from('x'))), /no output from host \(is `sh` available\?\)/)
    })

    test('refuses empty data without opening a channel', async () => {
        const conn = new FakeSshConnection({})
        await assert.rejects(upload(conn, item(Buffer.alloc(0))), /empty image/)
        assert.equal(conn.channels.length, 0)
    })

    test('times out when the host never closes the channel', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] })
        const conn = new FakeSshConnection({ close: false })
        const bytes = Buffer.alloc(1000)
        const p = upload(conn, item(bytes))
        for (let i = 0; i < 10; i++) { await tick() }
        t.mock.timers.tick(15000 + bytes.length / 50 - 1)
        let settled = false
        p.then(() => { settled = true }, () => { settled = true })
        await tick()
        assert.equal(settled, false, 'must not time out early')
        t.mock.timers.tick(2)
        await assert.rejects(p, /timeout/)
    })
})
