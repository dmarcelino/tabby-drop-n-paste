// The terminal's current folder: what the shell on the server reports in the terminal output
// (OSC 1337 CurrentDir, OSC 7), tracked per tab by the plugin's session middleware.
import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, type RecordingSubject } from './helpers/load-plugin.mts'
import { FakeSshConnection, FakeTab } from './helpers/fakes.mts'
import type { ChildProcessInfo, Transport } from '../src/types.ts'

const { DropNPasteMiddleware, folderFor, useConfig } = loadPlugin().plugin
const useTerminalFolder = (pasteTarget = 'terminal-folder') => useConfig({ store: { dropNPaste: { pasteTarget } } })

const BUILTIN: Transport = { kind: 'tabby-ssh', upload: async () => { throw new Error('unused') } }
const overSsh = (dest: string): Transport => ({ kind: 'system-ssh', target: { prefix: [], dest }, upload: async () => { throw new Error('unused') } })

const currentDir = (folder: string, end = '\x07') => `\x1b]1337;CurrentDir=${folder}${end}`
const sshProcess = (dest: string): ChildProcessInfo => ({ command: '/usr/bin/ssh', pid: 4242, arguments: [dest] })

/** A session middleware for `tab` (a built-in SSH tab by default), as Tabby would put on a new session. */
function session (tab = new FakeTab({ ssh: new FakeSshConnection() })) {
    const mw = new DropNPasteMiddleware(tab)
    const terminal = (mw as unknown as { outputToTerminal: RecordingSubject }).outputToTerminal
    const feed = (...chunks: (string | Buffer)[]) => { for (const c of chunks) { mw.feedFromSession(Buffer.isBuffer(c) ? c : Buffer.from(c)) } }
    return { tab, mw, feed, terminal }
}

/** A local tab whose shell runs the given child processes (changeable later, as the user runs and leaves ssh). */
function localTab (children: ChildProcessInfo[] = []) {
    const tab = new FakeTab()
    const procs = { now: children }
    tab.session!.getChildProcesses = async () => procs.now
    return { tab, procs }
}

describe('The folder reported by the shell is tracked per tab', () => {
    test('a prompt hook reports the folder', async () => {
        const { tab, feed } = session()
        feed(`user@host:~/proj$ ${currentDir('/home/u/proj')}`)
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/proj')
    })

    test('OSC 7 with %-escapes, ended by ESC \\', async () => {
        const { tab, feed } = session()
        feed('\x1b]7;file://myhost/home/u/my%20proj\x1b\\')
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/my proj')
    })

    test('OSC 7 decodes %-escaped UTF-8 and ignores the hostname', async () => {
        const { tab, feed } = session()
        feed('\x1b]7;file://other.example/srv/caf%C3%A9\x07')
        assert.equal(await folderFor(tab, BUILTIN), '/srv/café')
    })

    test('a later report replaces an earlier one (the user changes folder)', async () => {
        const { tab, feed } = session()
        feed(currentDir('/home/u/proj'), '$ cd src\r\n', currentDir('/home/u/proj/src'))
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/proj/src')
    })

    test('a report split across output chunks is recognised', async () => {
        const { tab, feed } = session()
        feed('\x1b]1337;Curr', 'entDir=/srv/app\x07')
        assert.equal(await folderFor(tab, BUILTIN), '/srv/app')
    })

    test('a report split anywhere, even byte by byte, is recognised', async () => {
        const bytes = Buffer.from(`x${currentDir('/srv/app', '\x1b\\')}y`)
        for (let cut = 1; cut < bytes.length; cut++) {
            const { tab, feed } = session()
            feed(bytes.subarray(0, cut), bytes.subarray(cut))
            assert.equal(await folderFor(tab, BUILTIN), '/srv/app', `cut at ${cut}`)
        }
        const { tab, feed } = session()
        feed(...Array.from(bytes, b => Buffer.from([b])))
        assert.equal(await folderFor(tab, BUILTIN), '/srv/app')
    })

    test('each tab has its own folder', async () => {
        const one = session()
        const two = session()
        one.feed(currentDir('/a'))
        two.feed(currentDir('/b'))
        assert.equal(await folderFor(one.tab, BUILTIN), '/a')
        assert.equal(await folderFor(two.tab, BUILTIN), '/b')
    })

    test('other OSC sequences (window title, hyperlinks) are not folder reports', async () => {
        const { tab, feed } = session()
        feed('\x1b]0;/not/a/folder\x07', '\x1b]8;;file:///x\x1b\\link\x1b]8;;\x1b\\', '\x1b]1337;SetMark\x07')
        assert.equal(await folderFor(tab, BUILTIN), null)
    })
})

