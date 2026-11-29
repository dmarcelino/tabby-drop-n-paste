// Test doubles for Tabby, Electron's clipboard, SSH channels and the DOM.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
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
 * `{TOKEN}` in stdout is replaced with the upload's token (the first argument of the script in the exec command).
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
    closeCalled = false
    closed = false
    token = ''
    child?: ChildProcessWithoutNullStreams

    constructor (behaviour: 'sh' | ScriptedHost) { this.behaviour = behaviour }

    private respond (b: ScriptedHost): void {
        setImmediate(() => {
            if (b.stdout) { this.data$.next(new Uint8Array(Buffer.from(b.stdout.replaceAll('{TOKEN}', this.token)))) }
            if (b.stderr) { this.extendedData$.next([1, new Uint8Array(Buffer.from(b.stderr))]) }
            if (b.close !== false) { this.closed = true; this.closed$.next(undefined); this.closed$.complete() }
        })
    }

    async requestExec (cmd: string): Promise<void> {
        this.execs.push(cmd)
        this.token = tokenOf(cmd) ?? ''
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
    /** Like russh: the client closes the channel; a channel not yet closed reports its close. */
    async close (): Promise<void> {
        this.closeCalled = true
        if (!this.closed) { this.closed = true; this.child?.stdin.destroy(); this.closed$.next(undefined); this.closed$.complete() }
    }
}

export interface FakeTabOptions {
    ssh?: SshConnection
    sshSession?: PluginTab['sshSession']
    bracketed?: boolean
    childProcesses?: ChildProcessInfo[]
    profile?: PluginTab['profile']
}

export interface FakeSession {
    middleware: unknown[]
    getChildProcesses?: () => Promise<ChildProcessInfo[]>
    supportsWorkingDirectory?: () => boolean
    getWorkingDirectory?: () => Promise<string | null>
}

/**
 * A Tabby terminal tab. Pass `ssh` for a builtin SSH tab, `childProcesses` for a local tab.
 * `content.nativeElement` is the terminal's host element; xterm's textarea is a child of it.
 */
export class FakeTab implements PluginTab {
    notes: { kind: NotificationKind, msg: string }[] = []
    notifications: Record<NotificationKind, (msg: string) => void>
    inputs: string[] = []
    pasteCalls = 0
    host = new FakeElement('DIV')
    textarea = new FakeElement('TEXTAREA')
    content: { nativeElement?: HTMLElement } | null = { nativeElement: this.host as unknown as HTMLElement }
    profile?: PluginTab['profile']
    frontend?: { supportsBracketedPaste: () => boolean, xterm: { textarea: unknown } }
    destroyed$ = new Subject<unknown>()
    sessionChanged$ = new Subject<unknown>()
    session?: FakeSession
    sshSession?: PluginTab['sshSession']
    paste: () => Promise<unknown>

    constructor ({ ssh, sshSession, bracketed = false, childProcesses = [], profile }: FakeTabOptions = {}) {
        const note = (kind: NotificationKind) => (msg: string) => { this.notes.push({ kind, msg }) }
        this.notifications = { error: note('error'), notice: note('notice'), info: note('info') }
        this.textarea.className = 'xterm-helper-textarea'
        this.host.appendChild(this.textarea)
        this.frontend = { supportsBracketedPaste: () => bracketed, xterm: { textarea: this.textarea } }
        this.session = { middleware: [], getChildProcesses: async () => childProcesses }
        if (sshSession !== undefined) { this.sshSession = sshSession } else if (ssh !== undefined) { this.sshSession = { ssh } }
        if (profile !== undefined) { this.profile = profile }
        // An own property (not a prototype method) so the plugin can replace it, as it does on Tabby tabs.
        this.paste = async () => { this.pasteCalls++ }
    }
    sendInput (buf: Buffer): void { this.inputs.push(Buffer.from(buf).toString()) }
    notesOf (kind: NotificationKind): string[] { return this.notes.filter(n => n.kind === kind).map(n => n.msg) }
}

/** Partial tab objects for functions that only look at a few members. */
export const asTab = (x: object): PluginTab => x as PluginTab

/** What a drag event carries (a DOM DataTransfer, as far as the plugin reads it). */
export interface FakeDragData { types: string[], files: unknown[], dropEffect: string }

export interface FakeEvent {
    type: string
    target: unknown
    defaultPrevented: boolean
    propagationStopped: boolean
    preventDefault: () => void
    stopImmediatePropagation: () => void
    dataTransfer?: FakeDragData
}

