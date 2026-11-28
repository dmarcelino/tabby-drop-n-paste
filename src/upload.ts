// Uploading: stream one paste (a tar archive) to the host and get back the absolute path of its paste folder.
import { spawn } from 'child_process'
import type { Readable } from 'stream'
import { PASTE_MARKER } from './archive'
import { shellQuote } from './quote'
import { currentSettings } from './settings'
import type { Archive, SshChannel, SshConnection, SshTarget, Unsubscribable } from './types'

const CHUNK = 32 * 1024

// Runs on the host as `sh -c '<script>' [sh <upload path>]`: the upload path from the settings is the
// only argument, single-quoted for the login shell and then used by the script only inside double
// quotes, so no shell interprets it; file names only travel inside the archive, never through a shell.
// The upload directory is $1, or ~/.cache/tabby-drop-n-paste when there is none; a leading "~" or "~/"
// means $HOME (the login shell does not expand a quoted ~), and any other relative path is relative
// to the login directory and gets "./" in front: mkdir and cd then never read a leading "-" as an
// option, and cd never looks the path up through the host's CDPATH (which would also print it).
// Checks for tar before reading stdin, unpacks stdin into a new paste folder
// <upload dir>/YYYYMMDD-HHMMSS-<pid> marked with an empty PASTE_MARKER file (written before tar, so a
// pasted item can never be mistaken for it: uniqueNames renames one with that name), removes paste
// folders older than 2 days (-mtime +1: at least 2 whole days; only names of exactly that shape, and
// only those holding the marker, so date-named folders the plugin did not create are left alone, even
// in an upload directory the user chose) and prints "ok <absolute path of the paste folder>".
// tar restores archived folder modes, so a folder copied from a read-only place (0500, 0400) would
// stop rm -rf: an old paste folder first gets u+rwx throughout (chmod -R does not follow symlinks),
// then is removed. Cleanup never fails a paste.
// umask 077 keeps every new folder 700 and file 600 from the moment it is created; -o and the
// chmod also cover root, for whom tar restores owners and archived permissions.
// No single quotes: the script is wrapped in them.
export const REMOTE_SH = [
    'umask 077',
    '{ command -v tar >/dev/null 2>&1 || { echo "tar not found on host" >&2; exit 127; }; }',
    'd="${1:-$HOME/.cache/tabby-drop-n-paste}"',
    '{ case "$d" in "~") d="$HOME" ;; "~/"*) d="$HOME/${d#??}" ;; /*) ;; *) d="./$d" ;; esac; }',
    'mkdir -p "$d"',
    'p="$d/$(date +%Y%m%d-%H%M%S)-$$"',
    'mkdir "$p"',
    `: > "$p/${PASTE_MARKER}"`,
    'p="$(cd "$p" && pwd)"',
    'tar -xof - -C "$p"',
    'chmod -R go-rwx "$p"',
    `{ find "$d" -mindepth 1 -maxdepth 1 -type d -name "[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-[0-9]*" -mtime +1 -exec sh -c "for f in \\"\\$@\\"; do if [ -e \\"\\$f/${PASTE_MARKER}\\" ]; then chmod -R u+rwx \\"\\$f\\"; rm -rf \\"\\$f\\"; fi; done" sh {} + 2>/dev/null || true; }`,
    'echo "ok $p"',
].join(' && ')

/** The command the host's login shell runs: the script, plus the upload path as its argument when one is set. */
export function remoteCommand (uploadPath = ''): string {
    const script = `sh -c '${REMOTE_SH}'`
    return uploadPath ? `${script} sh ${shellQuote(uploadPath)}` : script
}

/**
 * Refuses an upload path a login shell or ssh could mangle: control characters (newlines, tabs, …),
 * and backslashes, which fish treats as escapes even inside single quotes.
 */
function checkUploadPath (uploadPath: string): void {
    if (/[\x00-\x1f\x7f]/.test(uploadPath)) { throw new Error('upload path in Settings contains a control character') }
    if (uploadPath.includes('\\')) { throw new Error('upload path in Settings contains a backslash') }
}

/** The paste folder from the host's reply (last "ok <folder>" line), or null. */
function pasteFolderOf (out: string): string | null {
    const m = [...out.matchAll(/^ok (.+)$/gm)].pop()
    return m ? m[1].trim() : null
}

/** Re-slices a byte stream into CHUNK-sized writes (the last one may be shorter). */
async function * chunks (src: AsyncIterable<Uint8Array>): AsyncGenerator<Buffer> {
    let buf = Buffer.alloc(0)
    for await (const c of src) {
        buf = buf.length ? Buffer.concat([buf, c]) : Buffer.from(c)
        while (buf.length >= CHUNK) {
            yield buf.subarray(0, CHUNK)
            buf = buf.subarray(CHUNK)
        }
    }
    if (buf.length) { yield buf }
}

