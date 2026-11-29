// The terminal's current folder: the folder the shell on the server last reported in the terminal
// output, tracked per tab, and the destination of a paste or drop that follows from it.
//
// Two reports are understood, each ended by BEL or by ESC \:
//   ESC ] 1337 ; CurrentDir=<folder>        (the line Tabby's wiki adds to PS1), taken as written;
//   ESC ] 7 ; file://<hostname>/<path>      (fish, VTE setups), the folder being /<path> %-decoded.
// DropNPasteMiddleware feeds every chunk of session output here before Tabby's own OSC processor
// sees it (it is first on the stack) and passes the chunk on unchanged.
//
// Tabby's own session.getWorkingDirectory() is never used: in a local tab it falls back to the local
// shell's folder, and it expands "~" with the local home directory. A "~" folder is kept as reported
// and resolved by the host script against the server's $HOME.
//
// In a local tab a report alone does not say which machine it came from (the local shell, or the
// remote one behind `ssh`). So each report there is tagged with the `ssh` destination running at
// that moment (cachedSshLookup: a prompt only reaches the terminal once `ssh` has connected, and after
// `exit` the local shell's prompt comes once `ssh` is gone), and is used only for uploads over an
// `ssh` to that same destination. Built-in SSH tabs need no tag: their output comes from the server.
import { cachedSshLookup } from './localSsh'
import { currentSettings } from './settings'
import type { PluginTab, SshTarget, Transport } from './types'

/** Longest folder accepted, in characters. */
export const MAX_FOLDER_LENGTH = 4096

// An unfinished sequence longer than this is dropped. Room for MAX_FOLDER_LENGTH characters of
// 4 UTF-8 bytes each, %-encoded (3 bytes per byte) in OSC 7, plus the prefix and a hostname.
const MAX_SEQUENCE_BYTES = MAX_FOLDER_LENGTH * 12 + 512

const ESC = 0x1b
const BEL = 0x07
const OSC_START = 0x5d // ']'
const ST_END = 0x5c // '\'

const CURRENT_DIR = Buffer.from('1337;CurrentDir=')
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

/** The folder an OSC payload (between `ESC ]` and its terminator) reports, or null (another OSC, or unusable). */
export function reportedFolder (payload: Buffer): string | null {
    if (payload.subarray(0, CURRENT_DIR.length).equals(CURRENT_DIR)) { return usableFolder(decode(payload.subarray(CURRENT_DIR.length))) }
    if (payload.subarray(0, OSC7.length).equals(OSC7)) { return usableFolder(osc7Folder(payload.subarray(OSC7.length))) }
    return null
}

/**
 * Finds folder reports in a byte stream fed in chunks of any size: a sequence split across chunks is
 * still recognised. Calls onFolder(folder) for each usable report, in order.
 */
export class FolderReportParser {
    private state: 'text' | 'esc' | 'osc' | 'osc-esc' = 'text'
    private payload: number[] = []
    private overflow = false
    private onFolder: (folder: string) => void
    constructor (onFolder: (folder: string) => void) { this.onFolder = onFolder }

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
        const folder = payload && reportedFolder(payload)
        if (folder) { this.onFolder(folder) }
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

/**
 * Tracks the folder reported in one session's output. A new tracker (one per session: see
 * DropNPasteMiddleware) replaces the tab's previous state, so the folder is forgotten when the
 * session is replaced and stays unknown until the new shell reports one.
 */
export class TerminalFolderTracker {
    private state: FolderState = { folder: null, dest: null, queued: null, lookup: null, seq: 0 }
    private parser = new FolderReportParser(folder => this.report(folder))
    private tab: PluginTab
    private lookupSsh: (tab: PluginTab) => Promise<SshTarget | null>

    constructor (tab: PluginTab, lookupSsh: (tab: PluginTab) => Promise<SshTarget | null> = cachedSshLookup()) {
        this.tab = tab
        this.lookupSsh = lookupSsh
        states.set(tab, this.state)
    }

    /** One chunk of session output. */
    feed (data: Uint8Array): void { this.parser.feed(data) }

    private report (folder: string): void {
        const s = this.state
        if (this.tab.sshSession) { s.folder = folder; return }
        s.seq++
        // Local tab, feature not in use: no process lookup on every prompt. The folder becomes
        // unknown (any earlier tag is stale now) until a prompt after the setting is turned on.
        if (!inUse()) { s.folder = null; s.dest = null; s.queued = null; return }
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
 */
export async function folderFor (tab: PluginTab, transport: Transport): Promise<string | null> {
    const s = states.get(tab)
    if (!s) { return null }
    while (s.lookup) { await s.lookup } // the latest report's tag
    if (s.folder === null) { return null }
    if (transport.kind === 'tabby-ssh') { return s.folder }
    return s.dest !== null && s.dest === transport.target?.dest ? s.folder : null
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
