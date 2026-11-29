// Upload for local tabs running `ssh`: a second, non-interactive ssh (here: test/helpers/fake-ssh.cts).
import { test, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { loadPlugin } from './helpers/load-plugin.mts'
import { addNoOpSleep, assertRemoteCommand, skipHostSleep, tempDir, tick, waitFor } from './helpers/fakes.mts'
import type { Archive, SshTarget, UploadOptions } from '../src/types.ts'

const { uploadViaSystemSsh, preparePaste, remoteCommand, useConfig } = loadPlugin().plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh and an executable script'
const FAKE_SSH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'fake-ssh.cts')
const target: SshTarget = { prefix: ['-p', '2222'], dest: 'user@host' }
const tiny: Archive = { bytes: 1, open: () => Readable.from([Buffer.from('x')]) }
const TO_UPLOAD_FOLDER: UploadOptions = { target: '', cleanupDays: 7 }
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
    skipHostSleep()
})
afterEach(() => { delete process.env.FAKE_SSH_MODE; delete process.env.FAKE_SSH_HOST_PATH })

const lastCall = (): { args: string[], SSH_AUTH_SOCK: string | null, pid: number } => JSON.parse(fs.readFileSync(logFile, 'utf8'))

test('runs ssh non-interactively with the user\'s options, then the remote script with the upload\'s token and path', { skip }, async () => {
    await uploadViaSystemSsh(target, await archiveOf({ 'x.txt': 'x' }), TO_UPLOAD_FOLDER, FAKE_SSH)
    const { args } = lastCall()
    assert.deepEqual(args.slice(0, -1), ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-p', '2222', 'user@host'])
    assertRemoteCommand(args[args.length - 1], remoteCommand, dir)
})

test('completes on the reply while ssh is still running', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'reply-and-linger'
    let timer: ReturnType<typeof setTimeout> | undefined
    const tooLate = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('still waiting for ssh to exit after 2 s')), 2000) })
    try {
        assert.equal((await Promise.race([uploadViaSystemSsh(target, tiny, TO_UPLOAD_FOLDER, FAKE_SSH), tooLate])).folder, '/remote/p')
    } finally {
        clearTimeout(timer)
        try { process.kill(lastCall().pid) } catch { /* already gone */ }
    }
})

test('passes a set upload path quoted, as the script\'s last argument', { skip }, async () => {
    const quoted = path.join(dir, 'with space')
    const { folder } = await uploadViaSystemSsh(target, await archiveOf({ 'q.txt': 'q' }), TO_UPLOAD_FOLDER, FAKE_SSH, quoted)
    assertRemoteCommand(lastCall().args.at(-1)!, remoteCommand, quoted)
    assert.ok(lastCall().args.at(-1)!.endsWith(` '${quoted}'`), 'quoted, the last argument')
    assert.equal(path.dirname(folder), quoted)
})

test('passes \'\' for the upload path when none is set', { skip }, async () => {
    useConfig({ store: { dropNPaste: { uploadPath: '' } } })
    try {
        await uploadViaSystemSsh(target, await archiveOf({ 'n.txt': 'n' }), TO_UPLOAD_FOLDER, FAKE_SSH)
        assertRemoteCommand(lastCall().args.at(-1)!, remoteCommand, '')
    } finally { useConfig({ store: { dropNPaste: { uploadPath: dir } } }) }
})

for (const [label, bad, why] of [['a newline', '/data/a\nb', 'a control character'], ['a tab', '/data/a\tb', 'a control character'], ['a backslash', 'a\\b', 'a backslash']]) {
    test(`refuses an upload path with ${label} before starting ssh`, { skip }, async () => {
        fs.rmSync(logFile, { force: true })
        await assert.rejects(uploadViaSystemSsh(target, await archiveOf({ 'c.txt': 'c' }), TO_UPLOAD_FOLDER, FAKE_SSH, bad), new RegExp(`upload path in Settings contains ${why}`))
        assert.ok(!fs.existsSync(logFile), 'ssh was started')
    })
}

