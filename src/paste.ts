// Delivering uploaded paths to the terminal, and the per-tab state shared by all paste entry points.
import { LimitError, preparePaste, type PreparedPaste } from './archive'
import { log } from './log'
import { resolveTransport } from './transport'
import type { ClipItem, NotificationKind, PluginTab, Transport } from './types'

// Typed before each path. '' (plain absolute path) is recognised as an image attachment by both
// Claude Code and Codex when it arrives as a bracketed paste; '@' only works as a file mention in Claude Code.
// Other files and folders arrive as a plain path the program can open.
const PATH_PREFIX = ''

export function notifyTab (tab: PluginTab, kind: NotificationKind, msg: string): void { try { tab.notifications?.[kind]?.(msg) } catch { /* ignore */ } }

export const busyTabs = new WeakSet<PluginTab>()
const lastHandled = new WeakMap<PluginTab, number>() // tab -> timestamp of the last paste this plugin took over
export const markHandled = (tab: PluginTab): void => { lastHandled.set(tab, Date.now()) }
export const handledRecently = (tab: PluginTab): boolean => Date.now() - (lastHandled.get(tab) || 0) < 1500

/** Single-quotes a path for a POSIX shell when it holds anything a shell would interpret. */
export function shellQuote (p: string): string {
    return /^[A-Za-z0-9_./@%+=:,-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`
}

/**
 * Upload all items as one paste and call emit(buffer) with the typed paths.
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
    try {
        log('uploading ' + prepared.names.length + ' item(s) via ' + tr.kind + (tr.target ? ' to ' + tr.target.dest : ''))
        const folder = (await tr.upload(prepared.archive)).replace(/\/+$/, '')
        paths = prepared.names.map(name => `${folder}/${name}`)
    } catch (e) {
        log('upload error: ' + ((e as Error)?.stack || e))
        notify('error', `${what} failed: ${errorText(e)}`)
        return false
    } finally {
        await prepared.cleanup().catch(() => {})
    }
    notify('notice', paths.length === 1 ? `Saved on host: ${paths[0]}` : `${paths.length} items saved on host`)
    // Like a drag-and-drop: one bracketed paste per path when the app enabled it (TUIs then attach
    // images and files), plain text otherwise (shell prompt), quoted so each path stays one argument.
    const bracketed = !!(tab.frontend && tab.frontend.supportsBracketedPaste && tab.frontend.supportsBracketedPaste())
    log('uploaded ' + paths.length + ' item(s), bracketed=' + bracketed)
    emit(Buffer.from(paths.map(p => bracketed ? `\x1b[200~${PATH_PREFIX}${p} \x1b[201~` : `${PATH_PREFIX}${shellQuote(p)} `).join('')))
    return true
}