describe('A folder under the home directory is resolved on the server', () => {
    test('"~/proj" and "~" are kept as reported, for the host to resolve', async () => {
        const { tab, feed } = session()
        feed(currentDir('~/proj'))
        assert.equal(await folderFor(tab, BUILTIN), '~/proj')
        feed(currentDir('~'))
        assert.equal(await folderFor(tab, BUILTIN), '~')
    })
})

describe('Unusable reports are ignored', () => {
    const unusable: [string, string][] = [
        ['a relative folder', 'proj'],
        ['"~user" (another user\'s home)', '~root/x'],
        ['an empty folder', ''],
        ['a carriage return', '/home/u/a\rb'],
        ['another control character', '/home/u/a\x01b'],
        ['a C1 control character', '/home/u/a\u0085b'],
        ['a backslash', '/home/u/a\\b'],
        ['more than 4,096 characters', '/' + 'x'.repeat(4096)],
    ]
    for (const [what, folder] of unusable) {
        test(`${what}: the known folder stays`, async () => {
            const { tab, feed } = session()
            feed(currentDir('/home/u'), currentDir(folder))
            assert.equal(await folderFor(tab, BUILTIN), '/home/u')
        })
    }

    test('a folder of exactly 4,096 characters is accepted', async () => {
        const { tab, feed } = session()
        const folder = '/' + 'é'.repeat(4095)
        feed(currentDir(folder))
        assert.equal(await folderFor(tab, BUILTIN), folder)
    })

    test('OSC 7 with a bad %-escape, invalid UTF-8 or no path is ignored', async () => {
        const { tab, feed } = session()
        feed(currentDir('/home/u'), '\x1b]7;file://h/a%2xb\x07', '\x1b]7;file://h/a%FFb\x07', '\x1b]7;file://h\x07', '\x1b]7;file://h/a%0Db\x07')
        assert.equal(await folderFor(tab, BUILTIN), '/home/u')
    })

    test('a sequence cancelled by another escape is not a report', async () => {
        const { tab, feed } = session()
        feed('\x1b]1337;CurrentDir=/wrong\x1b[0m', currentDir('/right'))
        assert.equal(await folderFor(tab, BUILTIN), '/right')
    })

    test('an endless sequence is dropped without losing later reports', async () => {
        const { tab, feed } = session()
        feed('\x1b]1337;CurrentDir=/' + 'x'.repeat(200_000), '\x07', currentDir('/after'))
        assert.equal(await folderFor(tab, BUILTIN), '/after')
    })
})

describe('Reports are passed on unchanged', () => {
    test('Tabby receives exactly the bytes the session sent, report included', () => {
        const { feed, terminal } = session()
        const chunks = [Buffer.from('prompt '), Buffer.from(currentDir('/home/u/proj')), Buffer.from('\x1b]1337;Curr'), Buffer.from('entDir=/x\x07$ '), Buffer.from([0xff, 0x00, 0x1b])]
        feed(...chunks)
        assert.deepEqual(terminal.values.map(v => Buffer.from(v as Buffer)), chunks)
    })
})

