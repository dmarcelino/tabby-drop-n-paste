// Uploading: stream one paste (a tar archive) to the host, which unpacks it into a new paste folder
// in the upload folder or straight into the terminal's current folder, and replies where it went.
import { spawn } from 'child_process'
import { randomBytes } from 'crypto'
import type { Readable } from 'stream'
import { PASTE_MARKER } from './archive'
import { shellQuote } from './quote'
import { DEFAULT_CLEANUP_DAYS, currentSettings } from './settings'
import type { Archive, SshChannel, SshConnection, SshTarget, Unsubscribable, UploadOptions, UploadReply } from './types'

const CHUNK = 32 * 1024

// Runs on the host as `sh -c '<script>' sh <token> <days> <target> <upload path>`, always with the
// four arguments (an empty one is ''):
//   $1  the upload's hex token (see remoteCommand), repeated in every reply line;
//   $2  the cleanup age in days, digits only; anything but 0-999 without leading zeros means 7;
//   $3  the terminal's current folder to copy into, or '' for the upload folder;
//   $4  the upload path from the settings, or '' for ~/.cache/tabby-drop-n-paste.
// $3 and $4 are single-quoted for the login shell and then used by the script only inside double
// quotes, so no shell interprets them; file names only travel inside the archive, never through a
// shell. A leading "~" or "~/" means $HOME (the login shell does not expand a quoted ~), and any
// other relative path is relative to the login directory and gets "./" in front: mkdir, cd and mv
// then never read a leading "-" as an option, and cd never looks the path up through the host's
// CDPATH (which would also print it).
//
// Checks for tar before reading stdin. When $3 is set but is not a folder, or the user cannot write
// and enter it, the paste goes to the upload folder instead and the script says why first:
// "fallback <token> missing|unwritable". The folder is never created.
//
// Terminal-folder mode ($3 usable): unpacks stdin into a private (700) hidden staging folder
// $3/.tabby-drop-n-paste-<token> (same file system, so moving out is a rename, and nothing half-written
// is ever visible under its final name), with the user's own umask restored for tar (root's tar
// keeps archived modes, so for root group and other write are removed instead). Then moves each
// top-level entry to the first free name (name, stem_2.ext, stem_3.ext, ...: the rule of uniqueNames
// in archive.ts; a name is taken when anything is there, even a broken symlink), printing
// "item <token> <original>/<final>" for each ("/" never appears in a name, and top-level names hold
// no newline). A folder is therefore never merged into an existing one. The check-then-mv window is
// accepted: another process creating that very name in between makes mv move a folder inside it.
//
// Upload-folder mode: creates a new paste folder <upload dir>/YYYYMMDD-HHMMSS-<pid>, marked with an
// empty PASTE_MARKER file (written before tar, so a pasted item can never be mistaken for it:
// uniqueNames renames one with that name), and unpacks stdin into it. umask 077 keeps every new
// folder 700 and file 600 from the moment it is created; -o and the chmod also cover root, for whom
// tar restores owners and archived permissions.
//
// Either way, "start <token>" is printed once the folder that tar writes into exists (so a silent
// close after it means a lost reply, not a host that could not run the script or create the folder).
// Then, when the cleanup age is above 0 and the upload directory exists (it is never created for
// this), paste folders at least that many whole days old are removed (-mtime +<days-1>; only names
// of exactly that shape, and only those holding the marker, so date-named folders the plugin did not
// create are left alone, even in an upload directory the user chose; nothing outside the upload
// directory is ever touched). tar restores archived folder modes, so a folder copied from a
// read-only place (0500, 0400) would stop rm -rf: an old paste folder first gets u+rwx throughout
// (chmod -R does not follow symlinks), then is removed. Cleanup never fails a paste.
// Finally it prints "ok <token> <absolute path of the folder holding the items>".
//
// On every exit, success or error, the EXIT trap removes what is left of the staging folder and
// waits 1 second: Tabby's russh can deliver a channel's close before its data, and then drops the
// data, so the reply or the error message must arrive well before the close (the plugin completes on
// the reply, not on close). A hang-up or termination exits through the same trap.
// No single quotes: the script is wrapped in them. No "!" either (csh history) and no "\\" (fish).
const TO_TERMINAL_FOLDER = [
    's="$t/.tabby-drop-n-paste-$1"',
    'mkdir -m 700 "$s"',
    'printf "start %s\\n" "$1"',
    'umask "$u"',
    'tar -xof - -C "$s"',
    '{ [ "$(id -u)" != 0 ] || chmod -R go-w "$s"; }',
    'for q in "$s"/* "$s"/.*; do ' + [
        'n="${q##*/}"',
        '{ case "$n" in . | ..) continue ;; esac; }',
        '{ [ -e "$q" ] || [ -L "$q" ] || continue; }', // an unmatched pattern stays as written
        'f="$n"',
        'if [ -e "$t/$f" ] || [ -L "$t/$f" ]; then ' + [
            // stem and extension as path.posix.extname splits them: no extension when the only dot leads.
            'b="${n%.*}"', 'x=""',
            'if [ -n "$b" ] && [ "$b" != "$n" ]; then x=".${n##*.}"; else b="$n"; fi',
            'i=2', 'f="${b}_$i$x"',
            'while [ -e "$t/$f" ] || [ -L "$t/$f" ]; do i=$((i+1)); f="${b}_$i$x"; done',
        ].join('; ') + '; fi',
        'mv "$q" "$t/$f" && printf "item %s %s/%s\\n" "$1" "$n" "$f" || exit 1',
    ].join('; ') + '; done',
    '{ rmdir "$s" 2>/dev/null && s="" || true; }',
    'p="$(cd "$t" && pwd)"',
].join(' && ')