/** Tabby's built-in SSH tab: new exec channel on the tab's existing connection. */
export async function uploadViaBuiltinSsh (ssh: SshConnection, archive: Archive, uploadPath = currentSettings().uploadPath): Promise<string> {
    checkUploadPath(uploadPath)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 15000 + archive.bytes / 50) })
    timeout.catch(() => {}) // only ever awaited through Promise.race
    const timed = <T>(p: Promise<T>): Promise<T> => Promise.race([p, timeout])
    const out: Buffer[] = []
    let closed = false
    let eofSent = false
    let ch: SshChannel | undefined
    let stream: Readable | undefined
    const subs: Unsubscribable[] = []
    try {
        const channel: SshChannel = await timed(ssh.openSessionChannel().then(c => ssh.activateChannel(c)))
        ch = channel
        const done = new Promise<void>(resolve => {
            const onClose = () => { closed = true; resolve() }
            subs.push(channel.data$.subscribe(b => { out.push(Buffer.from(b)) }))
            subs.push(channel.extendedData$.subscribe(b => { out.push(Buffer.from(Array.isArray(b) ? b[1] : b)) }))
            subs.push(channel.closed$.subscribe({ next: onClose, complete: onClose }))
            subs.push(channel.eof$.subscribe({ next: () => {}, complete: () => {} }))
        })
        stream = archive.open()
        await timed(channel.requestExec(remoteCommand(uploadPath)))
        // Every write races the channel closing: a host that exits early (no tar, mkdir failed)
        // stops the upload, and its own message becomes the error.
        // A write that fails because the channel is closing is reported as the host's exit.
        const writeFailed = (e: unknown) => new Promise<boolean>((resolve, reject) => {
            const t = setTimeout(() => reject(e), 2000)
            done.then(() => { clearTimeout(t); resolve(false) })
        })
        // Reading the next piece races the timeout too: a stalled local read (stale network mount,
        // online-only cloud file) must not hang the paste. The finally block destroys the stream.
        const pieces = chunks(stream)
        for (;;) {
            const next = await timed(pieces.next())
            if (next.done) { break }
            const wrote = await timed(Promise.race([channel.write(next.value).then(() => true, writeFailed), done.then(() => false)]))
            if (!wrote) { break }
        }
        if (!closed) { eofSent = true; await timed(channel.eof()) }
        await timed(done)
    } finally {
        clearTimeout(timer)
        stream?.destroy()
        // On a local error or a timeout, end the host's stdin so its tar stops waiting and the channel closes.
        if (ch && !closed && !eofSent) { ch.eof().catch(() => {}) }
        subs.forEach(s => s.unsubscribe?.())
    }
    const text = Buffer.concat(out).toString()
    const folder = pasteFolderOf(text)
    if (!folder) { throw new Error(text.trim() || 'no output from host (is `sh` available?)') }
    return folder
}

/** Upload with a separate, non-interactive `ssh` that reuses the user's own options and ~/.ssh/config (ProxyJump, keys, ControlMaster). */
export function uploadViaSystemSsh (target: SshTarget, archive: Archive, sshBin = 'ssh', uploadPath = currentSettings().uploadPath): Promise<string> {
    return new Promise<string>((resolve, reject) => {
        checkUploadPath(uploadPath) // a throw here rejects the promise before ssh starts
        const args = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', ...target.prefix, target.dest, remoteCommand(uploadPath)]
        const env = target.agentSock ? { ...process.env, SSH_AUTH_SOCK: target.agentSock } : process.env
        const child = spawn(sshBin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env })
        const stream = archive.open()
        let out = ''
        let err = ''
        let settled = false
        const finish = <T>(fn: (v: T) => void, v: T) => { if (!settled) { settled = true; clearTimeout(timer); stream.destroy(); fn(v) } }
        const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ } finish(reject, new Error('timeout')) }, 20000 + archive.bytes / 50)
        child.stdout.setEncoding('utf8') // decodes characters split across chunks
        child.stderr.setEncoding('utf8')
        child.stdout.on('data', d => { out += d })
        child.stderr.on('data', d => { err += d })
        child.on('error', e => finish(reject, e))
        child.on('close', code => {
            const folder = pasteFolderOf(out)
            if (folder) { finish(resolve, folder) } else {
                const why = (err || out).trim().split('\n').filter(Boolean).slice(-2).join(' ')
                finish(reject, new Error((why || `ssh exited with ${code}`) + (/permission denied|password|passphrase/i.test(why) ? ' (needs key/agent or ControlMaster: the upload ssh runs non-interactively)' : '')))
            }
        })
        stream.on('error', e => { try { child.kill() } catch { /* ignore */ } finish(reject, e) })
        child.stdin.on('error', () => {}) // EPIPE when the host exits before reading everything (e.g. no tar)
        stream.pipe(child.stdin)
    })
}