type Listener = (ev: FakeEvent) => void

/** document double: capture-phase listeners only, dispatch() runs them in order until one stops the event. */
export class FakeDocument {
    listeners: { type: string, fn: Listener }[] = []
    addEventListener (type: string, fn: Listener): void { this.listeners.push({ type, fn }) }
    removeEventListener (type: string, fn: Listener): void {
        const i = this.listeners.findIndex(l => l.type === type && l.fn === fn)
        if (i >= 0) { this.listeners.splice(i, 1) }
    }
    count (type: string): number { return this.listeners.filter(l => l.type === type).length }
    /** A new event of `type` on `target`, with `extra` merged in (e.g. { dataTransfer }). */
    dispatch (type: string, target: unknown, extra: Partial<FakeEvent> = {}): FakeEvent {
        const ev: FakeEvent = {
            type,
            target,
            defaultPrevented: false,
            propagationStopped: false,
            preventDefault () { this.defaultPrevented = true },
            stopImmediatePropagation () { this.propagationStopped = true },
            ...extra,
        }
        return this.dispatchEvent(ev)
    }
    /** Runs the listeners for an existing event (an element's dispatchEvent() ends up here). */
    dispatchEvent<E extends FakeEvent> (ev: E): E {
        for (const l of [...this.listeners]) {
            if (l.type !== ev.type) { continue }
            l.fn(ev)
            if (ev.propagationStopped) { break }
        }
        return ev
    }
    createElement (tagName: string): FakeElement { return new FakeElement(tagName.toUpperCase(), this) }
}

/**
 * DOM element double: a tree (children, contains, appendChild, remove), a style object, and
 * dispatchEvent(), which records the event and runs the document's capture listeners for it.
 */
export class FakeElement {
    tagName: string
    className = ''
    textContent = ''
    style: Record<string, string> = {}
    children: FakeElement[] = []
    parent: FakeElement | null = null
    rect = { left: 10, top: 20, width: 640, height: 480 }
    /** Events passed to dispatchEvent(), in order. */
    dispatched: FakeEvent[] = []
    doc?: FakeDocument

    constructor (tagName = 'DIV', doc?: FakeDocument) { this.tagName = tagName; this.doc = doc }
    contains (node: unknown): boolean {
        for (let n = node; n instanceof FakeElement; n = n.parent) { if (n === this) { return true } }
        return false
    }
    appendChild<T extends FakeElement> (child: T): T {
        child.remove()
        child.parent = this
        this.children.push(child)
        return child
    }
    remove (): void {
        if (!this.parent) { return }
        const siblings = this.parent.children
        siblings.splice(siblings.indexOf(this), 1)
        this.parent = null
    }
    getBoundingClientRect (): { left: number, top: number, width: number, height: number } { return { ...this.rect } }
    dispatchEvent (ev: FakeEvent): boolean {
        ev.target = this
        this.dispatched.push(ev)
        const doc = this.doc || (globalThis as { document?: unknown }).document
        if (doc instanceof FakeDocument) { doc.dispatchEvent(ev) }
        return !ev.defaultPrevented
    }
}

/** DataTransfer stand-in: items.add(file) adds to `files`, and 'Files' to `types`. */
export class FakeDataTransfer implements FakeDragData {
    files: unknown[] = []
    types: string[] = []
    dropEffect = 'none'
    items = {
        add: (file: unknown) => {
            this.files.push(file)
            if (!this.types.includes('Files')) { this.types.push('Files') }
        },
    }
}

/** DragEvent stand-in (the plugin builds one for the hand-back); the target is set on dispatch. */
export class FakeDragEvent implements FakeEvent {
    type: string
    target: unknown = null
    dataTransfer?: FakeDragData
    bubbles: boolean
    cancelable: boolean
    defaultPrevented = false
    propagationStopped = false
    constructor (type: string, init: { dataTransfer?: FakeDragData, bubbles?: boolean, cancelable?: boolean } = {}) {
        this.type = type
        this.dataTransfer = init.dataTransfer
        this.bubbles = !!init.bubbles
        this.cancelable = !!init.cancelable
    }
    preventDefault (): void { this.defaultPrevented = true }
    stopImmediatePropagation (): void { this.propagationStopped = true }
}

/** Installs the DataTransfer and DragEvent stand-ins as globals (before the plugin hands back a drop). */
export function installDragGlobals (): void {
    const g = globalThis as Record<string, unknown>
    g.DataTransfer = FakeDataTransfer
    g.DragEvent = FakeDragEvent
}

