// The terminal's current folder: the folder the shell on the server last reported in the terminal
// output, tracked per tab (or, with none, what tomux or tmux on the server gives), and the
// destination of a paste or drop that follows from it.
//
// Three sequences are understood, each ended by BEL or by ESC \:
//   ESC ] 1337 ; CurrentDir=<folder>        (the line Tabby's wiki adds to PS1), taken as written;
//   ESC ] 1337 ; RemoteHost=<user>@<host>    names the machine of the CurrentDir that follows (iTerm2's
//                                            form, also sent by the plugin's former shell function);
//   ESC ] 7 ; file://<hostname>/<path>      (fish, VTE setups), the folder being /<path> %-decoded.
// DropNPasteMiddleware feeds every chunk of session output here before Tabby's own OSC processor
// sees it (it is first on the stack) and passes the chunk on unchanged.
//
// A switch to the alternate screen (CSI ? 1049 h, 1047 or 47) makes the folder unknown in every
// tab: the program now on screen (tmux, vim, less, …) may be somewhere else, and inside tmux the
// shell's reports never reach the terminal, so the folder from before tmux started would otherwise
// be kept. The next report counts as usual. Leaving the alternate screen brings nothing back: the
// prompt drawn after the program exits reports again.
//
// In a local tab a report alone does not say which machine it came from (the local shell, or the
// remote one behind `ssh`). So each report is tagged with the `ssh` destination running when it
// arrived (cachedSshLookup: a prompt only reaches the terminal once `ssh` has connected), and is used
// only for uploads over an `ssh` to that same destination. The local shell draws its own prompt only
// after it has reaped `ssh`, so its reports find no `ssh` and are never used: Tabby's wiki line,
// which names no machine, can then be in both the local and the remote startup files. A report that
// names this computer is dropped at once, however its prompt and `ssh`'s exit interleave. Built-in
// SSH tabs (tomux tabs too) need none of this: their output comes from the server.
//
// With no report, an upload over the tab's own SSH connection asks two more sources, in this order.
// Tabby's own session.getWorkingDirectory(): tomux answers it with tmux's pane folder (tomux's
// control mode leaves no way for the line to report). Then tmux on the server (tmuxFolder.ts), over
// that connection: the pane on screen in the tab's own tmux client, so plain tmux needs no setup at
// all. A known report costs nothing extra, and inside tmux the alternate screen has already made the
// folder from before tmux unknown, so the query runs. Neither is ever asked in a local tab: Tabby
// answers with the local shell's folder, and the upload goes over a second `ssh` connection, under
// which the tab's tmux client cannot be found. A "~" folder is kept as reported and resolved by the
// host script against the server's $HOME.
import * as os from 'os'
import { cachedSshLookup } from './localSsh'
import { currentSettings } from './settings'
import { tmuxFolder } from './tmuxFolder'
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
const CSI_START = 0x5b // '['
const ST_END = 0x5c // '\'
const CAN = 0x18
const SUB = 0x1a

// An unfinished CSI sequence longer than this is dropped: a mode switch is a few bytes.
const MAX_CSI_BYTES = 64

/** The DEC private modes that switch to the alternate screen (47, 1047 and 1049, set with `CSI ? … h`). */
const ALT_SCREEN_MODES = new Set([47, 1047, 1049])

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

/** Whether the bytes between `CSI` and a final `h` (`?1;1049`, …) set a mode that switches to the alternate screen. */
function setsAltScreen (params: number[]): boolean {
    if (params[0] !== 0x3f) { return false } // '?': DEC private modes
    const text = Buffer.from(params.slice(1)).toString('latin1')
    return /^[0-9;]*$/.test(text) && text.split(';').some(p => p !== '' && ALT_SCREEN_MODES.has(Number(p)))
}

/**
 * Finds folder reports in a byte stream fed in chunks of any size: a sequence split across chunks is
 * still recognised. Calls onReport for each usable report, and onAltScreen for each switch to the
 * alternate screen, in output order. A RemoteHost names the machine of the next CurrentDir only: it
 * is forgotten once a report (usable or not) follows.
 */
