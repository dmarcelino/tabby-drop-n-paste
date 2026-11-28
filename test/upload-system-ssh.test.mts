// Upload for local tabs running `ssh`: a second, non-interactive ssh (here: test/helpers/fake-ssh.cts).
import { test, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { loadPlugin } from './helpers/load-plugin.mts'
import { tempDir } from './helpers/fakes.mts'
import type { Archive, SshTarget } from '../src/types.ts'

const { uploadViaSystemSsh, preparePaste, remoteCommand, useConfig } = loadPlugin().plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh and an executable script'
const FAKE_SSH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'fake-ssh.cts')
const target: SshTarget = { prefix: ['-p', '2222'], dest: 'user@host' }
const tiny: Archive = { bytes: 1, open: () => Readable.from([Buffer.from('x')]) }
let dir: string
let logFile: string

const archiveOf = async (spec: Record<string, string | Buffer>) => {
    const src = tempDir()
    for (const [name, content] of Object.entries(spec)) { fs.mkdirSync(path.dirname(path.join(src, name)), { recursive: true }); fs.writeFileSync(path.join(src, name), content) }
    const top = [...new Set(Object.keys(spec).map(n => n.split('/')[0]))]
    return (await preparePaste(top.map(n => ({ kind: 'path' as const, path: path.join(src, n) })))).archive
}

before(() => {
    dir = tempDir()
    logFile = path.join(tempDir(), 'fake-ssh.json')
    useConfig({ store: { dropNPaste: { uploadPath: dir } } })
    process.env.FAKE_SSH_LOG = logFile
    fs.chmodSync(FAKE_SSH, 0o755)
})
afterEach(() => { delete process.env.FAKE_SSH_MODE; delete process.env.FAKE_SSH_HOST_PATH })

const lastCall = (): { args: string[], SSH_AUTH_SOCK: string | null } => JSON.parse(fs.readFileSync(logFile, 'utf8'))

test('runs ssh non-interactively with the user\'s options, then the remote script with the upload path', { skip }, async () => {
    await uploadViaSystemSsh(target, await archiveOf({ 'x.txt': 'x' }), FAKE_SSH)
    assert.deepEqual(lastCall().args, [
        '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15',
        '-p', '2222', 'user@host',
        remoteCommand(dir),
    ])
})

test('passes a set upload path quoted, as the script\'s only argument', { skip }, async () => {
    const quoted = path.join(dir, 'with space')
    const folder = await uploadViaSystemSsh(target, await archiveOf({ 'q.txt': 'q' }), FAKE_SSH, quoted)
    assert.equal(lastCall().args.at(-1), remoteCommand(quoted))
    assert.ok(lastCall().args.at(-1)!.endsWith(` sh '${quoted}'`))
    assert.equal(path.dirname(folder), quoted)
})

test('sends the script alone when no upload path is set', { skip }, async () => {
    useConfig({ store: { dropNPaste: { uploadPath: '' } } })
    try {
        await uploadViaSystemSsh(target, await archiveOf({ 'n.txt': 'n' }), FAKE_SSH)
        assert.equal(lastCall().args.at(-1), remoteCommand(''))
    } finally { useConfig({ store: { dropNPaste: { uploadPath: dir } } }) }
})

for (const [label, bad, why] of [['a newline', '/data/a\nb', 'a control character'], ['a tab', '/data/a\tb', 'a control character'], ['a backslash', 'a\\b', 'a backslash']]) {
    test(`refuses an upload path with ${label} before starting ssh`, { skip }, async () => {
        fs.rmSync(logFile, { force: true })
        await assert.rejects(uploadViaSystemSsh(target, await archiveOf({ 'c.txt': 'c' }), FAKE_SSH, bad), new RegExp(`upload path in Settings contains ${why}`))
        assert.ok(!fs.existsSync(logFile), 'ssh was started')
    })
}

test('unpacks files and folders on the host and returns the paste folder', { skip }, async () => {
    const bytes = Buffer.alloc(80 * 1024, 0xab)
    const folder = await uploadViaSystemSsh(target, await archiveOf({ 'big.jpg': bytes, 'docs/guide/intro.md': '# hi' }), FAKE_SSH)
    assert.equal(path.dirname(folder), dir)
    assert.match(path.basename(folder), /^\d{8}-\d{6}-\d+$/)
    assert.deepEqual(fs.readFileSync(path.join(folder, 'big.jpg')), bytes)
    assert.equal(fs.readFileSync(path.join(folder, 'docs', 'guide', 'intro.md'), 'utf8'), '# hi')
})

test('reports a host without tar, without waiting for the whole upload', { skip }, async () => {
    const bin = tempDir() // the "host" has sh but no tar
    fs.symlinkSync('/bin/sh', path.join(bin, 'sh'))
    process.env.FAKE_SSH_HOST_PATH = bin
    const big = Buffer.alloc(20 * 1024 * 1024, 1) // far more than a pipe buffer: the host never reads it
    await assert.rejects(uploadViaSystemSsh(target, await archiveOf({ 'big.bin': big }), FAKE_SSH), { message: 'tar not found on host' })
})

test('passes the agent socket of the user\'s ssh process', { skip }, async () => {
    await uploadViaSystemSsh({ ...target, agentSock: '/tmp/agent.test.sock' }, tiny, FAKE_SSH).catch(() => {})
    assert.equal(lastCall().SSH_AUTH_SOCK, '/tmp/agent.test.sock')
})

test('explains that a key, agent or ControlMaster is needed when auth fails', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'deny'
    await assert.rejects(
        uploadViaSystemSsh(target, tiny, FAKE_SSH),
        /Permission denied \(publickey\)\. \(needs key\/agent or ControlMaster: the upload ssh runs non-interactively\)/,
    )
})

test('reports the exit code when ssh fails silently', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'silent-fail'
    await assert.rejects(uploadViaSystemSsh(target, tiny, FAKE_SSH), { message: 'ssh exited with 3' })
})

test('keeps only the last two lines of ssh\'s error output', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'noisy-fail'
    await assert.rejects(uploadViaSystemSsh(target, tiny, FAKE_SSH), { message: 'line two line three' })
})

test('does not surface EPIPE when ssh exits before reading a large upload', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'noisy-fail'
    const big: Archive = { bytes: 8 * 1024 * 1024, open: () => Readable.from([Buffer.alloc(8 * 1024 * 1024)]) }
    await assert.rejects(uploadViaSystemSsh(target, big, FAKE_SSH), { message: 'line two line three' })
})

test('reports a failure to read local files and stops ssh', { skip }, async () => {
    const failing: Archive = { bytes: 10, open: () => new Readable({ read () { this.destroy(new Error('EACCES: permission denied')) } }) }
    await assert.rejects(uploadViaSystemSsh(target, failing, FAKE_SSH), /EACCES/)
})

test('rejects when the ssh binary does not exist', { skip }, async () => {
    await assert.rejects(uploadViaSystemSsh(target, tiny, path.join(dir, 'no-such-ssh')), /ENOENT/)
})
