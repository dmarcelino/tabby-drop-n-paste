// The terminal's current folder: what the shell on the server reports in the terminal output
// (OSC 1337 RemoteHost and CurrentDir, OSC 7), tracked per tab by the plugin's session middleware,
// or (tomux tabs) what the tab's own session answers.
import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import { loadPlugin, type RecordingSubject } from './helpers/load-plugin.mts'
import { FakeSshConnection, FakeTab } from './helpers/fakes.mts'
import type { ChildProcessInfo, Transport } from '../src/types.ts'

const { DropNPasteMiddleware, folderFor, useConfig } = loadPlugin().plugin
const useTerminalFolder = (pasteTarget = 'terminal-folder') => useConfig({ store: { dropNPaste: { pasteTarget } } })

const BUILTIN: Transport = { kind: 'tabby-ssh', upload: async () => { throw new Error('unused') } }
const overSsh = (dest: string): Transport => ({ kind: 'system-ssh', target: { prefix: [], dest }, upload: async () => { throw new Error('unused') } })

const currentDir = (folder: string, end = '\x07') => `\x1b]1337;CurrentDir=${folder}${end}`
const remoteHost = (host: string, end = '\x07') => `\x1b]1337;RemoteHost=${host}${end}`
/** What the settings page's line prints on a server: its name, then the folder. */
const fromServer = (folder: string, host = 'u@myserver') => remoteHost(host) + currentDir(folder)
/** The same line run by the local shell, on this computer. */
const fromHere = (folder: string) => remoteHost(`me@${os.hostname()}`) + currentDir(folder)
const sshProcess = (dest: string): ChildProcessInfo => ({ command: '/usr/bin/ssh', pid: 4242, arguments: [dest] })
/** A built-in SSH tab's connection whose server runs no tmux of the tab's: the tmux query gets only its end line. */
const noTmux = () => new FakeSshConnection({ stdout: 'end {TOKEN}\n' })
/** A connection whose server answers the tmux query with `folder` as the pane's folder. */
const tmuxIn = (folder: string, command = 'bash') => new FakeSshConnection({ stdout: `pane {TOKEN} ${command} {TOKEN} ${folder}\nend {TOKEN}\n`, close: false })

