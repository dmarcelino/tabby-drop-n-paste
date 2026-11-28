import type { Subscription } from 'rxjs'
import type { BaseTerminalTabComponent } from 'tabby-terminal'
import { TerminalDecorator } from 'tabby-terminal'
import { collectItems, describeNothingToPaste, getClipboard } from './clipboard'
import { hookDrop } from './drop'
import { log, VERSION } from './log'
import { DropNPasteMiddleware } from './middleware'
import { busyTabs, handledRecently, markHandled, notifyTab, pasteItems } from './paste'
import { resolveTransport } from './transport'
import type { ClipItem, PluginTab, Transport } from './types'

type TabbyTab = BaseTerminalTabComponent<any>

let announced = false

export class DropNPasteDecorator extends TerminalDecorator {
    attachToSession (tab: PluginTab): void {
        if (!tab.session || !tab.session.middleware) { return }
        tab.session.middleware.unshift(new DropNPasteMiddleware(tab))
    }

    // Shared by tab.paste(), the DOM paste event and drops: take over when there is something to upload
    // and somewhere to upload it; otherwise (or when the upload fails) call onFallback() instead.
    // `transport` is a lookup already started (drops start it when the drag enters the tab).
    takeOver (tab: PluginTab, items: ClipItem[], onFallback: () => unknown, transport?: Promise<Transport | null>, source: 'paste' | 'drop' = 'paste'): Promise<unknown> {
        busyTabs.add(tab)
        return (transport || resolveTransport(tab))
            .then(tr => {
                if (!tr) { busyTabs.delete(tab); return onFallback() }
                if (source === 'paste') { markHandled(tab) } // only pastes can arrive twice (tab.paste() and the DOM event)
                return pasteItems(tab, items, buf => tab.sendInput(buf), tr, source === 'drop' ? 'Drop' : 'Paste')
                    .catch(() => false)
                    .then(ok => { busyTabs.delete(tab); if (!ok) { return onFallback() } return undefined })
            })
            .catch(e => { busyTabs.delete(tab); log('takeOver error: ' + (e && e.stack || e)); return onFallback() })
    }

    // Cmd+V, Ctrl+Shift+V, Shift+Insert, right-click and middle-click paste all call tab.paste().
    hookPaste (tab: PluginTab): void {
        if (tab.__dropNPasteHooked || typeof tab.paste !== 'function') { return }
        tab.__dropNPasteHooked = true
        const original = tab.paste.bind(tab)
        tab.__dropNPasteOriginalPaste = original
        tab.paste = () => {
            log('tab.paste() called, sshSession=' + !!tab.sshSession + ' busy=' + busyTabs.has(tab))
            if (busyTabs.has(tab)) { return Promise.resolve() }
            const items = collectItems(getClipboard())
            log('paste(): formats=' + (getClipboard()?.availableFormats?.().join(',') || '?') + ' -> ' + items.length + ' item(s)')
            if (!items.length) {
                const why = describeNothingToPaste(getClipboard())
                if (why) { resolveTransport(tab).then(tr => { if (tr) { notifyTab(tab, 'info', `Paste: ${why}`) } }).catch(() => {}) } // 'info' stays ~5s; Tabby's 'notice' only 1s
                return original()
            }
            return this.takeOver(tab, items, original)
        }
    }

    // macOS can deliver Cmd+V as a native "Paste" (DOM paste event on xterm's textarea) without going through tab.paste().
    hookDomPaste (tab: PluginTab): void {
        if (tab.__dropNPasteDom || typeof document === 'undefined') { return }
        tab.__dropNPasteDom = true
        const handler = (ev: Event) => {
            try {
                const ta = tab.frontend && tab.frontend.xterm && tab.frontend.xterm.textarea
                if (!ta || ev.target !== ta) { return }
                if (busyTabs.has(tab) || handledRecently(tab)) { ev.preventDefault(); ev.stopImmediatePropagation(); log('DOM paste: already handled, swallowed'); return }
                const items = collectItems(getClipboard())
                if (!items.length) {
                    const why = describeNothingToPaste(getClipboard())
                    if (why) { resolveTransport(tab).then(tr => { if (tr) { notifyTab(tab, 'info', `Paste: ${why}`) } }).catch(() => {}) }
                    return // let xterm paste text normally
                }
                ev.preventDefault(); ev.stopImmediatePropagation()
                log('DOM paste: taking over, ' + items.length + ' item(s)')
                this.takeOver(tab, items, tab.__dropNPasteOriginalPaste || (() => {}))
            } catch (e) { log('DOM paste handler error: ' + ((e as Error) && (e as Error).stack || e)) }
        }
        document.addEventListener('paste', handler, true)
        try { tab.destroyed$?.subscribe?.(() => document.removeEventListener('paste', handler, true)) } catch { /* ignore */ }
    }

    // Files and folders dropped onto the terminal: uploaded like a paste, else Tabby's own drop.
    hookDrop (tab: PluginTab): void {
        const hooked = hookDrop(tab, (items, onFallback, transport) => this.takeOver(tab, items, onFallback, transport, 'drop'))
        if (!hooked) { log('drop: not hooked (no terminal element)') }
    }

    attach (terminal: TabbyTab): void {
        const tab = terminal as unknown as PluginTab
        log('attach tab=' + (tab && tab.constructor && tab.constructor.name) + ' hasSshSession=' + ('sshSession' in tab) + ' hasPaste=' + (typeof tab.paste))
        this.hookPaste(tab)
        this.hookDomPaste(tab)
        this.hookDrop(tab)
        if (!announced) { announced = true; setTimeout(() => notifyTab(tab, 'info', `tabby-drop-n-paste ${VERSION} is active (SSH tabs, and local tabs running ssh): drop or paste files, folders and screenshots`), 1500) }
        setTimeout(() => {
            this.attachToSession(tab)
            if (tab.sessionChanged$) { this.subscribeUntilDetached(terminal, tab.sessionChanged$.subscribe(() => this.attachToSession(tab)) as Subscription) }
        })
    }
}
