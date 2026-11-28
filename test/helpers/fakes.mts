// Test doubles for Tabby, Electron's clipboard, SSH channels and the DOM.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import type {
    ChildProcessInfo, ClipboardLike, NotificationKind, Observer, PluginTab, SshChannel, SshConnection, Unsubscribable,
} from '../../src/types.ts'

type ObserverObject<T> = { next?: (value: T) => void, complete?: (value?: undefined) => void }

/** Minimal RxJS-like subject: subscribe(fn | { next, complete }) -> { unsubscribe }. */
export class Subject<T = unknown> {
    observers = new Set<ObserverObject<T>>()
    subscribe (observer?: Observer<T>): Unsubscribable {
        const o: ObserverObject<T> = typeof observer === 'function' ? { next: observer } : (observer || {})
        this.observers.add(o)
        return { unsubscribe: () => { this.observers.delete(o) } }
    }
    next (value: T): void { for (const o of [...this.observers]) { o.next?.(value) } }
    complete (): void {
        const all = [...this.observers]
        this.observers.clear()
        for (const o of all) { o.complete?.() }
    }
    get observerCount (): number { return this.observers.size }
}

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface FakeClipboardOptions {
    formats?: Record<string, string | Buffer>
    text?: string
    image?: Buffer | null
    throws?: boolean
}

/**
 * Electron clipboard double. `formats` maps a clipboard format to its raw content
 * (string or Buffer). `read()` returns strings, `readBuffer()` returns Uint8Array
 * (as Electron's renderer does), missing formats read as empty.
 */
export class FakeClipboard implements ClipboardLike {
    formats: Record<string, string | Buffer>
    text: string
    image: Buffer | null
    throws: boolean

    constructor ({ formats = {}, text = '', image = null, throws = false }: FakeClipboardOptions = {}) {
        this.formats = formats
        this.text = text
        this.image = image
        this.throws = throws
    }

    /** Clipboard as left by copying `paths` in a file manager, readable on every platform. */
    static withFiles (paths: string[], extra: FakeClipboardOptions = {}): FakeClipboard {
        return new FakeClipboard({
            ...extra,
            formats: {
                NSFilenamesPboardType: `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><array>${paths.map(p => `<string>${xmlEscape(p)}</string>`).join('')}</array></plist>`,
                'text/uri-list': paths.map(p => pathToFileURL(p).href).join('\r\n'),
                FileNameW: Buffer.from(paths[0] + '\0', 'ucs2'),
                ...(extra.formats || {}),
            },
        })
    }

    check (): void { if (this.throws) { throw new Error('clipboard unavailable') } }
    read (fmt: string): string {
        this.check()
        const v = this.formats[fmt]
        return v === undefined ? '' : Buffer.isBuffer(v) ? v.toString() : v
    }
    readBuffer (fmt: string): Uint8Array {
        this.check()
        const v = this.formats[fmt]
        const b = v === undefined ? Buffer.alloc(0) : Buffer.isBuffer(v) ? v : Buffer.from(v, 'utf8')
        return new Uint8Array(b)
    }
    readText (): string { this.check(); return this.text }
    readImage (): { isEmpty: () => boolean, toPNG: () => Buffer } {
        this.check()
        const bytes = this.image
        return { isEmpty: () => !bytes || bytes.length === 0, toPNG: () => Buffer.from(bytes || []) }
    }
    availableFormats (): string[] {
        this.check()
        const f = Object.keys(this.formats)
        if (this.text) { f.push('text/plain') }
        if (this.image && this.image.length) { f.push('image/png') }
        return f
    }
}

/**
 * What a scripted channel does after EOF: emit this output, then close (unless close === false).
 * With exitOnExec, it does so right after the exec request, before reading anything (like a host
 * without tar); writes after that are refused, as a closed SSH channel would.
 */
export interface ScriptedHost { stdout?: string, stderr?: string, close?: boolean, exitOnExec?: boolean }

/**
 * Builtin-SSH connection double (`tab.sshSession.ssh`).
 * behaviour 'sh': each exec runs for real in a local `sh`.
 * behaviour ScriptedHost: canned output, no process.
 */
export class FakeSshConnection implements SshConnection {
    behaviour: 'sh' | ScriptedHost
    channels: FakeChannel[] = []
    constructor (behaviour: 'sh' | ScriptedHost = 'sh') { this.behaviour = behaviour }
    async openSessionChannel (): Promise<{ id: number }> { return { id: this.channels.length } }
    async activateChannel (): Promise<FakeChannel> {
        const ch = new FakeChannel(this.behaviour)
        this.channels.push(ch)
        return ch
    }
}

export class FakeChannel implements SshChannel {
    behaviour: 'sh' | ScriptedHost
    data$ = new Subject<Uint8Array>()
    /** Like Tabby's russh channels: stderr arrives as [extended data type, bytes] (1 = stderr). */
    extendedData$ = new Subject<Uint8Array | [number, Uint8Array]>()
    closed$ = new Subject<unknown>()
    eof$ = new Subject<unknown>()
    execs: string[] = []
    writes: Buffer[] = []
    eofCalled = false
    closed = false
    child?: ChildProcessWithoutNullStreams

    constructor (behaviour: 'sh' | ScriptedHost) { this.behaviour = behaviour }

    private respond (b: ScriptedHost): void {
        setImmediate(() => {
            if (b.stdout) { this.data$.next(new Uint8Array(Buffer.from(b.stdout))) }
            if (b.stderr) { this.extendedData$.next([1, new Uint8Array(Buffer.from(b.stderr))]) }
            if (b.close !== false) { this.closed = true; this.closed$.next(undefined); this.closed$.complete() }
        })
    }

