import { SessionMiddleware } from 'tabby-terminal'
import { collectItems, getClipboard } from './clipboard'
import { log } from './log'
import { busyTabs, markHandled, pasteItems } from './paste'
import { TerminalFolderTracker } from './terminalFolder'
import { resolveTransport } from './transport'
import type { ClipboardLike, PluginTab } from './types'

// One per session, first on the session's middleware stack (DropNPasteDecorator.attachToSession):
// - output from the session: watched for the shell's folder reports (terminalFolder.ts), passed on unchanged;
// - input from the terminal: Ctrl+V sends 0x16 into the session on Windows/Linux (and Ctrl+V on macOS).
export class DropNPasteMiddleware extends SessionMiddleware {
    tab: PluginTab
    getClipboard: () => ClipboardLike | null
    busy: boolean
    queue: Buffer[]
    folder: TerminalFolderTracker

    constructor (tab: PluginTab, clipboardProvider?: () => ClipboardLike | null) {
        super()
        this.tab = tab
        this.getClipboard = clipboardProvider || getClipboard
        this.busy = false // only true while *this middleware* holds keystrokes during an upload
        this.queue = []
        this.folder = new TerminalFolderTracker(tab) // a new session starts with the folder unknown
    }

    feedFromSession (data: Buffer): void {
        try { this.folder.feed(data) } catch (e) { log('folder tracking error: ' + ((e as Error)?.stack || e)) }
        super.feedFromSession(data)
    }

    feedFromTerminal (data: Buffer): void {
        if (this.busy) { this.queue.push(data); return }
        if (data.length === 1 && data[0] === 0x16) {
            const items = collectItems(this.getClipboard())
            log('Ctrl+V: formats=' + (this.getClipboard()?.availableFormats?.().join(',') || '?') + ' -> ' + items.length + ' item(s)')
            if (items.length) {
                if (busyTabs.has(this.tab)) { return } // a paste is already uploading
                this.busy = true
                busyTabs.add(this.tab)
                resolveTransport(this.tab)
                    .then(tr => {
                        if (!tr) { return false }
                        markHandled(this.tab)
                        return pasteItems(this.tab, items, buf => this.outputToSession.next(buf), tr)
                    })
                    .then(ok => { if (!ok) { this.outputToSession.next(data) } })
                    .catch(() => this.outputToSession.next(data))
                    .then(() => {
                        this.busy = false
                        busyTabs.delete(this.tab)
                        const q = this.queue; this.queue = []
                        q.forEach(d => this.feedFromTerminal(d))
                    })
                return
            }
        }
        this.outputToSession.next(data)
    }
}
