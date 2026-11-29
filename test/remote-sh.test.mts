// Runs the host-side script (REMOTE_SH) for real with the local `sh` and `tar`, fed real tar streams.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { create } from 'tar'
import { loadPlugin } from './helpers/load-plugin.mts'
import { addNoOpSleep, skipHostSleep, tempDir, waitFor } from './helpers/fakes.mts'

const { plugin, home } = loadPlugin()
const { REMOTE_SH, remoteCommand } = plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh'
const DAY = 24 * 60 * 60
const PASTE_FOLDER = /^\d{8}-\d{6}-\d+$/
const MARKER = '.tabby-drop-n-paste' // the empty file every paste folder gets; cleanup only removes marked folders
/** The upload's token, passed as $1 the way the plugin does (`sh -c '<REMOTE_SH>' sh <token> [<upload dir>]`). */
const TOKEN = '0123456789abcdef0123456789abcdef'
const folderOf = (stdout: string) => new RegExp(`^ok ${TOKEN} (.+)$`, 'm').exec(stdout)?.[1]
// The real sleep only where the 1 s wait after the reply is under test.
const REAL_PATH = skip ? process.env.PATH : skipHostSleep()

/** Builds a tar archive of `names` (relative to `cwd`) the way the plugin does: portable, no owners. */
function archiveOf (cwd: string, names: string[]): Buffer {
    const out = path.join(tempDir(), 'a.tar')
    create({ cwd, file: out, sync: true, portable: true }, names)
    return fs.readFileSync(out)
}

/** A folder with `spec` (relative path -> content, null for a folder) inside. */
function source (spec: Record<string, string | Buffer | null>): string {
    const dir = tempDir()
    for (const [rel, content] of Object.entries(spec)) {
        const p = path.join(dir, rel)
        if (content === null) { fs.mkdirSync(p, { recursive: true }) } else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content) }
    }
    return dir
}

/** `sh -c REMOTE_SH sh <token>`, with the upload directory as $2 when given (as remoteCommand() runs it). */
const argsFor = (dir?: string): string[] => dir === undefined ? ['-c', REMOTE_SH, 'sh', TOKEN] : ['-c', REMOTE_SH, 'sh', TOKEN, dir]

function runRemote (input: Buffer, dir?: string, { cwd, env = {} }: { cwd?: string, env?: NodeJS.ProcessEnv } = {}) {
    const r = spawnSync('sh', argsFor(dir), { input, cwd, env: { ...process.env, ...env } })
    const stdout = r.stdout.toString()
    const folder = folderOf(stdout)
    return { status: r.status, stdout, stderr: r.stderr.toString(), folder }
}

const uploadDir = () => path.join(tempDir(), 'nested', 'uploads')

