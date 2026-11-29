// The tmux query: the host script (TMUX_FOLDER_SH) run for real with the local `sh`, against stub
// `ps` and `tmux` commands that describe a server's processes and tmux clients; and the plugin side
// (tmuxFolder), on a scripted SSH connection.
import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { loadPlugin } from './helpers/load-plugin.mts'
import { FakeSshConnection, addNoOpSleep, tempDir, tick, waitFor, type ScriptedHost } from './helpers/fakes.mts'

const { TMUX_FOLDER_SH, tmuxFolder } = loadPlugin().plugin
const skip = process.platform === 'win32' && 'needs a POSIX sh'
const TOKEN = '0123456789abcdef0123456789abcdef'

// Process ids above Linux's highest (4194304), so none is the real id of the script's own sh.
const LISTENER = 5000001
const CONNECTION = 5000002 // the sshd process serving the tab's connection
const LOGIN = 5000003 // the login shell running this exec: the script's parent
const SHELL = 5000004 // the tab's interactive shell
const CLIENT = 5000005 // a tmux client started in it
const OTHER_CONNECTION = 5000012
const OTHER_SHELL = 5000014
const OTHER_CLIENT = 5000015
const SECOND_CLIENT = 5000006
const SFTP = 5000007 // Tabby's SFTP panel on the same connection: no terminal
const TAB_B = 5000008 // another tab's shell on the same connection (Tabby shares one per server and user)

/** A process's terminal (ps -o tty=); "?" for none. */
type Proc = [pid: number, ppid: number, comm: string, tty?: string]

/** pid, parent, command name and terminal of every process the stub `ps` knows (besides the script's own sh, whose parent is LOGIN). */
const PROCESSES: Proc[] = [
    [LISTENER, 1, '/usr/sbin/sshd'],
    [CONNECTION, LISTENER, 'sshd'],
    [LOGIN, CONNECTION, 'bash'], // the exec channel: no terminal
    [SHELL, CONNECTION, 'bash', 'pts/3'],
    [CLIENT, SHELL, 'tmux', 'pts/3'],
    [SECOND_CLIENT, SHELL, 'tmux', 'pts/3'],
    [OTHER_CONNECTION, LISTENER, 'sshd'],
    [OTHER_SHELL, OTHER_CONNECTION, 'zsh', 'pts/9'],
    [OTHER_CLIENT, OTHER_SHELL, 'tmux', 'pts/9'],
]

// `ps -o ppid=|comm= -p <pid>` and `ps -A -o ppid= -o tty=`, from the table in $PS_STUB_TABLE
// ("pid ppid tty comm"). Any other pid is the script's own sh. $PS_STUB_NO_A makes -A fail.
const PS_STUB = `#!/bin/sh
if [ "$1" = -A ]; then
    [ -n "$PS_STUB_NO_A" ] && { echo "ps: unknown option -A" >&2; exit 1; }
    while read -r pid ppid tty comm; do echo " $ppid $tty"; done < "$PS_STUB_TABLE"
    echo " $PS_STUB_SELF_PARENT ?"
    exit 0
fi
f="$2"; p="$4"
while read -r pid ppid tty comm; do
    if [ "$pid" = "$p" ]; then
        case "$f" in ppid=) echo " $ppid" ;; comm=) echo "$comm" ;; esac
        exit 0
    fi
done < "$PS_STUB_TABLE"
case "$f" in ppid=) echo " $PS_STUB_SELF_PARENT" ;; comm=) echo sh ;; esac
`

// `tmux list-clients -F …` prints $TMUX_STUB_CLIENTS; `tmux display -p -c <tty> <format>` fills in the
// pane's command and folder. Every call is logged to $TMUX_STUB_LOG.
const TMUX_STUB = `#!/bin/sh
PATH=/usr/bin:/bin
echo "$*" >> "$TMUX_STUB_LOG"
case "$1" in
    list-clients) [ -f "$TMUX_STUB_CLIENTS" ] && cat "$TMUX_STUB_CLIENTS" ;;
    display) printf "%s\\n" "$5" | sed -e "s|#{pane_current_command}|$TMUX_STUB_COMMAND|" -e "s|#{pane_current_path}|$TMUX_STUB_PATH|" ;;
esac
exit 0
`

