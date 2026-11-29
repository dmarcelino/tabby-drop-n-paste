// The terminal's current folder: the folder the shell on the server last reported in the terminal
// output, tracked per tab, and the destination of a paste or drop that follows from it.
//
// Three sequences are understood, each ended by BEL or by ESC \:
//   ESC ] 1337 ; RemoteHost=<user>@<host>    names the machine of the report that follows (iTerm2's
//                                            form; the line on the settings page sends it);
//   ESC ] 1337 ; CurrentDir=<folder>        (also the line Tabby's wiki adds to PS1), taken as written;
//   ESC ] 7 ; file://<hostname>/<path>      (fish, VTE setups), the folder being /<path> %-decoded.
// DropNPasteMiddleware feeds every chunk of session output here before Tabby's own OSC processor
// sees it (it is first on the stack) and passes the chunk on unchanged.
//
// In a local tab a report alone does not say which machine it came from (the local shell, or the
// remote one behind `ssh`). So a report there counts only when it names a machine other than this
// computer (RemoteHost just before CurrentDir, or the hostname in OSC 7): the local shell's own
// reports are never used, however its prompt and `ssh`'s exit interleave. Each report kept is also
// tagged with the `ssh` destination running at that moment (cachedSshLookup: a prompt only reaches
// the terminal once `ssh` has connected), and is used only for uploads over an `ssh` to that same
// destination. Built-in SSH tabs (tomux tabs too) need neither: their output comes from the server.
//
// Tabby's own session.getWorkingDirectory() is asked only when no report came and the upload goes
// over the tab's own SSH connection: tomux answers it with tmux's pane folder (tomux's control mode
// leaves no way for the line to report). It is never asked in a local tab, where Tabby answers with
// the local shell's folder. A "~" folder is kept as reported and resolved by the host script against
// the server's $HOME.
import * as os from 'os'
import { cachedSshLookup } from './localSsh'
import { currentSettings } from './settings'
import type { PluginTab, SshTarget, Transport } from './types'

/** Longest folder accepted, in characters. */
export const MAX_FOLDER_LENGTH = 4096

/** Longest host name accepted, in characters. */
const MAX_HOST_LENGTH = 255

/** How long Tabby's own answer (tomux: a tmux query) is waited for, in milliseconds. */
const WORKING_DIRECTORY_TIMEOUT_MS = 2000

// An unfinished sequence longer than this is dropped. Room for MAX_FOLDER_LENGTH characters of
// 4 UTF-8 bytes each, %-encoded (3 bytes per byte) in OSC 7, plus the prefix and a hostname.
const MAX_SEQUENCE_BYTES = MAX_FOLDER_LENGTH * 12 + 512

const ESC = 0x1b
const BEL = 0x07
const OSC_START = 0x5d // ']'
const ST_END = 0x5c // '\'

const CURRENT_DIR = Buffer.from('1337;CurrentDir=')
const REMOTE_HOST = Buffer.from('1337;RemoteHost=')
const OSC7 = Buffer.from('7;file://')

const utf8 = new TextDecoder('utf-8', { fatal: true })
const decode = (bytes: Uint8Array): string | null => { try { return utf8.decode(bytes) } catch { return null } }

/** The folder when it is usable: absolute, "~" or "~/..."; no control character or backslash; at most MAX_FOLDER_LENGTH characters. */
export function usableFolder (folder: string | null): string | null {
    if (!folder) { return null }
    if (!(folder.startsWith('/') || folder === '~' || folder.startsWith('~/'))) { return null }
    if (/[\u0000-\u001f\u007f-\u009f\\]/.test(folder)) { return null }
    if (Array.from(folder).length > MAX_FOLDER_LENGTH) { return null }
    return folder
}

/** `/<path>` of an OSC 7 `file://<host>/<path>` payload (after `7;file://`), %-decoded; null when invalid. */
function osc7Folder (rest: Buffer): string | null {
    const slash = rest.indexOf(0x2f)
    if (slash < 0) { return null }
    const bytes: number[] = []
    for (let i = slash; i < rest.length; i++) {
        const b = rest[i]
        if (b !== 0x25) { bytes.push(b); continue } // '%'
        const hex = rest.subarray(i + 1, i + 3).toString('latin1')
        if (!/^[0-9A-Fa-f]{2}$/.test(hex)) { return null }
        bytes.push(parseInt(hex, 16))
        i += 2
    }
    return decode(Uint8Array.from(bytes))
}

/** The host when it is usable: not empty, no control character, whitespace or slash, at most MAX_HOST_LENGTH characters. */
function usableHost (host: string | null): string | null {
    if (!host || host.length > MAX_HOST_LENGTH || /[\u0000-\u0020\u007f-\u009f/\\]/.test(host)) { return null }
    return host
}