describe('unpacking', { skip }, () => {
    test('unpacks into a new paste folder under the upload directory $2 (created if missing) and prints "start <token>" then "ok <token> <folder>"', () => {
        const dir = uploadDir()
        const r = runRemote(archiveOf(source({ 'a.txt': 'hello' }), ['a.txt']), dir)
        assert.equal(r.status, 0, r.stderr)
        assert.equal(r.stdout, `start ${TOKEN}\nok ${TOKEN} ${r.folder}\n`)
        assert.equal(path.dirname(r.folder!), dir)
        assert.match(path.basename(r.folder!), PASTE_FOLDER)
        assert.equal(fs.readFileSync(path.join(r.folder!, 'a.txt'), 'utf8'), 'hello')
    })

    test('keeps every name exactly, including spaces, dots, no extension, a leading dot and shell syntax', () => {
        const names = ['quarterly report.v2.pdf', 'Makefile', '.env', 'x;$(touch pwned).txt', "it's `here` & \"there\".md", 'ünïcødé 日本.txt']
        const src = source(Object.fromEntries(names.map(n => [n, `content of ${n}`])))
        const dir = uploadDir()
        const cwd = tempDir()
        const r = spawnSync('sh', argsFor(dir), { input: archiveOf(src, names), cwd })
        assert.equal(r.status, 0, r.stderr.toString())
        const folder = folderOf(r.stdout.toString())!
        // NFC: bsdtar on a macOS host stores the decomposed form of ü; Linux hosts keep the bytes as sent.
        assert.deepEqual(fs.readdirSync(folder).map(n => n.normalize('NFC')).sort(), [...names, MARKER].sort())
        for (const n of names) { assert.equal(fs.readFileSync(path.join(folder, n), 'utf8'), `content of ${n}`) }
        assert.deepEqual(fs.readdirSync(cwd), [], 'something ran a command from a file name')
        assert.ok(!fs.existsSync(path.join(dir, 'pwned')) && !fs.existsSync(path.join(folder, 'pwned')))
    })

    test('marks the paste folder with an empty, private marker file', () => {
        const r = runRemote(archiveOf(source({ 'm.txt': 'm' }), ['m.txt']), uploadDir())
        assert.equal(r.status, 0, r.stderr)
        const marker = fs.lstatSync(path.join(r.folder!, MARKER))
        assert.ok(marker.isFile())
        assert.equal(marker.size, 0)
        assert.equal(marker.mode & 0o077, 0)
    })

    test('keeps empty files, binary content and nested folders', () => {
        const bytes = Buffer.alloc(100 * 1024)
        for (let i = 0; i < bytes.length; i++) { bytes[i] = i % 256 }
        const src = source({ 'empty.txt': '', 'bin.dat': bytes, 'assets/a.svg': '<svg/>', 'assets/icons/b.png': 'png', 'assets/none': null })
        const r = runRemote(archiveOf(src, ['empty.txt', 'bin.dat', 'assets']), uploadDir())
        assert.equal(r.status, 0, r.stderr)
        assert.equal(fs.statSync(path.join(r.folder!, 'empty.txt')).size, 0)
        assert.deepEqual(fs.readFileSync(path.join(r.folder!, 'bin.dat')), bytes)
        assert.equal(fs.readFileSync(path.join(r.folder!, 'assets', 'icons', 'b.png'), 'utf8'), 'png')
        assert.ok(fs.statSync(path.join(r.folder!, 'assets', 'none')).isDirectory())
    })

    test('two pastes go to two different folders', () => {
        const dir = uploadDir()
        const src = source({ 'same.txt': 'x' })
        const one = runRemote(archiveOf(src, ['same.txt']), dir)
        const two = runRemote(archiveOf(src, ['same.txt']), dir)
        assert.equal(one.status, 0, one.stderr)
        assert.equal(two.status, 0, two.stderr)
        assert.notEqual(one.folder, two.folder)
        assert.equal(fs.readdirSync(dir).length, 2)
    })

    test('prints an absolute paste folder even when the upload directory is relative (to the login directory)', () => {
        const cwd = tempDir()
        const r = spawnSync('sh', argsFor('rel/uploads'), { input: archiveOf(source({ 'r.txt': 'r' }), ['r.txt']), cwd })
        assert.equal(r.status, 0, r.stderr.toString())
        const folder = folderOf(r.stdout.toString())!
        assert.ok(path.isAbsolute(folder), folder)
        assert.equal(fs.realpathSync(path.dirname(folder)), fs.realpathSync(path.join(cwd, 'rel', 'uploads')))
        assert.equal(fs.readFileSync(path.join(folder, 'r.txt'), 'utf8'), 'r')
    })

    test('waits at least 1 second after printing its reply before exiting', async () => {
        const child = spawn('sh', argsFor(uploadDir()), { env: { ...process.env, PATH: REAL_PATH }, stdio: ['pipe', 'pipe', 'pipe'] })
        let stdout = ''
        let repliedAt = 0
        child.stdout.on('data', d => { stdout += d; if (!repliedAt && folderOf(stdout)) { repliedAt = Date.now() } })
        let exitedAt = 0
        const exited = new Promise<number | null>(resolve => child.on('exit', c => { exitedAt = Date.now(); resolve(c) }))
        child.stdin.end(archiveOf(source({ 'w.txt': 'w' }), ['w.txt']))
        assert.equal(await exited, 0)
        assert.ok(repliedAt, 'the script replied')
        // 100 ms of slack: the reply is timed when this process handles it, which can be a little late.
        assert.ok(exitedAt - repliedAt >= 900, `exited ${exitedAt - repliedAt} ms after the reply`)
    })

    test('waits at least 1 second after an error before exiting', async () => {
        const child = spawn('sh', argsFor(uploadDir()), { env: { ...process.env, PATH: REAL_PATH }, stdio: ['pipe', 'pipe', 'pipe'] })
        let erroredAt = 0
        child.stderr.on('data', () => { if (!erroredAt) { erroredAt = Date.now() } })
        let exitedAt = 0
        const exited = new Promise<number | null>(resolve => child.on('exit', c => { exitedAt = Date.now(); resolve(c) }))
        child.stdin.end(Buffer.from('this is not a tar archive at all '.repeat(40)))
        assert.notEqual(await exited, 0)
        assert.ok(erroredAt, 'the script reported an error')
        // 100 ms of slack, as above.
        assert.ok(exitedAt - erroredAt >= 900, `exited ${exitedAt - erroredAt} ms after the error`)
    })

    test('prints its start line only once the paste folder exists', () => {
        const file = path.join(tempDir(), 'not-a-folder')
        fs.writeFileSync(file, '')
        const r = runRemote(archiveOf(source({ 's.txt': 's' }), ['s.txt']), path.join(file, 'uploads'))
        assert.notEqual(r.status, 0)
        assert.ok(r.stderr.trim(), 'mkdir explains the failure')
        assert.equal(r.stdout, '', 'no start line: nothing was going to be unpacked')
    })

    test('fails without "ok" when the archive is not a tar stream', () => {
        const r = runRemote(Buffer.from('this is not a tar archive at all '.repeat(40)), uploadDir())
        assert.notEqual(r.status, 0)
        assert.doesNotMatch(r.stdout, /^ok /m)
        assert.ok(r.stderr.trim(), 'tar explains the failure')
    })

    test('defaults to ~/.cache/tabby-drop-n-paste with no upload directory', () => {
        const r = spawnSync('sh', argsFor(), { input: archiveOf(source({ 'd.txt': 'x' }), ['d.txt']), env: { ...process.env, HOME: home } })
        assert.equal(r.status, 0, r.stderr.toString())
        const folder = folderOf(r.stdout.toString())!
        assert.equal(path.dirname(folder), path.join(home, '.cache', 'tabby-drop-n-paste'))
    })
})