test('passes the cleanup age and the terminal\'s current folder it is given', { skip }, async () => {
    const folder = tempDir()
    await uploadViaSystemSsh(target, await archiveOf({ 'o.txt': 'o' }), { target: folder, cleanupDays: 30 }, FAKE_SSH)
    assertRemoteCommand(lastCall().args.at(-1)!, remoteCommand, dir, { target: folder, cleanupDays: 30 })
})

for (const [label, bad, why] of [['a newline', '/home/u/a\nb', 'a control character'], ['a backslash', '/home/u/a\\b', 'a backslash']]) {
    test(`refuses a terminal folder with ${label} before starting ssh`, { skip }, async () => {
        fs.rmSync(logFile, { force: true })
        await assert.rejects(uploadViaSystemSsh(target, tiny, { target: bad, cleanupDays: 7 }, FAKE_SSH), new RegExp(`the terminal's current folder contains ${why}`))
        assert.ok(!fs.existsSync(logFile), 'ssh was started')
    })
}

test('copies into the terminal\'s current folder and returns it with each item\'s final name', { skip }, async () => {
    const folder = tempDir()
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'old')
    const reply = await uploadViaSystemSsh(target, await archiveOf({ 'notes.txt': 'new', 'src/a.ts': 'a' }), { target: folder, cleanupDays: 7 }, FAKE_SSH)
    assert.equal(reply.folder, folder, 'as the shell sees it (pwd), symbolic links not resolved')
    assert.equal(reply.fallback, undefined)
    assert.deepEqual([...reply.finals].sort(), [['notes.txt', 'notes_2.txt'], ['src', 'src']])
    assert.equal(fs.readFileSync(path.join(folder, 'src', 'a.ts'), 'utf8'), 'a')
})

test('a move that fails partway: the error names the items already in the terminal\'s current folder', { skip }, async () => {
    const folder = tempDir()
    const bin = tempDir()
    // An mv that works once, then fails, as with a permission or I/O error on the second item.
    fs.writeFileSync(path.join(bin, 'mv'), `#!/bin/sh\nif [ -e "${bin}/used" ]; then echo "mv: cannot move: Input/output error" >&2; exit 1; fi\n: > "${bin}/used"\nexec /bin/mv "$@"\n`, { mode: 0o755 })
    process.env.FAKE_SSH_HOST_PATH = bin + path.delimiter + process.env.PATH
    try {
        await assert.rejects(uploadViaSystemSsh(target, await archiveOf({ 'a.txt': 'a', 'b.txt': 'b' }), { target: folder, cleanupDays: 7 }, FAKE_SSH),
            { message: `mv: cannot move: Input/output error (already in ${folder}: a.txt)` })
    } finally { delete process.env.FAKE_SSH_HOST_PATH }
    assert.deepEqual(fs.readdirSync(folder), ['a.txt'], 'the staging folder is gone; the moved item stays')
})

test('falls back to the upload folder when the terminal\'s current folder is gone, and says why', { skip }, async () => {
    const gone = path.join(tempDir(), 'gone')
    const reply = await uploadViaSystemSsh(target, await archiveOf({ 'f.txt': 'f' }), { target: gone, cleanupDays: 7 }, FAKE_SSH)
    assert.equal(path.dirname(reply.folder), dir)
    assert.equal(reply.fallback, 'missing')
    assert.ok(!fs.existsSync(gone))
})

test('unpacks files and folders on the host and returns the paste folder', { skip }, async () => {
    const bytes = Buffer.alloc(80 * 1024, 0xab)
    const { folder } = await uploadViaSystemSsh(target, await archiveOf({ 'big.jpg': bytes, 'docs/guide/intro.md': '# hi' }), TO_UPLOAD_FOLDER, FAKE_SSH)
    assert.equal(path.dirname(folder), dir)
    assert.match(path.basename(folder), /^\d{8}-\d{6}-\d+$/)
    assert.deepEqual(fs.readFileSync(path.join(folder, 'big.jpg')), bytes)
    assert.equal(fs.readFileSync(path.join(folder, 'docs', 'guide', 'intro.md'), 'utf8'), '# hi')
})

