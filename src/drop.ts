// Drag-and-drop of files onto a terminal tab: dropped files and folders are uploaded to the SSH host
// like a paste, and their remote paths typed. A drop the plugin does not upload is handed back to
// Tabby (its own path-drop handler then types the local paths), so Tabby's behaviour is unchanged there.
//
// Tabby listens for `drop` on the terminal's host element (bubble phase). The plugin listens on
// `document` in the capture phase, which runs first, and claims a drop with stopImmediatePropagation().
// The claim must be decided synchronously, but finding the transport is asynchronous for local tabs
// running `ssh`: so the lookup starts when the drag enters the tab, and a drop that turns out not to be
// uploadable is re-dispatched to Tabby as a synthetic `drop` with the same files.
//
// The overlay says where a drop will go (the upload folder, or the terminal's current folder when
// "Dropped files go to" says so and the shell has reported it). With "Dropped files go to" set to Off,
// every handler steps aside: no overlay, no lookup, and drops reach Tabby untouched. The setting is
// read on each event, so it applies to open tabs.
import * as fs from 'fs'
import { log } from './log'
import { busyTabs } from './paste'
import { currentSettings } from './settings'
import { destinationFor, type Destination } from './terminalFolder'
import { resolveTransport } from './transport'
import type { ClipItem, PluginTab, Transport } from './types'

/** What the plugin reads of a DOM File. */
export interface DroppedFile { name: string, type: string, size: number, arrayBuffer: () => Promise<ArrayBuffer> }

/** The local path of a dropped file ('' when it has none, e.g. an image dragged from a web browser). */
export function localPathOf (file: DroppedFile): string {
    try {
        const { webUtils } = require('electron') as { webUtils?: { getPathForFile?: (f: unknown) => string } }
        if (webUtils && typeof webUtils.getPathForFile === 'function') { return webUtils.getPathForFile(file) || '' }
    } catch { /* not in Electron */ }
    return (file as { path?: string }).path || '' // Electron before webUtils
}

/**
 * Items to upload for the dropped files, in drop order: a file or folder on disk by its path (skipped
 * when it no longer exists or is a socket, device or FIFO); content without a local path as a blob.
 */
export function droppedItems (files: DroppedFile[], pathOf: (f: DroppedFile) => string = localPathOf): ClipItem[] {
    const items: ClipItem[] = []
    for (const f of files) {
        const p = pathOf(f)
        if (p) {
            let st: fs.Stats
            try { st = fs.statSync(p) } catch { continue } // gone, or a broken symlink
            if (st.isFile() || st.isDirectory()) { items.push({ kind: 'path', path: p }) }
            continue
        }
        items.push({ kind: 'blob', name: f.name || '', type: f.type || '', size: f.size || 0, read: async () => new Uint8Array(await f.arrayBuffer()) })
    }
    return items
}

/** Uploads the items as one paste; calls onFallback() when it cannot (no transport, refused, failed). */
export type DropUpload = (items: ClipItem[], onFallback: () => void, transport: Promise<Transport | null>) => unknown

// Drops the plugin re-dispatched to Tabby: every tab's listener lets them through.
const handedBack = new WeakSet<Event>()

/** Gives Tabby the drop as if the plugin had not claimed it: a synthetic `drop` with the same files. */
function handBack (target: EventTarget, files: DroppedFile[]): void {
    try {
        const dt = new DataTransfer()
        for (const f of files) { dt.items.add(f as unknown as File) }
        const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })
        handedBack.add(ev)
        log('drop: handing ' + files.length + ' file(s) back to Tabby')
        target.dispatchEvent(ev)
    } catch (e) { log('drop: hand-back failed: ' + ((e as Error)?.stack || e)) }
}

const hasFiles = (ev: DragEvent): boolean => !!ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes('Files')

/** The host name to show in the overlay, when known. */
function hostLabel (tab: PluginTab, tr: Transport): string {
    const name = tr.kind === 'system-ssh' ? tr.target?.dest : tab.profile?.options?.host
    return name || 'the SSH host'
}

/** What the overlay says a drop will do. */
function overlayText (host: string, destination: Destination): string {
    if (destination.kind === 'terminal-folder') { return `Drop to copy into ${destination.folder} on ${host}` }
    return destination.fallback ? `Drop to upload to ${host} (terminal's current folder unknown)` : `Drop to upload to ${host}`
}

const OVERLAY_STYLE: Partial<CSSStyleDeclaration> = {
    position: 'fixed',
    zIndex: '1000',
    pointerEvents: 'none', // never the drag target: no extra dragenter/dragleave while crossing it
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    border: '2px dashed rgba(255, 255, 255, 0.7)',
    borderRadius: '6px',
    background: 'rgba(0, 0, 0, 0.78)', // dark enough that the terminal text behind never competes with the label
    backdropFilter: 'blur(3px)',
    color: '#fff',
    font: '600 16px system-ui, sans-serif',
    textShadow: '0 1px 2px rgba(0, 0, 0, 0.8)',
    textAlign: 'center',
    padding: '12px',
}

// While files are dragged over an element, the browser keeps firing dragover (every few hundred ms
// at most, even when the pointer does not move). A cancelled drag can end without any dragleave or
// dragend reaching the page, so a drag with no dragover for this long counts as over.
const DRAG_IDLE_MS = 1000

/** The transport lookup started when a drag enters the tab; once done, also where a drop would go. */
interface DragLookup { promise: Promise<Transport | null>, done: boolean, result: Transport | null, text: string }