describe('upload directory', { skip }, () => {
    const parentOf = (r: { folder?: string }) => fs.realpathSync(path.dirname(r.folder!))
    const payload = () => archiveOf(source({ 'u.txt': 'u' }), ['u.txt'])

    test('an empty upload path ($2) means ~/.cache/tabby-drop-n-paste', () => {
        const r = runRemote(payload(), '', { env: { HOME: home } })
        assert.equal(r.status, 0, r.stderr)
        assert.equal(path.dirname(r.folder!), path.join(home, '.cache', 'tabby-drop-n-paste'))
    })

    test('DROP_N_PASTE_DIR on the host is ignored', () => {
        const ignored = uploadDir()
        const none = runRemote(payload(), undefined, { env: { HOME: home, DROP_N_PASTE_DIR: ignored } })
        assert.equal(none.status, 0, none.stderr)
        assert.equal(path.dirname(none.folder!), path.join(home, '.cache', 'tabby-drop-n-paste'))
        const dir = uploadDir()
        const given = runRemote(payload(), dir, { env: { DROP_N_PASTE_DIR: ignored } })
        assert.equal(given.status, 0, given.stderr)
        assert.equal(path.dirname(given.folder!), dir)
        assert.ok(!fs.existsSync(ignored))
    })

    test('"~" and "~/…" are relative to $HOME', () => {
        const h = tempDir()
        const bare = runRemote(payload(), '~', { env: { HOME: h } })
        assert.equal(bare.status, 0, bare.stderr)
        assert.equal(parentOf(bare), fs.realpathSync(h))
        const sub = runRemote(payload(), '~/up loads', { env: { HOME: h } })
        assert.equal(sub.status, 0, sub.stderr)
        assert.equal(parentOf(sub), fs.realpathSync(path.join(h, 'up loads')))
    })

    test('a "~" that is not followed by "/" is a plain name', () => {
        const cwd = tempDir()
        const r = runRemote(payload(), '~x', { cwd })
        assert.equal(r.status, 0, r.stderr)
        assert.equal(parentOf(r), fs.realpathSync(path.join(cwd, '~x')))
    })

    test('a relative path is relative to the login directory', () => {
        const cwd = tempDir()
        const r = runRemote(payload(), 'uploads', { cwd })
        assert.equal(r.status, 0, r.stderr)
        assert.equal(parentOf(r), fs.realpathSync(path.join(cwd, 'uploads')))
    })

    test('a relative path works on a host that exports CDPATH (cd would look it up there and print it)', () => {
        const cwd = tempDir()
        const elsewhere = tempDir()
        fs.mkdirSync(path.join(elsewhere, 'uploads'))
        const r = runRemote(payload(), 'uploads', { cwd, env: { CDPATH: `${elsewhere}:.` } })
        assert.equal(r.status, 0, r.stderr)
        assert.equal(r.stdout, `start ${TOKEN}\nok ${TOKEN} ${r.folder}\n`, 'only the script\'s own lines: cd printed nothing')
        assert.equal(parentOf(r), fs.realpathSync(path.join(cwd, 'uploads')))
        assert.deepEqual(fs.readdirSync(path.join(elsewhere, 'uploads')), [])
    })

    test('a path starting with "-" is never read as an option', () => {
        const cwd = tempDir()
        const r = runRemote(payload(), '-p', { cwd })
        assert.equal(r.status, 0, r.stderr)
        assert.equal(parentOf(r), fs.realpathSync(path.join(cwd, '-p')))
    })

    test('remoteCommand() through a login shell: the path arrives exactly and runs nothing', () => {
        const cwd = tempDir()
        const dir = path.join(tempDir(), "a b;$(touch pwned) `touch pwned2` it's")
        const r = spawnSync('sh', ['-c', remoteCommand(TOKEN, dir)], { input: payload(), cwd })
        assert.equal(r.status, 0, r.stderr.toString())
        const folder = folderOf(r.stdout.toString())!
        assert.equal(path.dirname(folder), dir)
        assert.equal(fs.readFileSync(path.join(folder, 'u.txt'), 'utf8'), 'u')
        assert.deepEqual(fs.readdirSync(cwd), [], 'something ran a command from the upload path')
    })

    test('remoteCommand() through a login shell: "~/…" is expanded on the host, not by the login shell', () => {
        const h = tempDir()
        const r = spawnSync('sh', ['-c', remoteCommand(TOKEN, '~/my uploads')], { input: payload(), env: { ...process.env, HOME: h } })
        assert.equal(r.status, 0, r.stderr.toString())
        const folder = folderOf(r.stdout.toString())!
        assert.equal(fs.realpathSync(path.dirname(folder)), fs.realpathSync(path.join(h, 'my uploads')))
    })

    test('remoteCommand() with no upload path is the script with the token alone; a path follows the token, quoted when needed', () => {
        assert.equal(remoteCommand(TOKEN, ''), `sh -c '${REMOTE_SH}' sh ${TOKEN}`)
        assert.equal(remoteCommand(TOKEN), `sh -c '${REMOTE_SH}' sh ${TOKEN}`)
        assert.equal(remoteCommand(TOKEN, '/data/uploads'), `sh -c '${REMOTE_SH}' sh ${TOKEN} /data/uploads`)
        assert.equal(remoteCommand(TOKEN, '~/x'), `sh -c '${REMOTE_SH}' sh ${TOKEN} '~/x'`)
    })
})