describe('The folder is unknown until the server reports it', () => {
    beforeEach(() => useTerminalFolder())
    afterEach(() => useConfig(null))

    test('a shell that never reports: unknown', async () => {
        const { tab, feed } = session()
        feed('user@host:~$ ls\r\n')
        assert.equal(await folderFor(tab, BUILTIN), null)
    })

    test('a tab without any session middleware yet: unknown', async () => {
        assert.equal(await folderFor(new FakeTab({ ssh: new FakeSshConnection() }), BUILTIN), null)
    })

    test('local tab: a report from the local shell, then ssh to a host that does not report: unknown for that host', async () => {
        const { tab, procs } = localTab([])
        const { feed } = session(tab)
        feed(currentDir('/home/me/work')) // the local shell, before ssh
        await folderFor(tab, overSsh('myhost')) // let its lookup finish while no ssh runs
        procs.now = [sshProcess('myhost')]
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
    })

    test('local tab running ssh to a host that reports: known for uploads to that host', async () => {
        const { tab } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(currentDir('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        assert.equal(await folderFor(tab, overSsh('otherhost')), null)
    })

    test('local tab: after leaving ssh, the local shell\'s report is not used for a new ssh', async () => {
        const { tab, procs } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(currentDir('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        procs.now = []
        feed(currentDir('/home/me/work')) // the local prompt after exit
        await folderFor(tab, overSsh('myhost')) // its lookup finishes while no ssh runs
        procs.now = [sshProcess('myhost')]
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
    })

    test('local tab: the latest report wins, one ssh lookup at a time', async () => {
        const { tab } = localTab()
        let running = 0
        let most = 0
        let calls = 0
        tab.session!.getChildProcesses = async () => {
            calls++
            most = Math.max(most, ++running)
            await new Promise(resolve => setTimeout(resolve, 5))
            running--
            return [sshProcess('myhost')]
        }
        const { feed } = session(tab)
        feed(currentDir('/a'), currentDir('/b'), currentDir('/c'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/c')
        assert.equal(most, 1)
        assert.ok(calls <= 2, `${calls} lookups`)
    })

    test('a new session (reconnect) forgets the folder until its shell reports one', async () => {
        const tab = new FakeTab({ ssh: new FakeSshConnection() })
        const first = session(tab)
        first.feed(currentDir('/srv/app'))
        assert.equal(await folderFor(tab, BUILTIN), '/srv/app')
        const second = session(tab) // Tabby reconnected: a new session, a new middleware
        assert.equal(await folderFor(tab, BUILTIN), null)
        first.feed(currentDir('/stale')) // the old session's output no longer counts
        assert.equal(await folderFor(tab, BUILTIN), null)
        second.feed(currentDir('/srv/new'))
        assert.equal(await folderFor(tab, BUILTIN), '/srv/new')
    })
})

describe('local tabs while the terminal\'s current folder is not used', () => {
    afterEach(() => useConfig(null))

    test('no process lookup on each prompt; after turning it on, the folder is known from the next prompt', async () => {
        useConfig(null) // both settings: the upload folder
        const { tab } = localTab([sshProcess('myhost')])
        let lookups = 0
        const original = tab.session!.getChildProcesses!
        tab.session!.getChildProcesses = async () => { lookups++; return original() }
        const { feed } = session(tab)
        feed(currentDir('/srv/app'), currentDir('/srv/app/src'))
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
        assert.equal(lookups, 0)
        useTerminalFolder()
        assert.equal(await folderFor(tab, overSsh('myhost')), null, 'the earlier reports were never tagged')
        feed(currentDir('/srv/app/src'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app/src')
        assert.equal(lookups, 1)
    })

    test('a report while it is off forgets an earlier tagged folder', async () => {
        useTerminalFolder()
        const { tab } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(currentDir('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        useConfig(null)
        feed(currentDir('/srv/other'))
        useTerminalFolder()
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
    })

    test('a report while it is off discards a lookup still running for an earlier report', async () => {
        useTerminalFolder()
        const { tab } = localTab()
        let release!: () => void
        tab.session!.getChildProcesses = () => new Promise(resolve => { release = () => resolve([sshProcess('myhost')]) })
        const { feed } = session(tab)
        feed(currentDir('/srv/app'))
        useConfig(null)
        feed(currentDir('/srv/other'))
        useTerminalFolder()
        const pending = folderFor(tab, overSsh('myhost'))
        release()
        assert.equal(await pending, null)
    })

    test('built-in SSH tabs keep tracking (no lookup needed), so turning it on uses the folder at once', async () => {
        useConfig(null)
        const { tab, feed } = session()
        feed(currentDir('/srv/app'))
        useTerminalFolder()
        assert.equal(await folderFor(tab, BUILTIN), '/srv/app')
    })
})

test('a large chunk of plain output with a report at its end is still recognised', async () => {
    const { tab, feed } = session()
    feed(Buffer.concat([Buffer.alloc(1024 * 1024, 'x'), Buffer.from(currentDir('/srv/app'))]))
    assert.equal(await folderFor(tab, BUILTIN), '/srv/app')
})