const TO_UPLOAD_FOLDER = [
    '{ [ -z "$fb" ] || printf "fallback %s %s\\n" "$1" "$fb"; }',
    'mkdir -p "$d"',
    'p="$d/$(date +%Y%m%d-%H%M%S)-$$"',
    'mkdir "$p"',
    `: > "$p/${PASTE_MARKER}"`,
    'p="$(cd "$p" && pwd)"',
    'printf "start %s\\n" "$1"',
    'tar -xof - -C "$p"',
    'chmod -R go-rwx "$p"',
].join(' && ')

export const REMOTE_SH = [
    'u="$(umask)"',
    'umask 077',
    's=""',
    `trap "if [ -n \\"\\$s\\" ]; then chmod -R u+rwx \\"\\$s\\"; rm -rf \\"\\$s\\"; fi 2>/dev/null; sleep 1" EXIT`,
    'trap "exit 129" HUP INT TERM PIPE',
    '{ command -v tar >/dev/null 2>&1 || { echo "tar not found on host" >&2; exit 127; }; }',
    'days="$2"',
    '{ case "$days" in [0-9] | [1-9][0-9] | [1-9][0-9][0-9]) ;; *) days=7 ;; esac; }',
    'd="${4:-$HOME/.cache/tabby-drop-n-paste}"',
    '{ case "$d" in "~") d="$HOME" ;; "~/"*) d="$HOME/${d#??}" ;; /*) ;; *) d="./$d" ;; esac; }',
    't="$3"',
    '{ case "$t" in "") ;; "~") t="$HOME" ;; "~/"*) t="$HOME/${t#??}" ;; /*) ;; *) t="./$t" ;; esac; }',
    'fb=""',
    'if [ -n "$3" ]; then if [ -d "$t" ]; then { [ -w "$t" ] && [ -x "$t" ]; } || fb=unwritable; else fb=missing; fi; fi',
    `if [ -n "$3" ] && [ -z "$fb" ]; then ${TO_TERMINAL_FOLDER}; else ${TO_UPLOAD_FOLDER}; fi`,
    `{ { [ "$days" -gt 0 ] && [ -d "$d" ] && find "$d" -mindepth 1 -maxdepth 1 -type d -name "[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-[0-9]*" -mtime +$((days-1)) -exec sh -c "for f in \\"\\$@\\"; do if [ -e \\"\\$f/${PASTE_MARKER}\\" ]; then chmod -R u+rwx \\"\\$f\\"; rm -rf \\"\\$f\\"; fi; done" sh {} +; } 2>/dev/null || true; }`,
    'printf "ok %s %s\\n" "$1" "$p"',
].join(' && ')

/** A new random token per upload: the host repeats it in its reply, so another upload's reply is never taken for this one's. Hex only: no quoting needed in any login shell. */
const newToken = (): string => randomBytes(16).toString('hex')

/**
 * The command the host's login shell runs: the script with the upload's token, the cleanup age,
 * the terminal's current folder ('' for the upload folder) and the upload path ('' for the default).
 */
export function remoteCommand (token: string, cleanupDays: number, target: string, uploadPath: string): string {
    const days = Number.isInteger(cleanupDays) && cleanupDays >= 0 ? String(cleanupDays) : String(DEFAULT_CLEANUP_DAYS)
    return `sh -c '${REMOTE_SH}' sh ${token} ${days} ${shellQuote(target)} ${shellQuote(uploadPath)}`
}

