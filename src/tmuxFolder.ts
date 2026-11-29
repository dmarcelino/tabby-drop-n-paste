// The folder of the tmux pane on screen in a built-in SSH tab, asked of tmux on the server over the
// tab's own SSH connection. Inside tmux the shell's folder reports never reach the terminal (tmux
// drops them), but tmux itself knows each pane's folder: it reads it from the pane's foreground
// process (/proc on Linux, the equivalents on macOS and the BSDs), so the shell needs no setup.
//
// Only the tab's own tmux client will do: `tmux display` without a client picks the most recently
// active one, which may belong to another tab, or to a tmux the user is not looking at while this
// tab runs none. Every channel of one SSH connection, the interactive shell's and this exec's, runs
// under the same sshd process, so the script below walks up from itself to the nearest sshd,
// sshd-session or dropbear ancestor, and keeps the tmux clients (not in control mode: tomux's own
// client has no screen of its own) that run under that same process. With exactly one such client,
// it prints that client's pane command and folder; with none or several, nothing. A pane running
// `ssh` is somewhere else, so its folder is not used either.
//
// Tabby uses ONE connection for all tabs to the same server and user (duplicated tabs, other
// profiles). A tmux client under the connection can then be another tab's, and this tab may run
// none (or have vim open), so its folder would be wrong. The script therefore asks tmux only when
// the connection carries exactly one terminal: this tab's. With another tab open to the same server
// as the same user, the folder stays unknown, never wrong.
//
// Runs on the host as `sh -c '<script>' sh <token>`: the script is fixed and holds no user data, and
// $1 is a new hex token per query, printed around the answer ("pane <token> <command> <token>
// <folder>") so nothing else in the output (a login message, another query's reply) is taken for it.
// The token, not a tab, separates command and folder: the script avoids backslashes (fish) and
// single quotes (the wrapping), and the folder is checked for control characters afterwards anyway.
// It always ends with "end <token>" and then waits 1 second: Tabby's russh can deliver a channel's
// close before its data, and then drops the data, so the plugin completes on that line, not on close.
// Without tmux, ps or a POSIX sh on the server, nothing comes and the folder stays unknown.
import { randomBytes } from 'crypto'
import { log } from './log'
import { usableFolder } from './terminalFolder'
import type { SshChannel, SshConnection, Unsubscribable } from './types'

/** How long tmux's answer is waited for, from opening the channel, in milliseconds. */
export const TMUX_TIMEOUT_MS = 2000

// No single quotes: the script is wrapped in them. No "!" either (csh history) and no "\\" (fish).
export const TMUX_FOLDER_SH = [
    'k="$1"',
    'up() { ps -o ppid= -p "$1" 2>/dev/null | tr -cd 0-9; }',
    // The process serving this SSH connection: the nearest sshd, sshd-session or dropbear ancestor.
    's=""', 'p=$$', 'n=0',
    'while [ -n "$p" ] && [ "$p" -gt 1 ] && [ "$n" -lt 64 ]; do ' + [
        'c="$(ps -o comm= -p "$p" 2>/dev/null)"',
        'case "${c##*/}" in sshd | "sshd "* | sshd-session | "sshd-session "* | dropbear | "dropbear "*) s="$p"; break ;; esac',
        'p="$(up "$p")"',
        'n=$((n+1))',
    ].join('; ') + '; done',
    // Whether process $1 runs under that process.
    'under() { q="$1"; i=0; while [ -n "$q" ] && [ "$q" -gt 1 ] && [ "$i" -lt 64 ]; do [ "$q" = "$s" ] && return 0; q="$(up "$q")"; i=$((i+1)); done; return 1; }',
    // How many terminals that connection carries: the distinct ttys of its direct children. Each shell
    // channel with a terminal is one child on its own tty; exec and SFTP channels have none ("?" on
    // Linux, "??" on macOS, "-" on some BSDs). Tabby uses one connection for every tab to the same
    // server and user, so with more than one terminal, a tmux client under the connection may be
    // another tab's. The case patterns start with "(" so that bash 3.2 (macOS's sh) does not take
    // their ")" for the end of "$(".
    't="$(ps -A -o ppid= -o tty= 2>/dev/null | while read -r pp tt; do [ "$pp" = "$s" ] && case "$tt" in (*"?"* | "-" | "") ;; (*) echo "$tt" ;; esac; done | sort -u | wc -l | tr -cd 0-9)"',
    'if [ -n "$s" ] && [ "$t" = 1 ] && command -v tmux >/dev/null 2>&1; then ' +
        'tmux list-clients -F "#{client_control_mode} #{client_pid} #{client_tty}" 2>/dev/null | { ' + [
            'w=0', 'y=""',
            'while read -r cm cp ct; do if [ "$cm" = 0 ] && under "$cp"; then w=$((w+1)); y="$ct"; fi; done',
            'if [ "$w" = 1 ]; then tmux display -p -c "$y" "pane $k #{pane_current_command} $k #{pane_current_path}" 2>/dev/null; fi',
        ].join('; ') + '; }; fi',
    'printf "end %s\\n" "$k"',
    'sleep 1',
].join('; ')