export class FolderReportParser {
    private state: 'text' | 'esc' | 'osc' | 'osc-esc' | 'csi' = 'text'
    private payload: number[] = []
    private overflow = false
    private host: string | null = null
    private onReport: (report: FolderReport) => void
    private onAltScreen: () => void
    constructor (onReport: (report: FolderReport) => void, onAltScreen: () => void = () => {}) {
        this.onReport = onReport
        this.onAltScreen = onAltScreen
    }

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
                    this.afterEsc(b)
                    break
                case 'osc':
                    if (b === BEL) { this.endOsc() } else if (b === ESC) { this.state = 'osc-esc' } else { this.collect(b) }
                    break
                case 'osc-esc':
                    // ESC \ ends the sequence; ESC followed by anything else cancels it and starts a new escape.
                    if (b === ST_END) { this.endOsc() } else { this.afterEsc(b) }
                    break
                case 'csi':
                    // Parameter and intermediate bytes, then a final byte. ESC, CAN and SUB cancel the
                    // sequence; other control characters inside it are executed by the terminal and skipped.
                    if (b >= 0x40 && b <= 0x7e) { this.endCsi(b) } else if (b === ESC) { this.state = 'esc' } else if (b === CAN || b === SUB) { this.state = 'text' } else if (b >= 0x20) { this.collectCsi(b) }
                    break
            }
        }
    }

    /** The byte after an ESC: an OSC or a CSI starts, ESC starts again, anything else ends the escape. */
    private afterEsc (b: number): void {
        if (b === OSC_START) { this.startOsc() } else if (b === CSI_START) { this.state = 'csi'; this.payload = []; this.overflow = false } else if (b !== ESC) { this.state = 'text' } else { this.state = 'esc' }
    }
    private collectCsi (b: number): void {
        if (this.overflow) { return }
        if (this.payload.length >= MAX_CSI_BYTES) { this.overflow = true; this.payload = []; return }
        this.payload.push(b)
    }
    private endCsi (final: number): void {
        this.state = 'text'
        const params = this.overflow ? null : this.payload
        this.payload = []
        this.overflow = false
        if (params && final === 0x68 && setsAltScreen(params)) { this.onAltScreen() } // 'h'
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

/** The latest report of one session (null once the alternate screen came after it), with the `ssh` destination it came through (local tabs only). */
interface FolderState {
    folder: string | null
    /** Local tabs: the destination of the `ssh` running when the report arrived, null when none ran. */
    dest: string | null
    /** Local tabs: the report waiting for its `ssh` lookup, and that lookup while it runs. */
    queued: string | null
    lookup: Promise<void> | null
    /** Counts reports and alternate-screen switches, so a lookup's result is kept only when neither came after it. */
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
    private parser = new FolderReportParser(report => this.report(report), () => this.altScreen())
    private tab: PluginTab
    private lookupSsh: (tab: PluginTab) => Promise<SshTarget | null>

    constructor (tab: PluginTab, lookupSsh: (tab: PluginTab) => Promise<SshTarget | null> = cachedSshLookup()) {
        this.tab = tab
        this.lookupSsh = lookupSsh
        states.set(tab, this.state)
    }

    /** One chunk of session output. */
    feed (data: Uint8Array): void { this.parser.feed(data) }

    /**
     * The alternate screen (tmux, vim, less, …): the folder reported before it no longer says where
     * the program on screen is, so it is forgotten until the next report. In a local tab a lookup
     * still running for an earlier report is discarded too.
     */
    private altScreen (): void {
        const s = this.state
        s.folder = null
        if (this.tab.sshSession) { return }
        s.dest = null
        s.queued = null
        s.seq++
    }

    private report ({ folder, host }: FolderReport): void {
        const s = this.state
        if (this.tab.sshSession) { s.folder = folder; return }
        s.seq++
        // Local tab: a report naming this computer is the local shell's. Feature not in use: no
        // process lookup on every prompt. Either way the folder becomes unknown (any earlier tag is
        // stale now) until a prompt from the server, with it turned on.
        if ((host !== null && isThisComputer(host)) || !inUse()) { s.folder = null; s.dest = null; s.queued = null; return }
        // Tag the report (naming another machine, or none) with the running ssh: a report the local
        // shell made itself finds none, and is never used. One lookup at a time; the latest report wins.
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
 * since the session started (or since the alternate screen), or (local tabs) the latest report came
 * through another `ssh`, or none. Over the tab's own SSH connection, with no report, Tabby's own
 * answer for the tab is used (tomux), and then the tab's own tmux client on the server.
 */
export async function folderFor (tab: PluginTab, transport: Transport): Promise<string | null> {
    const s = states.get(tab)
    if (s) { while (s.lookup) { await s.lookup } } // the latest report's tag
    if (transport.kind === 'tabby-ssh') { return s?.folder ?? await tabWorkingDirectory(tab) ?? await ownTmuxFolder(tab) }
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

/** The folder of the pane on screen in the tab's own tmux client (tmuxFolder.ts). Only over a built-in SSH tab's own connection: never in a local tab. */
async function ownTmuxFolder (tab: PluginTab): Promise<string | null> {
    const ssh = tab.sshSession?.ssh
    return ssh && typeof ssh.openSessionChannel === 'function' ? tmuxFolder(ssh) : null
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