describe('privacy', { skip }, () => {
    const modeOf = (p: string) => fs.lstatSync(p).mode & 0o777

    test('folders are 700 and no file has group or other permissions, whatever the archive says', () => {
        const src = source({ 'tool.sh': '#!/bin/sh', 'open.txt': 'o', 'dir/sub/deep.txt': 'd' })
        fs.chmodSync(path.join(src, 'tool.sh'), 0o755)
        fs.chmodSync(path.join(src, 'open.txt'), 0o666)
        fs.chmodSync(path.join(src, 'dir'), 0o777)
        fs.chmodSync(path.join(src, 'dir', 'sub'), 0o755)
        const base = tempDir()
        const dir = path.join(base, 'new', 'uploads')
        const r = runRemote(archiveOf(src, ['tool.sh', 'open.txt', 'dir']), dir)
        assert.equal(r.status, 0, r.stderr)
        for (const d of [path.join(base, 'new'), dir, r.folder!, path.join(r.folder!, 'dir'), path.join(r.folder!, 'dir', 'sub')]) {
            assert.equal(modeOf(d), 0o700, d)
        }
        for (const f of ['tool.sh', 'open.txt', 'dir/sub/deep.txt']) {
            assert.equal(modeOf(path.join(r.folder!, f)) & 0o077, 0, f)
        }
        assert.equal(modeOf(path.join(r.folder!, 'tool.sh')), 0o700, 'the owner keeps the execute bit')
    })

    test('a file is not readable by others while it is still being written', async () => {
        const big = Buffer.alloc(256 * 1024, 1)
        const src = source({ 'slow.bin': big })
        fs.chmodSync(path.join(src, 'slow.bin'), 0o644)
        const archive = archiveOf(src, ['slow.bin'])
        const dir = uploadDir()
        const child = spawn('sh', argsFor(dir), { stdio: ['pipe', 'pipe', 'pipe'] })
        const exited = new Promise(resolve => child.on('close', resolve))
        let modeWhileWriting: number | undefined
        try {
            child.stdin.write(archive.subarray(0, 512 + 64 * 1024)) // header and the first 64 KB
            let file = ''
            await waitFor(() => {
                const folder = fs.existsSync(dir) && fs.readdirSync(dir)[0]
                file = folder ? path.join(dir, folder, 'slow.bin') : ''
                return !!file && fs.existsSync(file) && fs.statSync(file).size > 0
            })
            modeWhileWriting = modeOf(file)
        } finally {
            child.stdin.end(archive.subarray(512 + 64 * 1024)) // always let the script finish, or the run hangs
        }
        assert.equal(await exited, 0)
        assert.equal(modeWhileWriting! & 0o077, 0, `mode ${modeWhileWriting!.toString(8)} while writing`)
    })
})

