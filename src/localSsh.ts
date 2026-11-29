// Local tabs that run the system `ssh` (e.g. `ssh myhost` typed in a Tabby local shell).
import * as fs from 'fs'
import * as path from 'path'
import { execFile } from 'child_process'
import { log } from './log'
import type { ChildProcessInfo, PluginTab, SshTarget } from './types'

const SSH_ARG_FLAGS = new Set('BbcDEeFIiJLlmOopQRSWw'.split('')) // short ssh options that take a value
const SSH_DROP_FLAGS = new Set('tTNfnvqVGM'.split(''))           // tty / background / verbosity / control flags we must not forward

export function tokenizeCommandLine (s: string): string[] {
    const out: string[] = []
    let cur = ''
    let q: string | null = null
    let has = false
    for (const ch of String(s)) {
        if (q) { if (ch === q) { q = null } else { cur += ch } continue }
        if (ch === '"' || ch === "'") { q = ch; has = true; continue }
        if (/\s/.test(ch)) { if (cur || has) { out.push(cur); cur = ''; has = false } continue }
        cur += ch
    }
    if (cur || has) { out.push(cur) }
    return out
}

/** tokens = ['ssh', ...args] -> { prefix: forwardable ssh options, dest } or null. The remote command (if any) is dropped. */
export function parseSshCommand (tokens: string[]): SshTarget | null {
    const prefix: string[] = []
    let i = 1
    while (i < tokens.length) {
        const t = tokens[i]
        if (t === '--') { i++; break }
        if (t[0] !== '-' || t.length === 1) { break }
        for (let j = 1; j < t.length; j++) {
            const ch = t[j]
            if (SSH_ARG_FLAGS.has(ch)) {
                const attached = t.slice(j + 1)
                const val = attached || tokens[i + 1]
                if (val === undefined) { return null }
                prefix.push('-' + ch, val)
                if (!attached) { i++ }
                break
            }
            if (!SSH_DROP_FLAGS.has(ch)) { prefix.push('-' + ch) }
        }
        i++
    }
    const dest = tokens[i]
    return dest ? { prefix, dest } : null
}

function execFileP (file: string, args: string[], opts?: { timeout?: number }): Promise<string> {
    return new Promise((resolve, reject) => execFile(file, args, { timeout: 4000, windowsHide: true, encoding: 'utf8', ...opts }, (e, so) => e ? reject(e) : resolve(so)))
}

/** Full command line of a process (Tabby only gives the name + pid on macOS/Windows). */
async function commandLineOf (pid: number | string): Promise<string> {
    const n = Number(pid)
    if (process.platform === 'win32') {
        return (await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${n}').CommandLine`])).trim()
    }
    return (await execFileP('ps', ['-ww', '-o', 'args=', '-p', String(n)])).trim()
}

/** SSH_AUTH_SOCK of a running process (the GUI app may not have the agent socket that the user's shell exported). */
async function agentSockOf (pid: number | string): Promise<string | null> {
    try {
        const n = Number(pid)
        if (process.platform === 'linux') {
            const env = fs.readFileSync(`/proc/${n}/environ`, 'utf8').split('\0')
            const hit = env.find(e => e.startsWith('SSH_AUTH_SOCK='))
            return hit ? hit.slice('SSH_AUTH_SOCK='.length) : null
        }
        if (process.platform === 'darwin') {
            const out = await execFileP('ps', ['-ww', '-E', '-o', 'command=', '-p', String(n)])
            const m = /(?:^|\s)SSH_AUTH_SOCK=(\S+)/.exec(out)
            return m ? m[1] : null
        }
    } catch { /* best effort */ }
    return null
}

export interface LocalSshDeps {
    commandLineOf: (pid: number) => Promise<string>
    agentSockOf?: (pid: number) => Promise<string | null>
}

/**
 * findLocalSsh for tagging folder reports, which happens at every prompt: the command line of each
 * ssh process is read once (it never changes) and kept while that process runs, and the agent socket
 * is not looked up (only the destination is needed). One per tab.
 */
export function cachedSshLookup (deps: Pick<LocalSshDeps, 'commandLineOf'> = { commandLineOf }): (tab: PluginTab) => Promise<SshTarget | null> {
    const lines = new Map<number, Promise<string>>()
    return async tab => {
        const asked = new Set<number>()
        const result = await findLocalSsh(tab, {
            commandLineOf: pid => {
                asked.add(pid)
                let line = lines.get(pid)
                if (!line) {
                    line = deps.commandLineOf(pid)
                    lines.set(pid, line)
                    line.catch(() => lines.delete(pid))
                }
                return line
            },
            agentSockOf: async () => null,
        })
        // findLocalSsh asks about every ssh process up to the one it uses: a pid it did not ask
        // about has ended, or another ssh came first; either way it is read again when needed.
        for (const pid of lines.keys()) { if (!asked.has(pid)) { lines.delete(pid) } }
        return result
    }
}

/** The `ssh` the local shell of this tab is currently running, as { prefix, dest }, or null. */
export async function findLocalSsh (tab: PluginTab, deps: LocalSshDeps = { commandLineOf, agentSockOf }): Promise<SshTarget | null> {
    let procs: ChildProcessInfo[] = []
    try { procs = (await tab.session?.getChildProcesses?.()) || [] } catch (e) { log('getChildProcesses failed: ' + e); return null }
    for (const p of procs) {
        const exe = path.basename(String(p.command || '')).replace(/\.exe$/i, '')
        if (exe !== 'ssh') { continue }
        let tokens: string[]
        if (Array.isArray(p.arguments) && p.arguments.length) { tokens = [p.command as string, ...p.arguments] } else {
            try { tokens = tokenizeCommandLine(await deps.commandLineOf(p.pid)) } catch (e) { log('cannot read the ssh command line: ' + e); continue }
        }
        const parsed = parseSshCommand(tokens)
        if (parsed) {
            if (!process.env.SSH_AUTH_SOCK || process.platform === 'darwin') {
                const sock = await (deps.agentSockOf || agentSockOf)(p.pid)
                if (sock) { parsed.agentSock = sock }
            }
            return parsed
        }
    }
    return null
}