/** A session middleware for `tab` (a built-in SSH tab by default), as Tabby would put on a new session. */
function session (tab = new FakeTab({ ssh: noTmux() })) {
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
        assert.equal(await folderFor(new FakeTab({ ssh: noTmux() }), BUILTIN), null)
    })

    test('local tab: a report from the local shell, then ssh to a host that does not report: unknown for that host', async () => {
        const { tab, procs } = localTab([])
        const { feed } = session(tab)
        feed(fromHere('/home/me/work')) // the local shell, before ssh
        await folderFor(tab, overSsh('myhost'))
        procs.now = [sshProcess('myhost')]
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
    })

    test('local tab running ssh to a host that reports: known for uploads to that host', async () => {
        const { tab } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(fromServer('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        assert.equal(await folderFor(tab, overSsh('otherhost')), null)
    })

    test('local tab: after leaving ssh, the local shell\'s report is not used for a new ssh', async () => {
        const { tab, procs } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(fromServer('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        procs.now = []
        feed(fromHere('/home/me/work')) // the local prompt after exit
        await folderFor(tab, overSsh('myhost'))
        procs.now = [sshProcess('myhost')]
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
    })

    test('local tab: the local prompt after exit is not used even while the exiting ssh still shows', async () => {
        const { tab } = localTab([sshProcess('myhost')]) // the process lookup sees ssh throughout
        const { feed } = session(tab)
        feed(fromServer('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        feed(fromHere('/Users/me/work'))
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
    })

    test('local tab: a report naming this computer in another case, or with its domain, is the local shell\'s', async () => {
        const short = os.hostname().split('.')[0]
        for (const host of [os.hostname().toUpperCase(), `${short}.example.lan`, 'localhost', 'me@localhost.localdomain']) {
            const { tab } = localTab([sshProcess('myhost')])
            const { feed } = session(tab)
            feed(remoteHost(host), currentDir('/home/me'))
            assert.equal(await folderFor(tab, overSsh('myhost')), null, host)
        }
    })

    test('local tab: a report naming no machine (Tabby\'s wiki line) is tagged with the running ssh', async () => {
        const { tab } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(currentDir('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        assert.equal(await folderFor(tab, overSsh('otherhost')), null)
    })

    test('local tab: a RemoteHost naming this computer does not carry over to a later report naming no machine', async () => {
        const { tab } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(fromHere('/Users/me'), currentDir('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
    })

    test('local tab: the local shell\'s own report naming no machine (Tabby\'s wiki line), then ssh to a host that does not report: unknown', async () => {
        const { tab, procs } = localTab([])
        const { feed } = session(tab)
        feed(currentDir('/Users/me/work')) // the local shell, running no ssh
        await folderFor(tab, overSsh('myhost'))
        procs.now = [sshProcess('myhost')]
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
    })

    test('local tab: after leaving ssh, the local prompt naming no machine is not used for a new ssh', async () => {
        const { tab, procs } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(currentDir('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        procs.now = [] // the local shell has reaped ssh before drawing its prompt
        feed(currentDir('/Users/me/work'))
        await folderFor(tab, overSsh('myhost'))
        procs.now = [sshProcess('myhost')]
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
    })

    test('local tab: OSC 7 names its machine in the URL', async () => {
        const { tab } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed('\x1b]7;file://myserver/srv/app\x07')
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        feed(`\x1b]7;file://${os.hostname()}/Users/me\x07`)
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
        feed('\x1b]7;file:///srv/x\x07')
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/x', 'an empty host names no machine')
    })

    test('local tab: the server\'s name split across chunks, or followed by another OSC, still counts', async () => {
        const { tab } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed('\x1b]1337;Remote', 'Host=u@my', 'server\x07\x1b]0;title\x07', currentDir('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
    })

    test('local tab: an unusable server name names no machine, so the report is tagged with the running ssh', async () => {
        for (const host of ['', 'u@', 'my host', 'a/b', 'x'.repeat(256), 'my\x01host']) {
            const { tab } = localTab([sshProcess('myhost')])
            const { feed } = session(tab)
            feed(remoteHost(host), currentDir('/srv/app'))
            assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app', JSON.stringify(host))
        }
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
        feed(fromServer('/a'), fromServer('/b'), fromServer('/c'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/c')
        assert.equal(most, 1)
        assert.ok(calls <= 2, `${calls} lookups`)
    })

    test('a new session (reconnect) forgets the folder until its shell reports one', async () => {
        const tab = new FakeTab({ ssh: noTmux() })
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
        feed(fromServer('/srv/app'), fromServer('/srv/app/src'))
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
        assert.equal(lookups, 0)
        useTerminalFolder()
        assert.equal(await folderFor(tab, overSsh('myhost')), null, 'the earlier reports were never tagged')
        feed(fromServer('/srv/app/src'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app/src')
        assert.equal(lookups, 1)
    })

    test('a report while it is off forgets an earlier tagged folder', async () => {
        useTerminalFolder()
        const { tab } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(fromServer('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        useConfig(null)
        feed(fromServer('/srv/other'))
        useTerminalFolder()
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
    })

    test('a report while it is off discards a lookup still running for an earlier report', async () => {
        useTerminalFolder()
        const { tab } = localTab()
        let release!: () => void
        tab.session!.getChildProcesses = () => new Promise(resolve => { release = () => resolve([sshProcess('myhost')]) })
        const { feed } = session(tab)
        feed(fromServer('/srv/app'))
        useConfig(null)
        feed(fromServer('/srv/other'))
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

describe('With no report, a tab with its own SSH connection asks its session (tomux)', () => {
    /** A tomux-like tab: its own SSH connection, and a session that answers with the pane's folder. */
    function tomuxTab (answer: () => Promise<string | null>, live = true, ssh = noTmux()) {
        const tab = new FakeTab({ ssh })
        let asked = 0
        tab.session!.supportsWorkingDirectory = () => live
        tab.session!.getWorkingDirectory = () => { asked++; return answer() }
        return { tab, ssh, asked: () => asked }
    }

    test('the session\'s answer is used, and tmux is not asked (tomux\'s own client is in control mode)', async () => {
        const { tab, ssh } = tomuxTab(async () => '/home/u/pane', true, tmuxIn('/home/u/other'))
        session(tab)
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/pane')
        assert.equal(ssh.channels.length, 0)
    })

    test('it is asked even before any session middleware', async () => {
        const { tab } = tomuxTab(async () => '/home/u/pane')
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/pane')
    })

    test('a report from the shell wins, and neither the session nor tmux is asked', async () => {
        const { tab, ssh, asked } = tomuxTab(async () => '/home/u/pane', true, tmuxIn('/home/u/other'))
        const { feed } = session(tab)
        feed(currentDir('/srv/app'))
        assert.equal(await folderFor(tab, BUILTIN), '/srv/app')
        assert.equal(asked(), 0)
        assert.equal(ssh.channels.length, 0)
    })

    test('Tabby\'s own SSH session is not asked: its folder is the report Tabby read, with "~" made local', async () => {
        const tab = new FakeTab({ ssh: noTmux() })
        const s = tab.session! as typeof tab.session & { reportedCWD?: string }
        s.reportedCWD = '/Users/me/proj' // Tabby expanded "~/proj" with this computer's home folder
        s.supportsWorkingDirectory = () => !!s.reportedCWD
        s.getWorkingDirectory = async () => s.reportedCWD ?? null
        session(tab)
        assert.equal(await folderFor(tab, BUILTIN), null)
    })

    test('a session that cannot answer now (tomux disconnected) is not asked', async () => {
        const { tab, asked } = tomuxTab(async () => '/home/u/pane', false)
        assert.equal(await folderFor(tab, BUILTIN), null)
        assert.equal(asked(), 0)
    })

    test('an unusable answer, a failure or no answer within 2 seconds, and no tmux client of the tab\'s: unknown', async () => {
        for (const answer of [async () => 'relative', async () => null, async () => { throw new Error('tmux gone') }, () => new Promise<string>(() => {})]) {
            const { tab } = tomuxTab(answer)
            assert.equal(await folderFor(tab, BUILTIN), null)
        }
    })

    test('never asked for an upload over the user\'s ssh in a local tab', async () => {
        const { tab } = localTab([sshProcess('myhost')])
        let asked = 0
        tab.session!.supportsWorkingDirectory = () => true
        tab.session!.getWorkingDirectory = async () => { asked++; return '/Users/me' }
        session(tab)
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
        assert.equal(asked, 0)
    })
})

describe('With no report, a built-in SSH tab asks its own tmux client', () => {
    test('plain tmux, no setup: the folder of the pane on screen', async () => {
        const { tab } = session(new FakeTab({ ssh: tmuxIn('/home/u/proj') }))
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/proj')
    })

    test('tmux started after a report: tmux\'s folder, not the one from before', async () => {
        const ssh = tmuxIn('/var/log')
        const { tab, feed } = session(new FakeTab({ ssh }))
        feed(currentDir('/home/u/proj'))
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/proj')
        assert.equal(ssh.channels.length, 0, 'no query while a report is known')
        feed('tmux\r\n\x1b[?1049h')
        assert.equal(await folderFor(tab, BUILTIN), '/var/log')
        assert.equal(ssh.channels.length, 1)
        assert.ok(ssh.channels[0].closed)
    })

    test('switching panes: each paste or drag asks again', async () => {
        const ssh = tmuxIn('/a')
        const { tab } = session(new FakeTab({ ssh }))
        assert.equal(await folderFor(tab, BUILTIN), '/a')
        ssh.behaviour = { stdout: 'pane {TOKEN} bash {TOKEN} /b\nend {TOKEN}\n', close: false }
        assert.equal(await folderFor(tab, BUILTIN), '/b')
    })

    test('a pane running ssh: unknown', async () => {
        const { tab } = session(new FakeTab({ ssh: tmuxIn('/home/u', 'ssh') }))
        assert.equal(await folderFor(tab, BUILTIN), null)
    })

    test('no tmux client of the tab\'s (none, several, or no tmux): unknown', async () => {
        const { tab } = session()
        assert.equal(await folderFor(tab, BUILTIN), null)
    })

    test('an error on the server: unknown, and nothing is shown', async () => {
        const tab = new FakeTab({ ssh: new FakeSshConnection({ stderr: 'sh: tmux: not found\n' }) })
        session(tab)
        assert.equal(await folderFor(tab, BUILTIN), null)
        assert.deepEqual(tab.notes, [])
    })

    test('tmux that does not answer within 2 seconds: unknown, and the channel is closed', async () => {
        const ssh = new FakeSshConnection({ close: false })
        const tab = new FakeTab({ ssh })
        const start = Date.now()
        assert.equal(await folderFor(tab, BUILTIN), null)
        assert.ok(Date.now() - start >= 1900, `${Date.now() - start} ms`)
        assert.ok(ssh.channels[0].closed)
        assert.deepEqual(tab.notes, [])
    })

    test('a built-in SSH tab whose connection is not ready: unknown, nothing asked', async () => {
        const tab = new FakeTab({ sshSession: { ssh: null } })
        assert.equal(await folderFor(tab, BUILTIN), null)
    })

    test('never asked in a local tab', async () => {
        const { tab } = localTab([sshProcess('myhost')])
        session(tab)
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
        assert.equal(tab.sshSession, undefined)
    })
})

describe('The alternate screen makes the folder unknown', () => {
    beforeEach(() => useTerminalFolder())
    afterEach(() => useConfig(null))

    for (const mode of ['1049', '1047', '47']) {
        test(`CSI ? ${mode} h after a report: unknown`, async () => {
            const { tab, feed } = session()
            feed(currentDir('/home/u/proj'), `\x1b[?${mode}h`)
            assert.equal(await folderFor(tab, BUILTIN), null)
        })
    }

    test('the mode among other parameters (ESC[?1;1049h): unknown', async () => {
        const { tab, feed } = session()
        feed(currentDir('/home/u/proj'), '\x1b[?1;1049h')
        assert.equal(await folderFor(tab, BUILTIN), null)
    })

    test('a sequence split across output chunks (ESC[?10 then 49h): unknown', async () => {
        const { tab, feed } = session()
        feed(currentDir('/home/u/proj'), '\x1b[?10', '49h')
        assert.equal(await folderFor(tab, BUILTIN), null)
    })

    test('a sequence split anywhere, even byte by byte: unknown', async () => {
        const bytes = Buffer.from('x\x1b[?1049hy')
        for (let cut = 1; cut < bytes.length; cut++) {
            const { tab, feed } = session()
            feed(currentDir('/home/u/proj'), bytes.subarray(0, cut), bytes.subarray(cut))
            assert.equal(await folderFor(tab, BUILTIN), null, `cut at ${cut}`)
        }
    })

    test('leaving the alternate screen, other modes and other sequences keep the folder', async () => {
        const { tab, feed } = session()
        feed(currentDir('/home/u/proj'), '\x1b[?1049l', '\x1b[?25h', '\x1b[1049h', '\x1b[?1048h', '\x1b[?10490h', '\x1b[?1049$p', '\x1b[1;31mred\x1b[0m', '\x1b[2J\x1b[H')
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/proj')
    })

    test('a sequence cancelled by ESC, CAN or SUB does not count, and the escape after ESC still does', async () => {
        const { tab, feed } = session()
        feed(currentDir('/home/u/proj'), '\x1b[?10\x18' + '49h', '\x1b[?10\x1a' + '49h')
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/proj')
        feed('\x1b[?10\x1b[?1049h')
        assert.equal(await folderFor(tab, BUILTIN), null)
    })

    test('an endless CSI sequence is dropped without losing later switches', async () => {
        const { tab, feed } = session()
        feed(currentDir('/home/u/proj'), '\x1b[?' + '1;'.repeat(100) + '1049h')
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/proj', 'beyond the cap, the sequence is ignored')
        feed('\x1b[?1049h')
        assert.equal(await folderFor(tab, BUILTIN), null)
    })

    test('the switch is passed on unchanged', () => {
        const { feed, terminal } = session()
        const chunks = [Buffer.from(currentDir('/a')), Buffer.from('\x1b[?10'), Buffer.from('49h\x1b[H'), Buffer.from('\x1b[?1049l')]
        feed(...chunks)
        assert.deepEqual(terminal.values.map(v => Buffer.from(v as Buffer)), chunks)
    })

    test('tmux started after a report: the folder from before tmux is not kept', async () => {
        const { tab, feed } = session()
        feed(`u@host:~/proj$ ${currentDir('/home/u/proj')}`, 'tmux\r\n', '\x1b[?1049h\x1b[H\x1b[2J', 'u@host:~/proj$ cd /var/log\r\nu@host:/var/log$ ')
        assert.notEqual(await folderFor(tab, BUILTIN), '/home/u/proj')
    })

    test('full-screen program: unknown until the next report, such as the prompt after it exits', async () => {
        const { tab, feed } = session()
        feed(currentDir('/home/u/proj'), 'vim notes.txt\r\n\x1b[?1049h')
        assert.equal(await folderFor(tab, BUILTIN), null)
        feed('\x1b[?1049l', currentDir('/home/u/proj'))
        assert.equal(await folderFor(tab, BUILTIN), '/home/u/proj')
    })

    test('a report while the alternate screen is on is used', async () => {
        const { tab, feed } = session()
        feed(currentDir('/home/u/proj'), '\x1b[?1049h', currentDir('/srv/app'))
        assert.equal(await folderFor(tab, BUILTIN), '/srv/app')
    })

    test('a report and a switch in the same chunk are applied in order', async () => {
        const { tab, feed } = session()
        feed(currentDir('/a') + '\x1b[?1049h')
        assert.equal(await folderFor(tab, BUILTIN), null)
        feed('\x1b[?1049h' + currentDir('/b'))
        assert.equal(await folderFor(tab, BUILTIN), '/b')
    })

    test('local tab: the switch makes the folder unknown for uploads over the running ssh', async () => {
        const { tab } = localTab([sshProcess('myhost')])
        const { feed } = session(tab)
        feed(currentDir('/srv/app'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app')
        feed('\x1b[?1049h')
        assert.equal(await folderFor(tab, overSsh('myhost')), null)
        feed(currentDir('/srv/app/src'))
        assert.equal(await folderFor(tab, overSsh('myhost')), '/srv/app/src')
    })

    test('local tab: an ssh lookup still running when the switch arrives does not bring the folder back', async () => {
        const { tab } = localTab()
        let release!: () => void
        tab.session!.getChildProcesses = () => new Promise(resolve => { release = () => resolve([sshProcess('myhost')]) })
        const { feed } = session(tab)
        feed(currentDir('/srv/app'))
        feed('\x1b[?1049h')
        const pending = folderFor(tab, overSsh('myhost'))
        release()
        assert.equal(await pending, null)
    })
})

test('a large chunk of plain output with a report at its end is still recognised', async () => {
    const { tab, feed } = session()
    feed(Buffer.concat([Buffer.alloc(1024 * 1024, 'x'), Buffer.from(currentDir('/srv/app'))]))
    assert.equal(await folderFor(tab, BUILTIN), '/srv/app')
})
