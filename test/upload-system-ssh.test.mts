// Upload for local tabs running `ssh`: a second, non-interactive ssh (here: test/helpers/fake-ssh.cts).
import { test, before, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadPlugin } from './helpers/load-plugin.mts'
import { tempDir } from './helpers/fakes.mts'
import type { SshTarget, UploadItem } from '../src/types.ts'

const { uploadViaSystemSsh, REMOTE_SH } = loadPlugin().plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh and an executable script'
const FAKE_SSH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'fake-ssh.cts')
const item = (bytes: Buffer, base = 'photo', ext = 'png'): UploadItem => ({ base, ext, load: async () => bytes })
const target: SshTarget = { prefix: ['-p', '2222'], dest: 'user@host' }
let dir: string
let logFile: string

before(() => {
    dir = tempDir()
    logFile = path.join(tempDir(), 'fake-ssh.json')
    process.env.PASTE_PLUS_DIR = dir
    process.env.FAKE_SSH_LOG = logFile
    fs.chmodSync(FAKE_SSH, 0o755)
})
afterEach(() => { delete process.env.FAKE_SSH_MODE })

const lastCall = (): { args: string[], SSH_AUTH_SOCK: string | null } => JSON.parse(fs.readFileSync(logFile, 'utf8'))

test('runs ssh non-interactively with the user\'s options, then the remote script', { skip }, async () => {
    await uploadViaSystemSsh(target, item(Buffer.from('x')), FAKE_SSH)
    assert.deepEqual(lastCall().args, [
        '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15',
        '-p', '2222', 'user@host',
        `sh -c '${REMOTE_SH}' sh photo png`,
    ])
})

test('writes the bytes on the host and returns the absolute path', { skip }, async () => {
    const bytes = Buffer.alloc(80 * 1024, 0xab)
    const remote = await uploadViaSystemSsh(target, item(bytes, 'big', 'jpg'), FAKE_SSH)
    assert.equal(path.dirname(remote), dir)
    assert.match(path.basename(remote), /^shot-\d{8}-\d{6}-\d+-big\.jpg$/)
    assert.deepEqual(fs.readFileSync(remote), bytes)
})

test('passes the agent socket of the user\'s ssh process', { skip }, async () => {
    await uploadViaSystemSsh({ ...target, agentSock: '/tmp/agent.test.sock' }, item(Buffer.from('x')), FAKE_SSH)
    assert.equal(lastCall().SSH_AUTH_SOCK, '/tmp/agent.test.sock')
})

test('explains that a key, agent or ControlMaster is needed when auth fails', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'deny'
    await assert.rejects(
        uploadViaSystemSsh(target, item(Buffer.from('x')), FAKE_SSH),
        /Permission denied \(publickey\)\. \(needs key\/agent or ControlMaster: the upload ssh runs non-interactively\)/,
    )
})

test('reports the exit code when ssh fails silently', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'silent-fail'
    await assert.rejects(uploadViaSystemSsh(target, item(Buffer.from('x')), FAKE_SSH), { message: 'ssh exited with 3' })
})

test('keeps only the last two lines of ssh\'s error output', { skip }, async () => {
    process.env.FAKE_SSH_MODE = 'noisy-fail'
    await assert.rejects(uploadViaSystemSsh(target, item(Buffer.from('x')), FAKE_SSH), { message: 'line two line three' })
})

test('rejects when the ssh binary does not exist', { skip }, async () => {
    await assert.rejects(uploadViaSystemSsh(target, item(Buffer.from('x')), path.join(dir, 'no-such-ssh')), /ENOENT/)
})

test('refuses empty data', async () => {
    await assert.rejects(uploadViaSystemSsh(target, item(Buffer.alloc(0)), FAKE_SSH), /empty image/)
})