    async requestExec (cmd: string): Promise<void> {
        this.execs.push(cmd)
        if (this.behaviour !== 'sh') { if (this.behaviour.exitOnExec) { this.respond(this.behaviour) } return }
        const child = spawn('sh', ['-c', cmd], { stdio: 'pipe' })
        this.child = child
        child.stdout.on('data', (d: Buffer) => this.data$.next(new Uint8Array(d)))
        child.stderr.on('data', (d: Buffer) => this.extendedData$.next([1, new Uint8Array(d)]))
        child.stdin.on('error', () => {}) // EPIPE when the script exits before reading everything
        child.on('close', () => { this.closed = true; this.closed$.next(undefined); this.closed$.complete() })
    }
    async write (chunk: Uint8Array): Promise<void> {
        if (this.closed) { throw new Error('channel closed') }
        const buf = Buffer.from(chunk)
        this.writes.push(buf)
        const child = this.child
        if (this.behaviour === 'sh' && child) {
            await new Promise<void>((resolve, reject) => child.stdin.write(buf, e => e ? reject(e) : resolve()))
        } else {
            await new Promise(resolve => setImmediate(resolve)) // a real channel write waits for the network
        }
    }
    async eof (): Promise<void> {
        this.eofCalled = true
        const b = this.behaviour
        if (b === 'sh') { this.child?.stdin.end(); return }
        if (!b.exitOnExec) { this.respond(b) }
    }
}

export interface FakeTabOptions {
    ssh?: SshConnection
    sshSession?: PluginTab['sshSession']
    bracketed?: boolean
    childProcesses?: ChildProcessInfo[]
}

export interface FakeSession {
    middleware: unknown[]
    getChildProcesses?: () => Promise<ChildProcessInfo[]>
}

/** A Tabby terminal tab. Pass `ssh` for a builtin SSH tab, `childProcesses` for a local tab. */
export class FakeTab implements PluginTab {
    notes: { kind: NotificationKind, msg: string }[] = []
    notifications: Record<NotificationKind, (msg: string) => void>
    inputs: string[] = []
    pasteCalls = 0
    textarea = { tagName: 'TEXTAREA', className: 'xterm-helper-textarea' }
    frontend?: { supportsBracketedPaste: () => boolean, xterm: { textarea: unknown } }
    destroyed$ = new Subject<unknown>()
    sessionChanged$ = new Subject<unknown>()
    session?: FakeSession
    sshSession?: PluginTab['sshSession']
    paste: () => Promise<unknown>

    constructor ({ ssh, sshSession, bracketed = false, childProcesses = [] }: FakeTabOptions = {}) {
        const note = (kind: NotificationKind) => (msg: string) => { this.notes.push({ kind, msg }) }
        this.notifications = { error: note('error'), notice: note('notice'), info: note('info') }
        this.frontend = { supportsBracketedPaste: () => bracketed, xterm: { textarea: this.textarea } }
        this.session = { middleware: [], getChildProcesses: async () => childProcesses }
        if (sshSession !== undefined) { this.sshSession = sshSession } else if (ssh !== undefined) { this.sshSession = { ssh } }
        // An own property (not a prototype method) so the plugin can replace it, as it does on Tabby tabs.
        this.paste = async () => { this.pasteCalls++ }
    }
    sendInput (buf: Buffer): void { this.inputs.push(Buffer.from(buf).toString()) }
    notesOf (kind: NotificationKind): string[] { return this.notes.filter(n => n.kind === kind).map(n => n.msg) }
}

/** Partial tab objects for functions that only look at a few members. */
export const asTab = (x: object): PluginTab => x as PluginTab

export interface FakeEvent {
    type: string
    target: unknown
    defaultPrevented: boolean
    propagationStopped: boolean
    preventDefault: () => void
    stopImmediatePropagation: () => void
}

/** document double: capture-phase listeners only, dispatch() runs them in order. */
export class FakeDocument {
    listeners: { type: string, fn: (ev: FakeEvent) => void }[] = []
    addEventListener (type: string, fn: (ev: FakeEvent) => void): void { this.listeners.push({ type, fn }) }
    removeEventListener (type: string, fn: (ev: FakeEvent) => void): void {
        const i = this.listeners.findIndex(l => l.type === type && l.fn === fn)
        if (i >= 0) { this.listeners.splice(i, 1) }
    }
    count (type: string): number { return this.listeners.filter(l => l.type === type).length }
    dispatch (type: string, target: unknown): FakeEvent {
        const ev: FakeEvent = {
            type,
            target,
            defaultPrevented: false,
            propagationStopped: false,
            preventDefault () { this.defaultPrevented = true },
            stopImmediatePropagation () { this.propagationStopped = true },
        }
        for (const l of [...this.listeners]) {
            if (l.type !== type) { continue }
            l.fn(ev)
            if (ev.propagationStopped) { break }
        }
        return ev
    }
}

export function tempDir (prefix = 'clip-test-'): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

/** Resolve once `cond()` is true, checking on every turn of the event loop. */
export async function waitFor (cond: () => boolean, { timeoutMs = 5000 } = {}): Promise<void> {
    const start = Date.now()
    while (!cond()) {
        if (Date.now() - start > timeoutMs) { throw new Error('waitFor: condition not met') }
        await new Promise(resolve => setImmediate(resolve))
    }
}

export const tick = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