interface Server {
    /** tmux clients as `list-clients -F '#{client_control_mode} #{client_pid} #{client_tty}'` prints them. */
    clients?: string[]
    processes?: Proc[]
    /** The parent of the script's own sh. */
    parent?: number
    command?: string
    folder?: string
    tmux?: boolean
    ps?: boolean
    /** Whether the server's ps knows -A. */
    psAll?: boolean
}

/** A stub server: a PATH holding only the commands the script may use, and the environment the stubs read. */
function server ({ clients = [], processes = PROCESSES, parent = LOGIN, command = 'bash', folder = '/home/u/proj', tmux = true, ps = true, psAll = true }: Server = {}) {
    const dir = tempDir('tmux-stub-')
    const bin = path.join(dir, 'bin')
    fs.mkdirSync(bin)
    addNoOpSleep(bin)
    fs.symlinkSync('/bin/sh', path.join(bin, 'sh'))
    for (const tool of ['tr', 'sort', 'wc']) { fs.symlinkSync(spawnSync('/bin/sh', ['-c', `command -v ${tool}`]).stdout.toString().trim(), path.join(bin, tool)) }
    if (ps) { fs.writeFileSync(path.join(bin, 'ps'), PS_STUB, { mode: 0o755 }) }
    if (tmux) { fs.writeFileSync(path.join(bin, 'tmux'), TMUX_STUB, { mode: 0o755 }) }
    fs.writeFileSync(path.join(dir, 'table'), processes.map(([pid, ppid, comm, tty = '?']) => `${pid} ${ppid} ${tty} ${comm}`).join('\n') + '\n')
    fs.writeFileSync(path.join(dir, 'clients'), clients.map(c => c + '\n').join(''))
    const log = path.join(dir, 'log')
    const env = {
        PATH: bin,
        PS_STUB_TABLE: path.join(dir, 'table'),
        PS_STUB_SELF_PARENT: String(parent),
        TMUX_STUB_CLIENTS: path.join(dir, 'clients'),
        TMUX_STUB_LOG: log,
        TMUX_STUB_COMMAND: command,
        TMUX_STUB_PATH: folder,
        ...(psAll ? {} : { PS_STUB_NO_A: '1' }),
    }
    return { env, tmuxCalls: () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [] }
}

/** Runs the script as the login shell would (`sh -c '<script>' sh <token>`) on the stub server. */
function run (s: ReturnType<typeof server>) {
    const r = spawnSync('/bin/sh', ['-c', TMUX_FOLDER_SH, 'sh', TOKEN], { env: s.env })
    return { status: r.status, out: r.stdout.toString(), err: r.stderr.toString(), tmux: s.tmuxCalls() }
}

const END = `end ${TOKEN}\n`
const pane = (command: string, folder: string) => `pane ${TOKEN} ${command} ${TOKEN} ${folder}\n${END}`
const LIST = 'list-clients -F #{client_control_mode} #{client_pid} #{client_tty}'
const display = (tty: string) => `display -p -c ${tty} pane ${TOKEN} #{pane_current_command} ${TOKEN} #{pane_current_path}`