/** A dropped DOM File: `path` is what webUtils.getPathForFile returns for it ('' or absent: none). */
export interface FakeFile { name: string, type: string, size: number, path?: string, reads: number, arrayBuffer: () => Promise<ArrayBuffer> }

export function fakeFile (name: string, { path: p, type = '', content = '', size }: { path?: string, type?: string, content?: string | Buffer, size?: number } = {}): FakeFile {
    const bytes = Buffer.from(content)
    const file: FakeFile = {
        name,
        type,
        size: size ?? bytes.length,
        reads: 0,
        arrayBuffer: async () => { file.reads++; return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer },
    }
    if (p !== undefined) { file.path = p }
    return file
}

/** A drag event's dataTransfer: files (types ['Files']), or text only when there are none. */
export function dragData (files: unknown[] = [], types?: string[]): FakeDragData {
    return { types: types || (files.length ? ['Files'] : ['text/plain']), files, dropEffect: 'none' }
}

export function tempDir (prefix = 'clip-test-'): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

/** A new directory holding a fake `tmux` that records its arguments in `<dir>/args` and answers any command with `answer`. */
export function fakeTmux (answer: string): string {
    const bin = tempDir()
    fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh\necho "$@" > "${bin}/args"\nprintf '%s\\n' '${answer}'\n`, { mode: 0o755 })
    return bin
}

/**
 * Runs `[...argv, script]` as a shell inside a tmux pane: a fake `tmux` (see fakeTmux) answers
 * `display` with `answer`, and the shell's fd 3 stands in for the terminal tmux draws on, so an
 * answer of `110/dev/fd/3` means "pane on screen, client attached, not in control mode". `env` is
 * added to the environment (LINE, DIR, …). Returns the shell's stdout and stderr, what reached the
 * terminal, and the arguments tmux was called with ('' when it was not called).
 */
export function runInFakeTmux (argv: string[], script: string, answer: string, env: NodeJS.ProcessEnv = {}): { out: string, err: string, terminal: string, args: string } {
    const bin = fakeTmux(answer)
    // A file, not a pipe: Linux cannot open a socket through /dev/fd/3.
    const terminal = path.join(bin, 'terminal')
    const fd = fs.openSync(terminal, 'w')
    try {
        const r = spawnSync(argv[0], [...argv.slice(1), script], {
            env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, TMUX: '/tmp/tmux-1000/default,1,0', TMUX_PANE: '%7', ...env },
            stdio: ['ignore', 'pipe', 'pipe', fd],
        })
        const argsFile = path.join(bin, 'args')
        return {
            out: r.stdout.toString(),
            err: r.stderr.toString(),
            terminal: fs.readFileSync(terminal, 'utf8'),
            args: fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').trim() : '',
        }
    } finally { fs.closeSync(fd) }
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

/** Puts a `sleep` that returns at once into `dir` (a fake host's PATH), and returns `dir`. */
export function addNoOpSleep (dir: string): string {
    fs.writeFileSync(path.join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    return dir
}

let pathWithSleep: string | undefined
/**
 * Puts a no-op `sleep` first on PATH for this test process, so runs of the real host script skip
 * its 1 s wait after the reply (the script itself is unchanged). Returns the PATH from before.
 */
export function skipHostSleep (): string {
    if (pathWithSleep === undefined) {
        pathWithSleep = process.env.PATH ?? ''
        process.env.PATH = addNoOpSleep(tempDir()) + path.delimiter + pathWithSleep
    }
    return pathWithSleep
}

/** The upload token in a remote command (`sh -c '<REMOTE_SH>' sh <token> <days> <target> <upload path>`), or undefined. */
export const tokenOf = (cmd: string): string | undefined => /^sh -c '[^']*' sh ([0-9a-f]+)(?: |$)/.exec(cmd)?.[1]

/**
 * An upload's remote command: exactly remoteCommand(<its token>, cleanupDays, target, uploadPath), the
 * token being 32 hex characters. By default: 7 days, to the upload folder.
 */
export function assertRemoteCommand (
    cmd: string,
    remoteCommand: (token: string, cleanupDays: number, target: string, uploadPath: string) => string,
    uploadPath = '',
    { cleanupDays = 7, target = '' }: { cleanupDays?: number, target?: string } = {},
): void {
    const token = tokenOf(cmd)
    assert.match(token ?? '', /^[0-9a-f]{32}$/, `no upload token in the remote command: ${cmd}`)
    assert.equal(cmd, remoteCommand(token!, cleanupDays, target, uploadPath))
}