/**
 * Refuses a folder a login shell or ssh could mangle: control characters (newlines, tabs, …),
 * and backslashes, which fish treats as escapes even inside single quotes.
 */
function checkFolder (folder: string, what: string): void {
    if (/[\x00-\x1f\x7f]/.test(folder)) { throw new Error(`${what} contains a control character`) }
    if (folder.includes('\\')) { throw new Error(`${what} contains a backslash`) }
}

function checkArguments (options: UploadOptions, uploadPath: string): void {
    checkFolder(uploadPath, 'upload path in Settings')
    checkFolder(options.target, 'the terminal\'s current folder')
}

/**
 * This upload's reply, once its "ok <token> <folder>" line is complete: the folder, the reason for a
 * fallback to the upload folder ("fallback <token> <reason>"), and the final name of each item moved
 * into the terminal's current folder ("item <token> <original>/<final>"), keyed by the original name
 * in Unicode NFC (a macOS host may spell it decomposed). Lines of other uploads are ignored.
 */
export function parseReply (out: string, token: string): UploadReply | null {
    let fallback: UploadReply['fallback']
    const finals = new Map<string, string>()
    for (const line of out.split('\n').slice(0, -1)) { // the last piece is not a complete line yet
        const l = line.replace(/\r$/, '')
        const rest = (kind: string) => l.startsWith(`${kind} ${token} `) ? l.slice(kind.length + token.length + 2) : null
        const reason = rest('fallback')
        if (reason !== null && (reason.trim() === 'missing' || reason.trim() === 'unwritable')) { fallback = reason.trim() as 'missing' | 'unwritable' }
        const item = rest('item')
        const slash = item === null ? -1 : item.indexOf('/')
        if (item !== null && slash > 0 && slash < item.length - 1) { finals.set(item.slice(0, slash).normalize('NFC'), item.slice(slash + 1)) }
        const folder = rest('ok') // exactly as printed: a folder may end in a space
        if (folder) { return fallback ? { folder, fallback, finals } : { folder, finals } }
    }
    return null
}

/**
 * An upload that failed after some items were moved into the terminal's current folder: the error
 * says which (from the "item" lines that came), as those items stay there. The others were removed
 * with the staging folder. Unchanged when none came, or when the upload went to the upload folder.
 */
function withMovedItems (e: unknown, out: string, token: string, target: string): unknown {
    if (!target || !(e instanceof Error) || new RegExp(`^fallback ${token} `, 'm').test(out)) { return e }
    const moved = [...out.matchAll(new RegExp(`^item ${token} [^/\n]*/([^\r\n]*)`, 'gm'))].map(m => m[1])
    if (!moved.length) { return e }
    const list = moved.length > 3 ? `${moved.slice(0, 3).join(', ')} and ${moved.length - 3} more` : moved.join(', ')
    e.message += ` (already in ${target}: ${list})`
    return e
}