/** The command the host's login shell runs for one query. Hex token only: no quoting needed in any login shell. */
export const tmuxCommand = (token: string): string => `sh -c '${TMUX_FOLDER_SH}' sh ${token}`

const utf8 = new TextDecoder('utf-8', { fatal: true })

/**
 * The folder in a query's output: undefined while its "end <token>" line has not come, then the
 * folder from the "pane" line just before it, or null (no such line, a pane running `ssh`, invalid
 * UTF-8, or a folder that fails usableFolder()).
 */
export function readTmuxReply (out: Buffer, token: string): string | null | undefined {
    let text: string
    try { text = utf8.decode(out) } catch { return new RegExp(`(?:^|\n)end ${token}\r?\n`).test(out.toString('latin1')) ? null : undefined }
    if (!new RegExp(`(?:^|\n)end ${token}\r?\n`).test(text)) { return undefined }
    const pane = new RegExp(`(?:^|\n)pane ${token} (.*?) ${token} (.*)\nend ${token}\r?\n`).exec(text)
    if (!pane || pane[1] === 'ssh') { return null }
    return usableFolder(pane[2])
}

/**
 * Asks tmux on the server, over `ssh` (a built-in SSH tab's own connection), for the folder of the
 * pane on screen in the tab's own tmux client. Null when the connection carries another terminal (another
 * tab to the same server and user), when there is no such client or several, or the pane runs
 * `ssh`; when the server lacks tmux, ps or sh; on an error; or after `timeoutMs`. Never throws, and
 * shows nothing: an unknown folder is reported where the folder is used. The channel is always closed.
 */
export async function tmuxFolder (ssh: SshConnection, timeoutMs = TMUX_TIMEOUT_MS): Promise<string | null> {
    const token = randomBytes(16).toString('hex')
    const out: Buffer[] = []
    const subs: Unsubscribable[] = []
    let channel: SshChannel | undefined
    let closed = false
    let finished = false
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await new Promise<string | null>((resolve, reject) => {
            timer = setTimeout(() => resolve(null), timeoutMs)
            ssh.openSessionChannel().then(c => ssh.activateChannel(c)).then(async ch => {
                if (finished) { ch.close().catch(() => {}); return } // opened after the timeout
                channel = ch
                subs.push(ch.data$.subscribe(b => {
                    out.push(Buffer.from(b))
                    const folder = readTmuxReply(Buffer.concat(out), token)
                    if (folder !== undefined) { resolve(folder) }
                }))
                subs.push(ch.extendedData$.subscribe(() => {})) // stderr: nothing to show
                const onClose = () => { closed = true; resolve(readTmuxReply(Buffer.concat(out), token) ?? null) }
                subs.push(ch.closed$.subscribe({ next: onClose, complete: onClose }))
                subs.push(ch.eof$.subscribe({ next: () => {}, complete: () => {} }))
                await ch.requestExec(tmuxCommand(token))
                ch.eof().catch(() => {}) // the script reads nothing
            }).catch(reject)
        })
    } catch (e) {
        log('tmux folder query failed: ' + ((e as Error)?.message || e))
        return null
    } finally {
        finished = true
        clearTimeout(timer)
        subs.forEach(s => s.unsubscribe?.())
        if (channel && !closed) { channel.close().catch(() => {}) }
    }
}