test('stops an upload ssh that is still running 5 s after the reply', { skip }, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    process.env.FAKE_SSH_MODE = 'reply-and-linger'
    assert.equal((await uploadViaSystemSsh(target, tiny, TO_UPLOAD_FOLDER, FAKE_SSH)).folder, '/remote/p')
    const { pid } = lastCall()
    const alive = () => { try { process.kill(pid, 0); return true } catch { return false } }
    try {
        t.mock.timers.tick(4900)
        for (let i = 0; i < 20; i++) { await tick() }
        assert.ok(alive(), 'stopped before 5 s')
        t.mock.timers.tick(100)
        await waitFor(() => !alive())
    } finally {
        if (alive()) { process.kill(pid) }
    }
})

test('reports a host without tar, without waiting for the whole upload', { skip }, async () => {
    const bin = addNoOpSleep(tempDir()) // the "host" has sh and sleep but no tar
    fs.symlinkSync('/bin/sh', path.join(bin, 'sh'))
    process.env.FAKE_SSH_HOST_PATH = bin
    const big = Buffer.alloc(20 * 1024 * 1024, 1) // far more than a pipe buffer: the host never reads it
    await assert.rejects(uploadViaSystemSsh(target, await archiveOf({ 'big.bin': big }), TO_UPLOAD_FOLDER, FAKE_SSH), { message: 'tar not found on host' })
})

test('passes the agent socket of the user\'s ssh process', { skip }, async () => {
    await uploadViaSystemSsh({ ...target, agentSock: '/tmp/agent.test.sock' }, tiny, TO_UPLOAD_FOLDER, FAKE_SSH).catch(() => {})
    assert.equal(lastCall().SSH_AUTH_SOCK, '/tmp/agent.test.sock')
})

test('explains that a key, agent or ControlMaster is needed when auth fails', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'deny'
    await assert.rejects(
        uploadViaSystemSsh(target, tiny, TO_UPLOAD_FOLDER, FAKE_SSH),
        /Permission denied \(publickey\)\. \(needs key\/agent or ControlMaster: the upload ssh runs non-interactively\)/,
    )
})

test('reports the exit code when ssh fails silently', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'silent-fail'
    await assert.rejects(uploadViaSystemSsh(target, tiny, TO_UPLOAD_FOLDER, FAKE_SSH), { message: 'ssh exited with 3' })
})

test('keeps only the last two lines of ssh\'s error output', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'noisy-fail'
    await assert.rejects(uploadViaSystemSsh(target, tiny, TO_UPLOAD_FOLDER, FAKE_SSH), { message: 'line two line three' })
})

test('does not surface EPIPE when ssh exits before reading a large upload', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'noisy-fail'
    const big: Archive = { bytes: 8 * 1024 * 1024, open: () => Readable.from([Buffer.alloc(8 * 1024 * 1024)]) }
    await assert.rejects(uploadViaSystemSsh(target, big, TO_UPLOAD_FOLDER, FAKE_SSH), { message: 'line two line three' })
})

test('reports a failure to read local files and stops ssh', { skip }, async () => {
    const failing: Archive = { bytes: 10, open: () => new Readable({ read () { this.destroy(new Error('EACCES: permission denied')) } }) }
    await assert.rejects(uploadViaSystemSsh(target, failing, TO_UPLOAD_FOLDER, FAKE_SSH), /EACCES/)
})

test('rejects when the ssh binary does not exist', { skip }, async () => {
    await assert.rejects(uploadViaSystemSsh(target, tiny, TO_UPLOAD_FOLDER, path.join(dir, 'no-such-ssh')), /ENOENT/)
})
