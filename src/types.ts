// Structural types for the parts of Tabby / Electron this plugin touches.
// Tabby's own typings do not describe these duck-typed members (sshSession, notifications,
// getChildProcesses, ...), so the plugin declares exactly what it relies on.
import type { Readable } from 'stream'

declare global {
    /** The `version` in package.json, replaced by webpack's DefinePlugin at build time. */
    const __PLUGIN_VERSION__: string
}

export interface Unsubscribable { unsubscribe?: () => void }

export type Observer<T> = ((value: T) => void) | { next?: (value: T) => void, complete?: (value?: undefined) => void }

export interface Subscribable<T> {
    subscribe: (observer: Observer<T>) => Unsubscribable
}

/** Electron's clipboard, as far as this plugin uses it. */
export interface ClipboardLike {
    read: (format: string) => string
    readBuffer: (format: string) => Uint8Array
    readText: () => string
    readImage: () => { isEmpty: () => boolean, toPNG: () => Buffer }
    availableFormats: () => string[]
}

/**
 * Something to paste: a copied file or folder, image pixels (sent as clipboard.png), or content
 * without a local path (a dropped browser image): `size` is checked against the limits before
 * `read()` loads it, `type` is its media type (names it when `name` is empty).
 */
export type ClipItem =
    | { kind: 'path', path: string }
    | { kind: 'pixels', png: () => Buffer }
    | { kind: 'blob', name: string, type?: string, size: number, read: () => Promise<Uint8Array> }

/** One paste, packed as a tar stream. `open()` starts packing; `bytes` estimates its size (for timeouts). */
export interface Archive {
    bytes: number
    open: () => Readable
}

export interface SshChannel {
    data$: Subscribable<Uint8Array>
    /** stderr. Tabby's russh-based SSH emits `[type, data]`; plain bytes are accepted too. */
    extendedData$: Subscribable<Uint8Array | [number, Uint8Array]>
    closed$: Subscribable<unknown>
    eof$: Subscribable<unknown>
    requestExec: (command: string) => Promise<unknown>
    write: (data: Uint8Array) => Promise<unknown>
    eof: () => Promise<unknown>
    close: () => Promise<unknown>
}

/** Tabby's SSH client (`tab.sshSession.ssh`). */
export interface SshConnection {
    openSessionChannel: () => Promise<unknown>
    activateChannel: (channel: unknown) => Promise<SshChannel>
}

/** Options and destination of the user's `ssh`, to start a second one with. */
export interface SshTarget {
    prefix: string[]
    dest: string
    agentSock?: string
}

/** Where one upload goes and how old paste folders the host's cleanup removes. */
export interface UploadOptions {
    /** The terminal's current folder to copy the items into, or '' for a new paste folder in the upload folder. */
    target: string
    /** Paste folders at least this many days old are removed; 0 removes none. */
    cleanupDays: number
}

/** The host's reply to one upload. */
export interface UploadReply {
    /** Absolute path of the folder holding the items: the new paste folder, or the terminal's current folder. */
    folder: string
    /** Set when the terminal's current folder was asked for but the items went to the upload folder. */
    fallback?: 'missing' | 'unwritable'
    /** Terminal's current folder: the final name of each item, by its name in the archive (Unicode NFC). */
    finals: Map<string, string>
}

export interface Transport {
    kind: 'tabby-ssh' | 'system-ssh'
    target?: SshTarget
    /** Sends the archive and resolves with the host's reply. */
    upload: (archive: Archive, options: UploadOptions) => Promise<UploadReply>
}

export interface ChildProcessInfo {
    command?: string
    pid: number
    arguments?: string[]
}

export type NotificationKind = 'error' | 'notice' | 'info'

/** A Tabby terminal tab, as far as this plugin uses it. */
export interface PluginTab {
    notifications?: Partial<Record<NotificationKind, (msg: string) => void>>
    sshSession?: { ssh?: SshConnection | null } | null
    session?: {
        middleware?: { unshift: (middleware: unknown) => void }
        getChildProcesses?: () => Promise<ChildProcessInfo[]>
        /** The folder Tabby's own OSC processor read from the output ("~" expanded locally), once it read one. */
        reportedCWD?: string | null
        /** Whether getWorkingDirectory() can answer (tomux: while its tmux connection is live). */
        supportsWorkingDirectory?: () => boolean
        /** The folder Tabby (or the plugin that made the session, such as tomux) knows for the tab. */
        getWorkingDirectory?: () => Promise<string | null>
    } | null
    frontend?: {
        supportsBracketedPaste?: () => boolean
        xterm?: { textarea?: unknown }
    } | null
    paste?: () => Promise<unknown>
    /** The element Tabby attaches the terminal to (and listens for drops on). */
    content?: { nativeElement?: HTMLElement } | null
    /** The tab's profile; for SSH tabs `options.host` names the host. */
    profile?: { options?: { host?: string } } | null
    sendInput: (data: Buffer) => void
    destroyed$?: Subscribable<unknown>
    sessionChanged$?: Subscribable<unknown>
    __dropNPasteHooked?: boolean
    __dropNPasteOriginalPaste?: () => Promise<unknown>
    __dropNPasteDom?: boolean
    __dropNPasteDrop?: boolean
}
