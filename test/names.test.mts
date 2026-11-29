// File and folder names travel inside the archive only: they never reach a shell on the host.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeSshConnection, asTab, assertRemoteCommand, skipHostSleep, tempDir } from './helpers/fakes.mts'

const { preparePaste, resolveTransport, uploadViaSystemSsh, REMOTE_SH, remoteCommand, useConfig } = loadPlugin().plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh'
if (!skip) { skipHostSleep() }
const FAKE_SSH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'fake-ssh.cts')
const NASTY = ['x;$(touch pwned).txt', "q'uote`touch pwned2`", 'a b|touch pwned3', '-rf --no-preserve-root', '$HOME.txt']

// Inside a pasted folder, where names are kept exactly (top-level names are made safe to type, see archive tests).
async function nastyPaste () {
    const src = path.join(tempDir(), 'payload')
    fs.mkdirSync(src)
    fs.writeFileSync(path.join(src, NASTY[0]), 'file')
    fs.mkdirSync(path.join(src, NASTY[1]))
    fs.writeFileSync(path.join(src, NASTY[1], NASTY[2]), 'nested')
    fs.writeFileSync(path.join(src, NASTY[3]), 'dash')
    fs.writeFileSync(path.join(src, NASTY[4]), 'dollar')
    return preparePaste([{ kind: 'path' as const, path: src }])
}

function assertUnpacked (pasteFolder: string, cwd: string) {
    const folder = path.join(pasteFolder, 'payload')
    assert.equal(fs.readFileSync(path.join(folder, NASTY[0]), 'utf8'), 'file')
    assert.equal(fs.readFileSync(path.join(folder, NASTY[1], NASTY[2]), 'utf8'), 'nested')
    assert.equal(fs.readFileSync(path.join(folder, NASTY[3]), 'utf8'), 'dash')
    assert.equal(fs.readFileSync(path.join(folder, NASTY[4]), 'utf8'), 'dollar')
    for (const where of [cwd, folder, pasteFolder, path.dirname(pasteFolder)]) {
        assert.ok(!fs.readdirSync(where).some(n => n.startsWith('pwned')), `a command ran in ${where}`)
    }
}

test('the remote command is fixed text: no name appears in it', () => {
    for (const n of NASTY) { assert.ok(!REMOTE_SH.includes(n)) }
    assert.ok(!REMOTE_SH.includes("'"), 'the script must not contain single quotes: it is wrapped in them')
})

test('builtin SSH: names arrive exactly and only through the archive', { skip }, async () => {
    const dir = tempDir()
    useConfig({ store: { dropNPaste: { uploadPath: dir } } })
    const cwd = process.cwd()
    const before = fs.readdirSync(cwd)
    const conn = new FakeSshConnection('sh')
    const { folder } = await (await resolveTransport(asTab({ sshSession: { ssh: conn } })))!.upload((await nastyPaste()).archive, { target: '', cleanupDays: 7 })
    assert.equal(conn.channels[0].execs.length, 1)
    assertRemoteCommand(conn.channels[0].execs[0], remoteCommand, dir)
    assertUnpacked(folder, dir)
    assert.deepEqual(fs.readdirSync(cwd), before)
})

test('system ssh: names arrive exactly and only through the archive', { skip }, async () => {
    const dir = tempDir()
    const log = path.join(tempDir(), 'fake-ssh.json')
    useConfig({ store: { dropNPaste: { uploadPath: dir } } })
    process.env.FAKE_SSH_LOG = log
    fs.chmodSync(FAKE_SSH, 0o755)
    const { folder } = await uploadViaSystemSsh({ prefix: [], dest: 'h' }, (await nastyPaste()).archive, { target: '', cleanupDays: 7 }, FAKE_SSH)
    const { args } = JSON.parse(fs.readFileSync(log, 'utf8')) as { args: string[] }
    for (const n of NASTY) { assert.ok(!args.some(a => a.includes(n)), `${n} in ssh argv`) }
    assertRemoteCommand(args[args.length - 1], remoteCommand, dir)
    assertUnpacked(folder, dir)
})

test('builtin SSH, terminal\'s current folder: names arrive exactly and only through the archive', { skip }, async () => {
    const target = tempDir()
    const cwd = process.cwd()
    const before = fs.readdirSync(cwd)
    const conn = new FakeSshConnection('sh')
    const reply = await (await resolveTransport(asTab({ sshSession: { ssh: conn } })))!.upload((await nastyPaste()).archive, { target, cleanupDays: 7 })
    for (const n of NASTY) { assert.ok(!conn.channels[0].execs[0].includes(n)) }
    assert.deepEqual([...reply.finals], [['payload', 'payload']])
    assertUnpacked(reply.folder, target)
    assert.deepEqual(fs.readdirSync(cwd), before)
})