/** The host of a RemoteHost payload (`<user>@<host>`, or just `<host>`): the part after the last '@'. */
function remoteHost (rest: Buffer): string | null {
    const text = decode(rest)
    return text === null ? null : usableHost(text.slice(text.lastIndexOf('@') + 1))
}

/** One report: the folder, and the machine it names (null when it names none). */
export interface FolderReport { folder: string, host: string | null }

/** What one OSC payload (between `ESC ]` and its terminator) says, or null (another OSC). Unusable values are null. */
type Said =
    | { kind: 'current-dir', folder: string | null }
    | { kind: 'osc7', folder: string | null, host: string | null }
    | { kind: 'remote-host', host: string | null }

function readPayload (payload: Buffer): Said | null {
    const after = (prefix: Buffer) => payload.subarray(0, prefix.length).equals(prefix) ? payload.subarray(prefix.length) : null
    let rest = after(CURRENT_DIR)
    if (rest) { return { kind: 'current-dir', folder: usableFolder(decode(rest)) } }
    rest = after(REMOTE_HOST)
    if (rest) { return { kind: 'remote-host', host: remoteHost(rest) } }
    rest = after(OSC7)
    if (rest) {
        const slash = rest.indexOf(0x2f)
        return { kind: 'osc7', folder: usableFolder(osc7Folder(rest)), host: slash < 0 ? null : usableHost(decode(rest.subarray(0, slash))) }
    }
    return null
}

/**
 * Finds folder reports in a byte stream fed in chunks of any size: a sequence split across chunks is
 * still recognised. Calls onReport for each usable report, in order. A RemoteHost names the machine
 * of the next CurrentDir only: it is forgotten once a report (usable or not) follows.
 */
export class FolderReportParser {
    private state: 'text' | 'esc' | 'osc' | 'osc-esc' = 'text'
    private payload: number[] = []
    private overflow = false
    private host: string | null = null
    private onReport: (report: FolderReport) => void
    constructor (onReport: (report: FolderReport) => void) { this.onReport = onReport }

    feed (data: Uint8Array): void {
        let i = 0
        while (i < data.length) {
            if (this.state === 'text') {
                // Plain output: jump to the next ESC (searched in native code, not byte by byte).
                const esc = data.indexOf(ESC, i)
                if (esc < 0) { return }
                this.state = 'esc'
                i = esc + 1
                continue
            }
            const b = data[i++]
            switch (this.state) {
                case 'esc':
                    if (b === OSC_START) { this.startOsc() } else if (b !== ESC) { this.state = 'text' }
                    break
                case 'osc':
                    if (b === BEL) { this.endOsc() } else if (b === ESC) { this.state = 'osc-esc' } else { this.collect(b) }
                    break
                case 'osc-esc':
                    // ESC \ ends the sequence; ESC followed by anything else cancels it and starts a new escape.
                    if (b === ST_END) { this.endOsc() } else if (b === OSC_START) { this.startOsc() } else { this.state = b === ESC ? 'esc' : 'text' }
                    break
            }
        }
    }

    private startOsc (): void { this.state = 'osc'; this.payload = []; this.overflow = false }
    private collect (b: number): void {
        if (this.overflow) { return }
        if (this.payload.length >= MAX_SEQUENCE_BYTES) { this.overflow = true; this.payload = []; return }
        this.payload.push(b)
    }
    private endOsc (): void {
        this.state = 'text'
        const payload = this.overflow ? null : Buffer.from(this.payload)
        this.payload = []
        this.overflow = false
        const said = payload && readPayload(payload)
        if (!said) { return }
        if (said.kind === 'remote-host') { this.host = said.host; return }
        const host = said.kind === 'current-dir' ? this.host : said.host
        this.host = null
        if (said.folder) { this.onReport({ folder: said.folder, host }) }
    }
}

/** The latest report of one session, with the `ssh` destination it came through (local tabs only). */
interface FolderState {
    folder: string | null
    /** Local tabs: the destination of the `ssh` running when the report arrived, null when none ran. */
    dest: string | null
    /** Local tabs: the report waiting for its `ssh` lookup, and that lookup while it runs. */
    queued: string | null
    lookup: Promise<void> | null
    /** Counts reports, so a lookup's result is kept only when no report came after it. */
    seq: number
}

/** Whether either setting sends files to the terminal's current folder. */
const inUse = (): boolean => { const s = currentSettings(); return s.pasteTarget === 'terminal-folder' || s.dropTarget === 'terminal-folder' }

const states = new WeakMap<PluginTab, FolderState>()

/** Whether `host` names this computer: its own name (with or without the domain) or localhost, in any case. */
export function isThisComputer (host: string): boolean {
    const first = (name: string) => name.toLowerCase().split('.')[0]
    const h = first(host)
    return h === 'localhost' || h === first(os.hostname())
}