/** Host output without the script's own lines (start, item, fallback, ok), as shown in an error. */
const withoutReplies = (out: string): string => out.replace(/^(start [0-9a-f]+\r?|(?:item|fallback|ok) [0-9a-f]+ .*)(\n|$)/gm, '').trim()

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
export async function uploadViaBuiltinSsh (ssh: SshConnection, archive: Archive, options: UploadOptions, uploadPath = currentSettings().uploadPath): Promise<UploadReply> {
    checkArguments(options, uploadPath)
    const token = newToken()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 15000 + archive.bytes / 50) })
    timeout.catch(() => {}) // only ever awaited through Promise.race
    const timed = <T>(p: Promise<T>): Promise<T> => Promise.race([p, timeout])
    const out: Buffer[] = [] // stdout and stderr, as they arrived: the error text
    const stdout: Buffer[] = [] // the reply is parsed from stdout only
    let closed = false
    let eofSent = false
    const reply = { value: null as UploadReply | null }
    let ch: SshChannel | undefined
    let stream: Readable | undefined
    const subs: Unsubscribable[] = []
    const failed = (e: unknown) => withMovedItems(e, Buffer.concat(stdout).toString(), token, options.target)
    try {
        const channel: SshChannel = await timed(ssh.openSessionChannel().then(c => ssh.activateChannel(c)))
        ch = channel
        // Settles on the reply or on close, whichever comes first.
        const done = new Promise<void>(resolve => {
            const onClose = () => { closed = true; resolve() }
            subs.push(channel.data$.subscribe(b => {
                out.push(Buffer.from(b))
                stdout.push(Buffer.from(b))
                if (reply.value === null) { reply.value = parseReply(Buffer.concat(stdout).toString(), token); if (reply.value !== null) { resolve() } }
            }))
            subs.push(channel.extendedData$.subscribe(b => { out.push(Buffer.from(Array.isArray(b) ? b[1] : b)) }))
            subs.push(channel.closed$.subscribe({ next: onClose, complete: onClose }))
            subs.push(channel.eof$.subscribe({ next: () => {}, complete: () => {} }))
        })
        stream = archive.open()
        await timed(channel.requestExec(remoteCommand(token, options.cleanupDays, options.target, uploadPath)))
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
        // Once the reply is in, the items are in place: no EOF is needed, and a failing EOF or a timeout no longer matters.
        if (!closed && reply.value === null) {
            eofSent = true
            await timed(channel.eof()).catch(e => { if (reply.value === null) { throw e } })
        }
        if (reply.value === null) { await timed(done) }
        if (reply.value !== null && !closed) { channel.close().catch(() => {}) }
    } catch (e) {
        throw failed(e)
    } finally {
        clearTimeout(timer)
        stream?.destroy()
        // On a local error or a timeout, end the host's stdin so its tar stops waiting and the channel closes.
        if (ch && !closed && !eofSent && reply.value === null) { ch.eof().catch(() => {}) }
        subs.forEach(s => s.unsubscribe?.())
    }
    if (reply.value !== null) { return reply.value }
    const text = withoutReplies(Buffer.concat(out).toString())
    if (text) { throw failed(new Error(text)) }
    // Silent close after the script started: the host was running it; its reply was lost on the way.
    const started = new RegExp(`^start ${token}\r?$`, 'm').test(Buffer.concat(stdout).toString())
    throw failed(new Error(started ? 'the host\'s reply was lost; the upload may have reached the host' : 'no output from host (is `sh` available?)'))
}

/** Upload with a separate, non-interactive `ssh` that reuses the user's own options and ~/.ssh/config (ProxyJump, keys, ControlMaster). */
export function uploadViaSystemSsh (target: SshTarget, archive: Archive, options: UploadOptions, sshBin = 'ssh', uploadPath = currentSettings().uploadPath): Promise<UploadReply> {
    return new Promise<UploadReply>((resolve, reject) => {
        checkArguments(options, uploadPath) // a throw here rejects the promise before ssh starts
        const token = newToken()
        const args = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', ...target.prefix, target.dest, remoteCommand(token, options.cleanupDays, options.target, uploadPath)]
        const env = target.agentSock ? { ...process.env, SSH_AUTH_SOCK: target.agentSock } : process.env
        const child = spawn(sshBin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env })
        const stream = archive.open()
        let out = ''
        let err = ''
        let settled = false
        const finish = <T>(fn: (v: T) => void, v: T) => { if (!settled) { settled = true; clearTimeout(timer); stream.destroy(); fn(v) } }
        const fail = (e: unknown) => finish(reject, withMovedItems(e, out, token, options.target))
        const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ } fail(new Error('timeout')) }, 20000 + archive.bytes / 50)
        child.stdout.setEncoding('utf8') // decodes characters split across chunks
        child.stderr.setEncoding('utf8')
        // Completes on the reply; ssh then exits on its own once the host script ends, or is
        // stopped 5 s later if it does not (e.g. it became a ControlMaster without ControlPersist).
        child.stdout.on('data', d => {
            out += d
            const reply = settled ? null : parseReply(out, token)
            if (reply === null) { return }
            finish(resolve, reply)
            child.stdin.end()
            const stop = setTimeout(() => { try { child.kill() } catch { /* ignore */ } }, 5000)
            stop.unref?.()
            child.once('close', () => clearTimeout(stop))
        })
        child.stderr.on('data', d => { err += d })
        child.on('error', e => fail(e))
        child.on('close', code => {
            const reply = parseReply(out, token)
            if (reply !== null) { finish(resolve, reply) } else {
                const why = (err || withoutReplies(out)).trim().split('\n').filter(Boolean).slice(-2).join(' ')
                fail(new Error((why || `ssh exited with ${code}`) + (/permission denied|password|passphrase/i.test(why) ? ' (needs key/agent or ControlMaster: the upload ssh runs non-interactively)' : '')))
            }
        })
        stream.on('error', e => { try { child.kill() } catch { /* ignore */ } fail(e) })
        child.stdin.on('error', () => {}) // EPIPE when the host exits before reading everything (e.g. no tar)
        stream.pipe(child.stdin)
    })
}