describe('cleanup', { skip }, () => {
    const age = (p: string, days: number) => { const t = Date.now() / 1000 - days * DAY; fs.utimesSync(p, t, t) }

    test('removes paste folders older than 2 days and keeps recent ones and anything else', () => {
        const dir = uploadDir()
        fs.mkdirSync(dir, { recursive: true })
        const make = (name: string, days: number, kind: 'dir' | 'file' | 'unmarked' = 'dir') => {
            const p = path.join(dir, name)
            if (kind === 'file') { fs.writeFileSync(p, 'x') } else {
                fs.mkdirSync(p)
                fs.writeFileSync(path.join(p, 'f.txt'), 'x')
                if (kind === 'dir') { fs.writeFileSync(path.join(p, MARKER), '') }
            }
            age(p, days)
        }
        make('20200101-000000-11', 4)
        make('20200102-000000-14', 2.5)
        make('20200103-000000-12', 1)
        make('keep-me', 4)
        make('2023-05-01', 4)
        make('2024-q1-report', 4)
        make('20200101-000000-13', 4, 'file')
        make('20200104-000000-15', 4, 'unmarked') // shaped like a paste folder, but not made by the plugin
        const r = runRemote(archiveOf(source({ 'new.txt': 'n' }), ['new.txt']), dir)
        assert.equal(r.status, 0, r.stderr)
        const left = fs.readdirSync(dir).sort()
        assert.ok(!left.includes('20200101-000000-11'), 'old paste folder removed')
        assert.ok(!left.includes('20200102-000000-14'), 'a paste folder 2.5 days old is older than 2 days')
        assert.ok(left.includes('2023-05-01') && left.includes('2024-q1-report'), 'user folders with digits and dashes kept')
        assert.ok(left.includes('20200103-000000-12'), 'recent paste folder kept')
        assert.ok(left.includes('keep-me'), 'other folders kept')
        assert.ok(left.includes('20200101-000000-13'), 'files kept')
        assert.ok(left.includes('20200104-000000-15'), 'an old date-named folder without the marker is kept')
        assert.ok(fs.existsSync(path.join(dir, '20200104-000000-15', 'f.txt')))
        assert.ok(left.includes(path.basename(r.folder!)))
    })

    test('removes an old paste folder holding read-only folders (as tar restores them from a read-only source)', { skip: process.getuid?.() === 0 && 'root removes read-only folders anyway' }, () => {
        const dir = uploadDir()
        const old = path.join(dir, '20200101-000000-11')
        const readOnly = path.join(old, 'pkg', 'lib') // 0500: listable, not writable
        const noExec = path.join(old, 'docs') // 0400: not even traversable
        fs.mkdirSync(readOnly, { recursive: true })
        fs.mkdirSync(noExec)
        fs.writeFileSync(path.join(old, MARKER), '')
        fs.writeFileSync(path.join(readOnly, 'a.go'), 'a', { mode: 0o400 })
        fs.writeFileSync(path.join(noExec, 'b.md'), 'b', { mode: 0o400 })
        fs.chmodSync(readOnly, 0o500)
        fs.chmodSync(path.join(old, 'pkg'), 0o500)
        fs.chmodSync(noExec, 0o400)
        age(old, 4)
        try {
            const r = runRemote(archiveOf(source({ 'new.txt': 'n' }), ['new.txt']), dir)
            assert.equal(r.status, 0, r.stderr)
            assert.ok(!fs.existsSync(old), 'old paste folder with read-only folders removed')
            assert.deepEqual(fs.readdirSync(dir), [path.basename(r.folder!)])
        } finally {
            // Leaves the temp folder removable if the cleanup did not run.
            for (const p of [old, path.join(old, 'pkg'), readOnly, noExec]) { try { fs.chmodSync(p, 0o700) } catch { /* removed */ } }
        }
    })

    test('judges a paste by its folder, not by the dates of the pasted files', () => {
        const src = source({ 'ancient.txt': 'old', 'olddir/inner.txt': 'old' })
        for (const p of ['ancient.txt', 'olddir/inner.txt', 'olddir']) { age(path.join(src, p), 365) }
        const dir = uploadDir()
        const first = runRemote(archiveOf(src, ['ancient.txt', 'olddir']), dir)
        assert.equal(first.status, 0, first.stderr)
        assert.ok(fs.statSync(path.join(first.folder!, 'ancient.txt')).mtimeMs < Date.now() - 300 * DAY * 1000, 'tar restores file dates')
        const second = runRemote(archiveOf(source({ 'next.txt': 'n' }), ['next.txt']), dir)
        assert.equal(second.status, 0, second.stderr)
        assert.ok(fs.existsSync(path.join(first.folder!, 'ancient.txt')))
        assert.ok(fs.existsSync(path.join(first.folder!, 'olddir', 'inner.txt')))
    })
})

describe('missing tar', { skip }, () => {
    test('exits with "tar not found on host" before reading stdin, and creates nothing', async () => {
        const bin = addNoOpSleep(tempDir()) // a PATH with sleep but no tar (sh is started by absolute path)
        const dir = uploadDir()
        const child = spawn('/bin/sh', argsFor(dir), { env: { PATH: bin, HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', d => { stdout += d })
        child.stderr.on('data', d => { stderr += d })
        child.stdin.on('error', () => {})
        // stdin stays open: a script that tried to read it would never exit.
        const code = await new Promise<number | null>((resolve, reject) => {
            const t = setTimeout(() => { child.kill(); reject(new Error('the script waited for stdin')) }, 5000)
            child.on('close', c => { clearTimeout(t); resolve(c) })
        })
        child.stdin.destroy()
        assert.equal(code, 127)
        assert.equal(stderr.trim(), 'tar not found on host')
        assert.equal(stdout, '')
        assert.ok(!fs.existsSync(dir))
        assert.ok(!fs.existsSync(path.dirname(dir)) || fs.readdirSync(path.dirname(dir)).length === 0)
    })
})
