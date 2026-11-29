// Delivering uploaded paths to the terminal, and the per-tab state shared by all paste entry points.
import { LimitError, preparePaste, type PreparedPaste } from './archive'
import { log } from './log'
import { shellEscape, shellQuote } from './quote'
import { currentSettings } from './settings'
import { destinationFor, type Destination, type FallbackReason } from './terminalFolder'
import { resolveTransport } from './transport'
import type { ClipItem, NotificationKind, PluginTab, Transport, UploadReply } from './types'

// Typed before each path. '' (plain absolute path) is recognised as an image attachment by both
// Claude Code and Codex when it arrives as a bracketed paste; '@' only works as a file mention in Claude Code.
// Other files and folders arrive as a plain path the program can open.
const PATH_PREFIX = ''

export function notifyTab (tab: PluginTab, kind: NotificationKind, msg: string): void { try { tab.notifications?.[kind]?.(msg) } catch { /* ignore */ } }

/** Why the items went to the upload folder, for the second line of the notification. */
function fallbackText (reason: FallbackReason, folder: string): string {
    if (reason === 'missing') { return `${folder} does not exist on the server.` }
    if (reason === 'unwritable') { return `${folder} cannot be written on the server.` }
    return 'The terminal\'s current folder is unknown: see Settings > Drop & Paste.'
}

/** The notification after a successful upload: where the items went, and why when it is not where the settings said. */
function outcomeText (destination: Destination, reply: UploadReply, paths: string[]): { kind: NotificationKind, text: string } {
    const one = paths.length === 1
    const folder = reply.folder.replace(/\/+$/, '') || '/'
    const reason = destination.kind === 'terminal-folder' ? reply.fallback : destination.fallback
    if (destination.kind === 'terminal-folder' && !reason) { return { kind: 'notice', text: one ? `Copied to ${paths[0]}` : `${paths.length} items copied to ${folder}` } }
    if (!reason) { return { kind: 'notice', text: one ? `Saved on server: ${paths[0]}` : `${paths.length} items saved on server` } }
    // 'info' stays ~5 s (Tabby's 'notice' only 1 s): long enough to read the reason.
    const saved = one ? `Saved in the upload folder: ${paths[0]}` : `${paths.length} items saved in the upload folder`
    return { kind: 'info', text: `${saved}\n${fallbackText(reason, destination.kind === 'terminal-folder' ? destination.folder : '')}` }
}

export const busyTabs = new WeakSet<PluginTab>()
const lastHandled = new WeakMap<PluginTab, number>() // tab -> timestamp of the last paste this plugin took over
export const markHandled = (tab: PluginTab): void => { lastHandled.set(tab, Date.now()) }
export const handledRecently = (tab: PluginTab): boolean => Date.now() - (lastHandled.get(tab) || 0) < 1500

/**
 * Upload all items as one paste and call emit(buffer) with the typed paths. Where they go follows
 * the settings for this gesture (pastes and drops each have their own) and the tab's reported folder.
 * Resolves true when the paths were emitted; false (after an error notification) otherwise.
 */
export async function pasteItems (tab: PluginTab, items: ClipItem[], emit: (data: Buffer) => void, transport?: Transport | null, what: 'Paste' | 'Drop' = 'Paste'): Promise<boolean> {
    const notify = (kind: NotificationKind, msg: string) => notifyTab(tab, kind, msg)
    const errorText = (e: unknown) => (e as Error)?.message || String(e)
    const tr = transport || await resolveTransport(tab)
    if (!tr) { notify('error', `${what}: this tab is not connected to an SSH host`); return false }
    let prepared: PreparedPaste
    try {
        prepared = await preparePaste(items)
    } catch (e) {
        log('prepare error: ' + ((e as Error)?.stack || e))
        notify('error', `${what} ${e instanceof LimitError ? 'refused' : 'failed'}: ${errorText(e)}`)
        return false
    }
    let paths: string[]
    let outcome: { kind: NotificationKind, text: string }
    try {
        const destination = await destinationFor(tab, tr, what === 'Drop' ? 'drop' : 'paste')
        const target = destination.kind === 'terminal-folder' ? destination.folder : ''
        log('uploading ' + prepared.names.length + ' item(s) via ' + tr.kind + (tr.target ? ' to ' + tr.target.dest : '') + (target ? ' into the terminal\'s folder' : destination.kind === 'upload-folder' && destination.fallback ? ' (terminal\'s folder unknown)' : ''))
        const reply = await tr.upload(prepared.archive, { target, cleanupDays: currentSettings().cleanupDays })
        const folder = reply.folder.replace(/\/+$/, '')
        paths = prepared.names.map(name => `${folder}/${reply.finals.get(name.normalize('NFC')) ?? name}`)
        outcome = outcomeText(destination, reply, paths)
    } catch (e) {
        log('upload error: ' + ((e as Error)?.stack || e))
        notify('error', `${what} failed: ${errorText(e)}`)
        return false
    } finally {
        await prepared.cleanup().catch(() => {})
    }
    notify(outcome.kind, outcome.text)
    // Like a drag-and-drop: one bracketed paste per path when the app enabled it (TUIs then attach
    // images and files), escaped with backslashes as terminals escape a dropped file, since shells
    // enable bracketed paste too and the terminal's current folder can have any name; plain text
    // otherwise (shell prompt), quoted. Either way each path stays one argument.
    const bracketed = !!(tab.frontend && tab.frontend.supportsBracketedPaste && tab.frontend.supportsBracketedPaste())
    log('uploaded ' + paths.length + ' item(s), bracketed=' + bracketed)
    emit(Buffer.from(paths.map(p => bracketed ? `\x1b[200~${PATH_PREFIX}${shellEscape(p)} \x1b[201~` : `${PATH_PREFIX}${shellQuote(p)} `).join('')))
    return true
}