describe('the host script finds the tab\'s own tmux client', { skip }, () => {
    test('one client under the same SSH connection: its pane\'s command and folder, between the token', () => {
        const s = server({ clients: [`0 ${CLIENT} /dev/pts/3`] })
        const r = run(s)
        assert.equal(r.status, 0, r.err)
        assert.equal(r.out, pane('bash', '/home/u/proj'))
        assert.deepEqual(r.tmux, [LIST, display('/dev/pts/3')])
    })

    test('a client under another connection is not the tab\'s', () => {
        const r = run(server({ clients: [`0 ${OTHER_CLIENT} /dev/pts/9`] }))
        assert.equal(r.out, END)
        assert.deepEqual(r.tmux, [LIST])
    })

    test('the tab\'s client is found among clients of other connections', () => {
        const r = run(server({ clients: [`0 ${OTHER_CLIENT} /dev/pts/9`, `0 ${CLIENT} /dev/pts/3`] }))
        assert.equal(r.out, pane('bash', '/home/u/proj'))
        assert.deepEqual(r.tmux, [LIST, display('/dev/pts/3')])
    })

    test('two clients under the same connection: nothing (ambiguous)', () => {
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`, `0 ${SECOND_CLIENT} /dev/pts/4`] }))
        assert.equal(r.out, END)
        assert.deepEqual(r.tmux, [LIST])
    })

    test('a client in control mode (tomux) is not counted', () => {
        assert.equal(run(server({ clients: [`1 ${CLIENT} /dev/pts/3`] })).out, END)
        const r = run(server({ clients: [`1 ${SECOND_CLIENT} /dev/pts/4`, `0 ${CLIENT} /dev/pts/3`] }))
        assert.equal(r.out, pane('bash', '/home/u/proj'))
        assert.deepEqual(r.tmux, [LIST, display('/dev/pts/3')])
    })

    test('a tmux too old to know client_control_mode (empty) is not counted', () => {
        assert.equal(run(server({ clients: [` ${CLIENT} /dev/pts/3`] })).out, END)
    })

    test('a pane running ssh is printed as such (the plugin does not use it)', () => {
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`], command: 'ssh' }))
        assert.equal(r.out, pane('ssh', '/home/u/proj'))
    })

    test('the folder is printed exactly, spaces included', () => {
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`], folder: '/home/u/my proj ' }))
        assert.equal(r.out, pane('bash', '/home/u/my proj '))
    })

    test('sshd-session (OpenSSH 9.8 and later) and dropbear serve connections too', () => {
        for (const name of ['sshd-session', 'dropbear', '/usr/sbin/sshd']) {
            const processes = PROCESSES.map(([pid, ppid, comm, tty]): Proc => [pid, ppid, pid === CONNECTION || pid === OTHER_CONNECTION ? name : comm, tty])
            assert.equal(run(server({ clients: [`0 ${OTHER_CLIENT} /dev/pts/9`, `0 ${CLIENT} /dev/pts/3`], processes })).out, pane('bash', '/home/u/proj'), name)
        }
    })

    test('the nearest sshd ancestor is the connection, not the listener above it', () => {
        // Both clients run under the listener; only one under the tab's connection.
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`, `0 ${OTHER_CLIENT} /dev/pts/9`] }))
        assert.equal(r.out, pane('bash', '/home/u/proj'))
    })

    test('another tab on the same connection: tmux is not asked, even when that tab runs the only client', () => {
        // Tabby shares one connection between tabs to the same server and user. Tab B has vim open
        // (no client); the only client under the connection may be tab B's own or the other tab's.
        const processes: Proc[] = [...PROCESSES, [TAB_B, CONNECTION, 'bash', 'pts/5']]
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`], processes }))
        assert.equal(r.out, END)
        assert.deepEqual(r.tmux, [])
    })

    test('channels with no terminal (exec, SFTP) do not count; neither does a second process on the tab\'s own terminal', () => {
        for (const none of ['?', '??', '-']) {
            const processes: Proc[] = [...PROCESSES, [SFTP, CONNECTION, 'sftp-server', none], [SFTP + 100, CONNECTION, 'bash', 'pts/3']]
            assert.equal(run(server({ clients: [`0 ${CLIENT} /dev/pts/3`], processes })).out, pane('bash', '/home/u/proj'), `tty ${none}`)
        }
    })

    test('a terminal under another connection does not count', () => {
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`, `0 ${OTHER_CLIENT} /dev/pts/9`] }))
        assert.equal(r.out, pane('bash', '/home/u/proj'))
    })

    test('a ps that cannot list all processes (-A): tmux is not asked, no error', () => {
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`], psAll: false }))
        assert.equal(r.status, 0)
        assert.equal(r.out, END)
        assert.equal(r.err, '')
        assert.deepEqual(r.tmux, [])
    })

    test('no sshd ancestor (not run over SSH): tmux is not asked', () => {
        const processes: Proc[] = [[LOGIN, 1, 'bash'], [SHELL, 1, 'bash', 'pts/3'], [CLIENT, SHELL, 'tmux', 'pts/3']]
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`], processes }))
        assert.equal(r.out, END)
        assert.deepEqual(r.tmux, [])
    })

    test('a process loop in ps\'s answers ends', () => {
        const processes: Proc[] = [[LOGIN, SHELL, 'bash'], [SHELL, LOGIN, 'bash']]
        const r = run(server({ processes }))
        assert.equal(r.status, 0, r.err)
        assert.equal(r.out, END)
    })

    test('no tmux on the server: only the end line, no error', () => {
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`], tmux: false }))
        assert.equal(r.status, 0)
        assert.equal(r.out, END)
        assert.equal(r.err, '')
    })

    test('no ps on the server: only the end line, no error', () => {
        const r = run(server({ clients: [`0 ${CLIENT} /dev/pts/3`], ps: false }))
        assert.equal(r.status, 0)
        assert.equal(r.out, END)
        assert.equal(r.err, '')
        assert.deepEqual(r.tmux, [])
    })

    test('no tmux server running (list-clients prints nothing): only the end line', () => {
        const r = run(server({ clients: [] }))
        assert.equal(r.out, END)
    })

    test('the script holds no single quote, "!" or backslash pair, so any login shell passes it on as is', () => {
        assert.doesNotMatch(TMUX_FOLDER_SH, /['!]|\\\\/)
    })
})

describe('tmuxFolder asks over the tab\'s connection', () => {
    const replying = (stdout: string, more: ScriptedHost = {}) => new FakeSshConnection({ stdout, close: false, ...more })

    test('the folder of the pane on screen; the query runs the host script with a new token; the channel is closed', async () => {
        const conn = replying('Welcome!\npane {TOKEN} bash {TOKEN} /home/u/proj\nend {TOKEN}\n')
        assert.equal(await tmuxFolder(conn), '/home/u/proj')
        const [ch] = conn.channels
        assert.match(ch.execs[0], new RegExp(`^sh -c '${TMUX_FOLDER_SH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}' sh [0-9a-f]{32}$`))
        assert.ok(ch.closeCalled && ch.closed)
        await tmuxFolder(conn)
        assert.notEqual(conn.channels[1].token, ch.token)
    })

    test('a folder with spaces, or "~/…", is kept as given', async () => {
        assert.equal(await tmuxFolder(replying('pane {TOKEN} vim {TOKEN} /home/u/my proj \nend {TOKEN}\n')), '/home/u/my proj ')
        assert.equal(await tmuxFolder(replying('pane {TOKEN} bash {TOKEN} ~/proj\nend {TOKEN}\n')), '~/proj')
    })

    test('the answer split across data chunks is still read', async () => {
        const conn = new FakeSshConnection({ close: false })
        const pending = tmuxFolder(conn)
        await waitFor(() => conn.channels[0]?.token !== '' && conn.channels[0]?.eofCalled === true)
        const ch = conn.channels[0]
        for (const piece of [`pane ${ch.token} ba`, `sh ${ch.token} /srv`, `/app\nend ${ch.token}`, '\n']) { ch.data$.next(new Uint8Array(Buffer.from(piece))) }
        assert.equal(await pending, '/srv/app')
        assert.ok(ch.closed)
    })

    const unknown: [string, () => FakeSshConnection][] = [
        ['no output, then the channel closes', () => new FakeSshConnection({})],
        ['only the end line (no client, several, or no tmux)', () => replying('end {TOKEN}\n')],
        ['an error on stderr', () => new FakeSshConnection({ stderr: 'sh: ps: not found\n' })],
        ['the pane runs ssh', () => replying('pane {TOKEN} ssh {TOKEN} /home/u\nend {TOKEN}\n')],
        ['a relative folder', () => replying('pane {TOKEN} bash {TOKEN} proj\nend {TOKEN}\n')],
        ['a folder with a control character', () => replying('pane {TOKEN} bash {TOKEN} /home/u/a\x01b\nend {TOKEN}\n')],
        ['a folder with a newline (the pane line is not just before the end line)', () => replying('pane {TOKEN} bash {TOKEN} /home/u/a\nb\nend {TOKEN}\n')],
        ['another query\'s reply', () => replying('pane 00 bash 00 /home/u\nend 00\n', { close: true })],
        ['a pane line without the end line, then the channel closes', () => replying('pane {TOKEN} bash {TOKEN} /home/u\n', { close: true })],
    ]
    for (const [what, conn] of unknown) {
        test(`${what}: null, and the channel is closed`, async () => {
            const c = conn()
            assert.equal(await tmuxFolder(c), null)
            assert.ok(c.channels[0].closed)
        })
    }

    test('invalid UTF-8 bytes in the folder: null', async () => {
        const conn = new FakeSshConnection({ close: false })
        const pending = tmuxFolder(conn)
        await waitFor(() => conn.channels[0]?.eofCalled === true)
        const ch = conn.channels[0]
        ch.data$.next(new Uint8Array(Buffer.concat([Buffer.from(`pane ${ch.token} bash ${ch.token} /home/`), Buffer.from([0xff]), Buffer.from(`\nend ${ch.token}\n`)])))
        assert.equal(await pending, null)
    })

    test('no answer in time: null, and the channel is closed', async () => {
        const conn = new FakeSshConnection({ close: false })
        const start = Date.now()
        assert.equal(await tmuxFolder(conn, 50), null)
        assert.ok(Date.now() - start < 1000)
        assert.ok(conn.channels[0].closeCalled && conn.channels[0].closed)
    })

    test('a channel that opens only after the timeout is closed when it does', async () => {
        const conn = new FakeSshConnection({ close: false })
        let open!: () => void
        const opened = new Promise<void>(resolve => { open = resolve })
        const activate = conn.activateChannel.bind(conn)
        conn.activateChannel = async () => { await opened; return activate() }
        assert.equal(await tmuxFolder(conn, 20), null)
        open()
        await waitFor(() => conn.channels.length === 1 && conn.channels[0].closed)
        assert.deepEqual(conn.channels[0].execs, [], 'the query is not run')
    })

    test('a connection that cannot open a channel, or refuses the exec: null', async () => {
        const broken = new FakeSshConnection({})
        broken.openSessionChannel = async () => { throw new Error('connection lost') }
        assert.equal(await tmuxFolder(broken), null)
        const refusing = new FakeSshConnection({ close: false })
        const activate = refusing.activateChannel.bind(refusing)
        refusing.activateChannel = async () => {
            const ch = await activate()
            ch.requestExec = async () => { throw new Error('exec refused') }
            return ch
        }
        assert.equal(await tmuxFolder(refusing), null)
        assert.ok(refusing.channels[0].closeCalled)
    })

    describe('end to end, against the host script on a stub server', { skip }, () => {
        const saved = { ...process.env }
        afterEach(() => { for (const k of Object.keys(process.env)) { if (!(k in saved)) { delete process.env[k] } } Object.assign(process.env, saved) })

        test('the folder of the tab\'s own client; null when its pane runs ssh', async () => {
            Object.assign(process.env, server({ clients: [`0 ${OTHER_CLIENT} /dev/pts/9`, `0 ${CLIENT} /dev/pts/3`], parent: LOGIN }).env)
            // The fake channel runs the login shell's `sh -c …` in a real sh; the stub ps knows neither
            // process, and gives LOGIN as the parent of both.
            assert.equal(await tmuxFolder(new FakeSshConnection('sh')), '/home/u/proj')
            Object.assign(process.env, server({ clients: [`0 ${CLIENT} /dev/pts/3`], command: 'ssh' }).env)
            assert.equal(await tmuxFolder(new FakeSshConnection('sh')), null)
            await tick()
        })
    })
})