/**
 * Tracks the folder reported in one session's output. A new tracker (one per session: see
 * DropNPasteMiddleware) replaces the tab's previous state, so the folder is forgotten when the
 * session is replaced and stays unknown until the new shell reports one.
 */
export class TerminalFolderTracker {
    private state: FolderState = { folder: null, dest: null, queued: null, lookup: null, seq: 0 }
    private parser = new FolderReportParser(report => this.report(report))
    private tab: PluginTab
    private lookupSsh: (tab: PluginTab) => Promise<SshTarget | null>

    constructor (tab: PluginTab, lookupSsh: (tab: PluginTab) => Promise<SshTarget | null> = cachedSshLookup()) {
        this.tab = tab
        this.lookupSsh = lookupSsh
        states.set(tab, this.state)
    }

    /** One chunk of session output. */
    feed (data: Uint8Array): void { this.parser.feed(data) }

    private report ({ folder, host }: FolderReport): void {
        const s = this.state
        if (this.tab.sshSession) { s.folder = folder; return }
        s.seq++
        // Local tab: a report naming no machine, or this computer, is the local shell's (or may be).
        // Feature not in use: no process lookup on every prompt. Either way the folder becomes
        // unknown (any earlier tag is stale now) until a prompt from the server, with it turned on.
        if (host === null || isThisComputer(host) || !inUse()) { s.folder = null; s.dest = null; s.queued = null; return }
        // Tag the report with the running ssh. One lookup at a time; the latest report wins.
        s.queued = folder
        if (s.lookup) { return }
        s.lookup = (async () => {
            while (s.queued !== null) {
                const next = s.queued
                const seq = s.seq
                s.queued = null
                const target = await this.lookupSsh(this.tab).catch(() => null)
                if (s.seq === seq) { s.folder = next; s.dest = target?.dest ?? null }
            }
            s.lookup = null
        })()
    }
}

/**
 * The terminal's current folder for an upload over `transport`, or null when unknown: no report
 * since the session started, or (local tabs) the latest report came through another `ssh`, or none.
 * Over the tab's own SSH connection, with no report, Tabby's own answer for the tab is used (tomux).
 */
export async function folderFor (tab: PluginTab, transport: Transport): Promise<string | null> {
    const s = states.get(tab)
    if (s) { while (s.lookup) { await s.lookup } } // the latest report's tag
    if (transport.kind === 'tabby-ssh') { return s?.folder ?? tabWorkingDirectory(tab) }
    if (!s || s.folder === null) { return null }
    return s.dest !== null && s.dest === transport.target?.dest ? s.folder : null
}

/**
 * Tabby's own answer for the tab's folder, when its session gives one within the timeout and it is
 * usable. Only for tabs with their own SSH connection: a local tab would answer with a local folder.
 * Not once Tabby has read a report itself (reportedCWD, set by Tabby's BaseSession): Tabby's own SSH
 * session answers with that report, a leading "~" replaced by this computer's home folder. tomux's
 * session answers from tmux and sets no reportedCWD unless a report passed through it, in which
 * case the plugin has normally read that report too.
 */
async function tabWorkingDirectory (tab: PluginTab): Promise<string | null> {
    const session = tab.session
    if (!tab.sshSession || session?.reportedCWD || !session?.getWorkingDirectory || !session.supportsWorkingDirectory?.()) { return null }
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), WORKING_DIRECTORY_TIMEOUT_MS) })
    try {
        const folder = await Promise.race([session.getWorkingDirectory().catch(() => null), timeout])
        return usableFolder(typeof folder === 'string' ? folder : null)
    } finally {
        clearTimeout(timer)
    }
}

/** Why files went to the upload folder although the terminal's current folder was chosen. */
export type FallbackReason = 'unknown' | 'missing' | 'unwritable'

/** Where one paste or drop goes. `fallback` is set when the terminal's current folder was chosen but is unknown. */
export type Destination =
    | { kind: 'upload-folder', fallback?: FallbackReason }
    | { kind: 'terminal-folder', folder: string }

/** Where a paste or drop over `transport` goes, from the settings and the tab's reported folder. */
export async function destinationFor (tab: PluginTab, transport: Transport, gesture: 'paste' | 'drop'): Promise<Destination> {
    const s = currentSettings()
    const target = gesture === 'paste' ? s.pasteTarget : s.dropTarget
    if (target !== 'terminal-folder') { return { kind: 'upload-folder' } }
    const folder = await folderFor(tab, transport)
    return folder === null ? { kind: 'upload-folder', fallback: 'unknown' } : { kind: 'terminal-folder', folder }
}
