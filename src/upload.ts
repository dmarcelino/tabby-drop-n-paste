// Uploading: stream the bytes to the host and get back the absolute path of the saved file.
import { spawn } from 'child_process'
import type { SshConnection, SshTarget, Unsubscribable, UploadItem } from './types'

const CHUNK = 32 * 1024

// Runs on the host via the SSH exec channel as: sh -c '<script>' sh <name> <ext>
// Saves stdin to $PASTE_PLUS_DIR (default ~/.cache/tabby-paste-plus), prunes files older than
// 2 days and prints "ok <ext> <absolute path>".
// umask 077 makes new folders 700 and the file 600 from the moment it is created, so it is
// never readable by other users while the upload is still being written; chmod 600 stays as a
// safeguard.
export const REMOTE_SH = [
    'umask 077',
    'd="${PASTE_PLUS_DIR:-$HOME/.cache/tabby-paste-plus}"',
    'mkdir -p "$d"',
    'f="$d/shot-$(date +%Y%m%d-%H%M%S)-$$-$1.$2"',
    'cat > "$f"',
    '[ -s "$f" ] || { rm -f "$f"; false; }',
    'chmod 600 "$f"',
    '{ find "$d" -maxdepth 1 -type f -name "shot-*" -mtime +2 -delete 2>/dev/null || true; }',
    'echo "ok $2 $f"',
].join(' && ')

/** Tabby's built-in SSH tab: new exec channel on the tab's existing connection. */
export async function uploadViaBuiltinSsh (ssh: SshConnection, item: UploadItem): Promise<string> {
    const bytes = await item.load()
    if (!bytes.length) { throw new Error('empty image') }
    const ch = await ssh.activateChannel(await ssh.openSessionChannel())
    let out = ''
    const subs: Unsubscribable[] = []
    const done = new Promise<unknown>(resolve => {
        subs.push(ch.data$.subscribe(b => { out += Buffer.from(b).toString() }))
        subs.push(ch.extendedData$.subscribe(b => { out += Buffer.from(b).toString() }))
        subs.push(ch.closed$.subscribe({ next: resolve, complete: resolve }))
        subs.push(ch.eof$.subscribe({ next: () => {}, complete: () => {} }))
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 15000 + bytes.length / 50) })
    try {
        await ch.requestExec(`sh -c '${REMOTE_SH}' sh ${item.base} ${item.ext}`)
        for (let i = 0; i < bytes.length; i += CHUNK) {
            await ch.write(bytes.subarray(i, i + CHUNK))
        }
        await ch.eof()
        await Promise.race([done, timeout])
    } finally {
        clearTimeout(timer)
        subs.forEach(s => s.unsubscribe?.())
    }
    const m = /^ok (\S+) (.+)$/m.exec(out.trim())
    if (!m) { throw new Error(out.trim() || 'no output from host (is `sh` available?)') }
    return m[2].trim()
}

/** Upload with a separate, non-interactive `ssh` that reuses the user's own options and ~/.ssh/config (ProxyJump, keys, ControlMaster). */
export function uploadViaSystemSsh (target: SshTarget, item: UploadItem, sshBin = 'ssh'): Promise<string> {
    return item.load().then(bytes => new Promise<string>((resolve, reject) => {
        if (!bytes.length) { reject(new Error('empty image')); return }
        const args = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', ...target.prefix, target.dest, `sh -c '${REMOTE_SH}' sh ${item.base} ${item.ext}`]
        const env = target.agentSock ? { ...process.env, SSH_AUTH_SOCK: target.agentSock } : process.env
        const child = spawn(sshBin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env })
        let out = ''
        let err = ''
        let settled = false
        const finish = <T>(fn: (v: T) => void, v: T) => { if (!settled) { settled = true; clearTimeout(timer); fn(v) } }
        const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ } finish(reject, new Error('timeout')) }, 20000 + bytes.length / 50)
        child.stdout.on('data', d => { out += d })
        child.stderr.on('data', d => { err += d })
        child.on('error', e => finish(reject, e))
        child.on('close', code => {
            const m = /^ok (\S+) (.+)$/m.exec(out.trim())
            if (m) { finish(resolve, m[2].trim()) } else {
                const why = (err || out).trim().split('\n').filter(Boolean).slice(-2).join(' ')
                finish(reject, new Error((why || `ssh exited with ${code}`) + (/permission denied|password|passphrase/i.test(why) ? ' (needs key/agent or ControlMaster: the upload ssh runs non-interactively)' : '')))
            }
        })
        child.stdin.on('error', () => {})
        child.stdin.end(Buffer.from(bytes))
    }))
}
