// Runs the host-side script (REMOTE_SH) for real with the local `sh`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { loadPlugin } from './helpers/load-plugin.mts'
import { tempDir, waitFor } from './helpers/fakes.mts'

const { plugin, home } = loadPlugin()
const { REMOTE_SH } = plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh'
const DAY = 24 * 60 * 60

function runRemote (base: string, ext: string, input: Buffer, env: Record<string, string> = {}) {
    const r = spawnSync('sh', ['-c', REMOTE_SH, 'sh', base, ext], { input, env: { ...process.env, ...env } })
    return { status: r.status, stdout: r.stdout.toString(), stderr: r.stderr.toString() }
}

test('saves stdin under PASTE_PLUS_DIR (created if missing) and prints "ok <ext> <path>"', { skip }, () => {
    const dir = path.join(tempDir(), 'nested', 'shots')
    const bytes = Buffer.alloc(100 * 1024)
    for (let i = 0; i < bytes.length; i++) { bytes[i] = i % 256 } // includes 0x00 and 0xff
    const r = runRemote('photo', 'png', bytes, { PASTE_PLUS_DIR: dir })
    assert.equal(r.status, 0, r.stderr)
    const m = /^ok png (.+)$/.exec(r.stdout.trim())
    assert.ok(m, r.stdout)
    const file = m[1]
    assert.equal(path.dirname(file), dir)
    assert.match(path.basename(file), /^shot-\d{8}-\d{6}-\d+-photo\.png$/)
    assert.deepEqual(fs.readFileSync(file), bytes)
})

test('makes the saved file private (mode 600)', { skip }, () => {
    const dir = tempDir()
    const r = runRemote('p', 'jpg', Buffer.from('x'), { PASTE_PLUS_DIR: dir })
    const file = r.stdout.trim().split(' ').slice(2).join(' ')
    assert.equal(fs.statSync(file).mode & 0o777, 0o600)
})

test('keeps the file private while it is still being written', { skip }, async () => {
    const dir = tempDir()
    const child = spawn('sh', ['-c', REMOTE_SH, 'sh', 'slow', 'png'], { env: { ...process.env, PASTE_PLUS_DIR: dir }, stdio: ['pipe', 'pipe', 'pipe'] })
    const exited = new Promise(resolve => child.on('close', resolve))
    let modeWhileWriting: number
    try {
        child.stdin.write('partial upload')
        await waitFor(() => fs.readdirSync(dir).length === 1)
        modeWhileWriting = fs.statSync(path.join(dir, fs.readdirSync(dir)[0])).mode & 0o777
    } finally {
        child.stdin.end() // always let the script finish, or the test run hangs
    }
    assert.equal(await exited, 0)
    assert.equal(modeWhileWriting, 0o600, 'readable by others before the upload finished')
})

test('creates missing folders private (mode 700)', { skip }, () => {
    const base = tempDir()
    const dir = path.join(base, 'new', 'uploads')
    const r = runRemote('p', 'png', Buffer.from('x'), { PASTE_PLUS_DIR: dir })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
    assert.equal(fs.statSync(path.join(base, 'new')).mode & 0o777, 0o700)
})

test('fails and leaves no file when stdin is empty', { skip }, () => {
    const dir = tempDir()
    const r = runRemote('p', 'png', Buffer.alloc(0), { PASTE_PLUS_DIR: dir })
    assert.notEqual(r.status, 0)
    assert.doesNotMatch(r.stdout, /^ok /m)
    assert.deepEqual(fs.readdirSync(dir), [])
})

test('prunes its own files older than 2 days, keeping recent ones and other files', { skip }, () => {
    const dir = tempDir()
    const now = Date.now() / 1000
    const make = (name: string, ageDays: number) => {
        const p = path.join(dir, name)
        fs.writeFileSync(p, 'x')
        fs.utimesSync(p, now - ageDays * DAY, now - ageDays * DAY)
    }
    make('shot-old.png', 4)
    make('shot-recent.png', 1)
    make('keep-me.txt', 4)
    const r = runRemote('new', 'png', Buffer.from('x'), { PASTE_PLUS_DIR: dir })
    assert.equal(r.status, 0, r.stderr)
    const left = fs.readdirSync(dir).sort()
    assert.ok(!left.includes('shot-old.png'))
    assert.ok(left.includes('shot-recent.png'))
    assert.ok(left.includes('keep-me.txt'))
    assert.equal(left.filter(n => /^shot-\d{8}/.test(n)).length, 1)
})

test('defaults to ~/.cache/tabby-paste-plus', { skip }, () => {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home }
    delete env.PASTE_PLUS_DIR
    const r = spawnSync('sh', ['-c', REMOTE_SH, 'sh', 'd', 'png'], { input: Buffer.from('x'), env })
    assert.equal(r.status, 0, r.stderr.toString())
    const file = r.stdout.toString().trim().split(' ').slice(2).join(' ')
    assert.equal(path.dirname(file), path.join(home, '.cache', 'tabby-paste-plus'))
})