/**
 * Hooks drag-and-drop for one terminal tab whose host element is `tab.content.nativeElement`.
 * Returns false (and hooks nothing) when there is no document or no host element.
 */
export function hookDrop (tab: PluginTab, upload: DropUpload): boolean {
    if (tab.__dropNPasteDrop) { return true }
    const host = tab.content?.nativeElement
    if (typeof document === 'undefined' || !host || typeof host.contains !== 'function') { return false }
    tab.__dropNPasteDrop = true

    let depth = 0 // dragenter minus dragleave inside the host: child elements fire their own pairs
    let lookup: DragLookup | null = null
    let overlay: HTMLElement | null = null
    let idle: ReturnType<typeof setTimeout> | null = null

    const inHost = (ev: Event): boolean => !!ev.target && host.contains(ev.target as Node)

    const hideOverlay = () => { if (overlay) { overlay.remove(); overlay = null } }
    const showOverlay = (text: string) => {
        if (!overlay) {
            overlay = document.createElement('div')
            overlay.className = 'tabby-drop-n-paste-drop-overlay'
            Object.assign(overlay.style, OVERLAY_STYLE)
            host.appendChild(overlay)
        }
        const r = host.getBoundingClientRect()
        Object.assign(overlay.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
        if (overlay.textContent !== text) { overlay.textContent = text }
    }
    const updateOverlay = () => {
        if (depth <= 0) { hideOverlay(); return }
        if (busyTabs.has(tab)) { showOverlay('Upload in progress'); return }
        if (lookup && lookup.done && lookup.result) { showOverlay(lookup.text); return }
        hideOverlay()
    }
    const startLookup = (): DragLookup => {
        if (!lookup) {
            const l: DragLookup = { done: false, result: null, text: '', promise: resolveTransport(tab).catch(() => null) }
            l.promise
                .then(async tr => {
                    if (tr) { l.text = overlayText(hostLabel(tab, tr), await destinationFor(tab, tr, 'drop').catch((): Destination => ({ kind: 'upload-folder' }))) }
                    l.done = true
                    l.result = tr
                    if (lookup === l) { updateOverlay() }
                })
                .catch(() => {})
            lookup = l
        }
        return lookup
    }
    const stopIdle = () => { if (idle) { clearTimeout(idle); idle = null } }
    const endDrag = () => { depth = 0; lookup = null; stopIdle(); hideOverlay() }
    const armIdle = () => {
        stopIdle()
        idle = setTimeout(() => { idle = null; endDrag() }, DRAG_IDLE_MS)
        ;(idle as { unref?: () => void }).unref?.() // Node (tests): never keeps the process alive
    }

    // Turned off in the settings: end any drag in progress (removes its overlay) and step aside.
    const disabled = (): boolean => {
        if (currentSettings().dropTarget !== 'off') { return false }
        if (depth > 0 || lookup) { endDrag() }
        return true
    }

    const onDragEnter = (ev: DragEvent) => {
        if (disabled() || !inHost(ev) || !hasFiles(ev)) { return }
        depth++
        startLookup()
        armIdle()
        updateOverlay()
    }
    const onDragOver = (ev: DragEvent) => {
        if (disabled() || !inHost(ev) || !hasFiles(ev)) { return }
        ev.preventDefault() // allow the drop here, whatever Tabby's own listeners do
        if (ev.dataTransfer) { ev.dataTransfer.dropEffect = 'copy' }
        if (depth <= 0) { depth = 1; startLookup() } // still over the tab after the idle timeout ended the drag
        armIdle()
        updateOverlay() // the tab may have stopped (or started) uploading since the last event
    }
    const onDragLeave = (ev: DragEvent) => {
        if (!inHost(ev) || !hasFiles(ev) || depth <= 0) { return }
        depth--
        if (depth <= 0) { endDrag() }
    }
    const onDragEnd = () => { if (depth > 0 || lookup) { endDrag() } }
    const onDrop = (ev: DragEvent) => {
        if (handedBack.has(ev) || disabled()) { return }
        if (!inHost(ev)) { if (depth > 0 || lookup) { endDrag() } return } // dropped elsewhere
        const known = lookup
        endDrag()
        if (!hasFiles(ev) || !ev.dataTransfer) { return } // text or links: Tabby's
        const files = Array.from(ev.dataTransfer.files || []) as unknown as DroppedFile[]
        if (!files.length) { return }
        if (known && known.done && !known.result) { return } // not connected over SSH: Tabby's drop, untouched
        ev.preventDefault()
        ev.stopImmediatePropagation()
        if (busyTabs.has(tab)) { log('drop: ignored, an upload is in progress'); return }
        const target = ev.target as EventTarget
        const items = droppedItems(files)
        log('drop: ' + files.length + ' file(s) -> ' + items.length + ' item(s)')
        if (!items.length) { handBack(target, files); return }
        upload(items, () => handBack(target, files), known ? known.promise : resolveTransport(tab).catch(() => null))
    }

    const listeners: [string, (ev: DragEvent) => void][] = [
        ['dragenter', onDragEnter], ['dragover', onDragOver], ['dragleave', onDragLeave], ['dragend', onDragEnd], ['drop', onDrop],
    ]
    for (const [type, fn] of listeners) { document.addEventListener(type, fn as EventListener, true) }
    try {
        tab.destroyed$?.subscribe?.(() => {
            for (const [type, fn] of listeners) { document.removeEventListener(type, fn as EventListener, true) }
            endDrag()
        })
    } catch { /* ignore */ }
    return true
}
